import { isDeepStrictEqual } from "node:util";
import { effectiveRevision } from "@/lib/term-revision-rules";
import { toTermActivityRevisionDto } from "@/lib/redesign-serializers";
import { resolveMeetingZone } from "@/lib/meeting-zone";
import { loadTermTeachingDaySwaps } from "./term-swaps";
import { revisionAffects } from "./term-affects-service";
import { markCarriedActions, resolveCarryForward, type ResolvedCarry } from "./term-carry-forward";
import { carriedProvenance, withServerCarryMarkers } from "@/lib/topic-action-delivery";
import type { TermActivityCarryForward } from "@/lib/redesign-contract";
import { keepEffortOverride } from "@/lib/effort";
import { assertEffort } from "./effort-service";
import { Prisma } from "@prisma/client";
import { batches, createInBatches } from "./db-batches";
import { createHash, randomUUID } from "node:crypto";
import { ConcurrencyConflictError, DomainInvariantError, NotFoundError } from "./errors";
import { assignTermMeetingNumbers, attachTermMeetingSeries } from "./meeting-series-service";
import { assertSameCourse } from "./invariants";
import {
  getOwnedCalendarSlotForInstructor,
  getOwnedTermActivityForInstructor,
  getOwnedTermForInstructor,
  lockTermRow,
  assertEnabledActivityTypeVersion,
} from "./ownership-service";
import type {
  RedesignDb,
  RedesignTx,
  TermActivityMilestoneInput,
  TermActivityRevisionDraft,
  TermActivityRevisionDetailDraft,
  TermActivityRevisionTopicActionInput,
} from "./types";

function assertWritableTerm(status: "planned" | "active" | "closed") {
  if (status === "closed") {
    throw new DomainInvariantError("Closed Terms are read-only");
  }
}

function isUniqueConstraintError(error: unknown): error is { code: "P2002" } {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

function previewToken(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

function emptyImpact() {
  return { issues: [], topicActionDuplicates: [], calendarConflicts: [] };
}

function lifecycleStateFromDetail(detail: TermActivityRevisionDetailDraft): string | null {
  switch (detail.behaviorFamily) {
    case "meeting":
      return detail.status ?? null;
    case "coursework":
      return detail.lifecycleState ?? null;
    case "assessment":
      return detail.lifecycleState ?? null;
  }
}

const adoptionVersionInclude = {
  activity: { include: { course: { select: { instructorId: true } } } },
  activityTypeVersion: { include: { activityType: { select: { instructorId: true } } } },
  milestoneTemplates: { orderBy: { sequence: "asc" } },
  meetingDetail: true,
  courseworkDetail: true,
  assessmentDetail: true,
  topicActions: { orderBy: [{ topicVersionId: "asc" }, { action: "asc" }] },
} satisfies Prisma.ActivityVersionInclude;

type AdoptionVersion = Prisma.ActivityVersionGetPayload<{ include: typeof adoptionVersionInclude }>;
type AdoptionInput = {
  instructorId: string;
  termId: string;
  learningModuleVersionSelections: Array<{ termLearningModuleId: string; learningModuleVersionId: string }>;
  crossCuttingSelections: Array<{ activityId: string; activityVersionId: string; termLearningModuleId?: string | null }>;
};

type AdoptionCandidate = {
  activityId: string;
  activityVersionId: string;
  adoptedLabel: string;
  ordinal: number | null;
  termLearningModuleId: string | null;
  activityTypeVersionId: string;
  milestoneTemplates: Array<{ id: string; sequence: number; role: TermActivityMilestoneInput["role"]; label: string; linkedActivityId: string | null; timeZone: string | null; notes: string | null }>;
  baseRevision: {
    title: string;
    summary: string | null;
    detail: TermActivityRevisionDetailDraft;
    topicActions: TermActivityRevisionTopicActionInput[];
  };
};

export function snapshotDetailFromVersion(version: {
  meetingDetail?: { modality: string | null } | null;
  courseworkDetail?: { effortMinMinutes?: number | null; effortMaxMinutes?: number | null } | null;
  assessmentDetail?: { modality: string | null } | null;
}) {
  if (version.meetingDetail) {
    return {
      behaviorFamily: "meeting" as const,
      calendarSlotId: null,
      startsAt: null,
      endsAt: null,
      status: null,
      modality: version.meetingDetail.modality,
      overrideReason: null,
      overrideEvidence: null,
    };
  }
  if (version.courseworkDetail) {
    return {
      behaviorFamily: "coursework" as const,
      lifecycleState: null,
      deliveryNotes: null,
    };
  }
  return {
    behaviorFamily: "assessment" as const,
    lifecycleState: null,
    modality: version.assessmentDetail?.modality ?? null,
    deliveryNotes: null,
  };
}

async function buildAdoptionCandidates(tx: RedesignTx, input: AdoptionInput) {
  const term = await getOwnedTermForInstructor(tx, input.instructorId, input.termId);
  const offerings = new Map<string, { id: string; courseId: string; learningModuleId: string }>();
  const offeringIds = new Set(input.learningModuleVersionSelections.map(selection => selection.termLearningModuleId));
  for (const selection of input.crossCuttingSelections) {
    if (selection.termLearningModuleId) offeringIds.add(selection.termLearningModuleId);
  }
  for (const ids of batches([...offeringIds])) {
    const rows: { id: string; courseId: string; learningModuleId: string }[] = await tx.termLearningModule.findMany({
      where: { termId: term.id, id: { in: ids } },
      select: { id: true, courseId: true, learningModuleId: true },
    });
    for (const row of rows) offerings.set(row.id, row);
  }

  type ModuleVersion = { id: string; learningModuleId: string; activities: { activityVersionId: string; sequence: number }[] };
  const moduleVersions = new Map<string, ModuleVersion>();
  for (const ids of batches([...new Set(input.learningModuleVersionSelections.map(selection => selection.learningModuleVersionId))])) {
    const rows: ModuleVersion[] = await tx.learningModuleVersion.findMany({
      where: { id: { in: ids } },
      select: { id: true, learningModuleId: true, activities: { orderBy: { sequence: "asc" } } },
    });
    for (const row of rows) moduleVersions.set(row.id, row);
  }

  const activityVersionIds = new Set(input.crossCuttingSelections.map(selection => selection.activityVersionId));
  for (const version of moduleVersions.values()) {
    for (const membership of version.activities) activityVersionIds.add(membership.activityVersionId);
  }
  const versions = new Map<string, AdoptionVersion>();
  for (const ids of batches([...activityVersionIds])) {
    const rows: AdoptionVersion[] = await tx.activityVersion.findMany({
      where: { id: { in: ids } }, include: adoptionVersionInclude,
    });
    for (const row of rows) versions.set(row.id, row);
  }
  const enabledTypes = new Set<string>();
  for (const ids of batches([...new Set([...versions.values()].map(version => version.activityTypeVersionId))])) {
    const rows: { activityTypeVersionId: string }[] = await tx.courseActivityTypeVersion.findMany({
      where: { courseId: term.courseId, activityTypeVersionId: { in: ids } },
      select: { activityTypeVersionId: true },
    });
    for (const row of rows) enabledTypes.add(row.activityTypeVersionId);
  }

  const candidates: AdoptionCandidate[] = [];
  const seenActivityIds = new Set<string>();

  function checkedOffering(id: string) {
    const offering = offerings.get(id.toLowerCase());
    if (!offering) throw new NotFoundError("Term Learning Module not found");
    assertSameCourse(term.courseId, offering.courseId, "Term Activity adoption");
    return offering;
  }

  function addCandidate(versionId: string, activityId: string | undefined, offeringId: string | null, ordinal: number | null) {
    const version = versions.get(versionId.toLowerCase());
    if (!version || (activityId !== undefined && version.activityId !== activityId) ||
      version.activity.course?.instructorId !== input.instructorId) {
      throw new NotFoundError("Activity or version not found");
    }
    assertSameCourse(term.courseId, version.activity.courseId, "Term Activity adoption");
    assertEnabledActivityTypeVersion(enabledTypes.has(version.activityTypeVersionId));
    if (version.activityTypeVersion.activityType.instructorId !== input.instructorId) {
      throw new NotFoundError("Activity Type version not found");
    }
    if (seenActivityIds.has(version.activityId)) {
      throw new DomainInvariantError("Each Activity may be adopted into a Term only once");
    }
    seenActivityIds.add(version.activityId);
    candidates.push({
      activityId: version.activityId,
      activityVersionId: version.id,
      adoptedLabel: version.activityTypeVersion.label,
      activityTypeVersionId: version.activityTypeVersionId,
      termLearningModuleId: offeringId,
      ordinal,
      milestoneTemplates: version.milestoneTemplates ?? [],
      baseRevision: {
        title: version.title,
        summary: version.summary,
        detail: snapshotDetailFromVersion(version),
        topicActions: version.topicActions.map(({ topicVersionId, action, notes, provenance }) => ({
          topicVersionId, action, notes, provenance,
        })),
      },
    });
  }

  for (const selection of input.learningModuleVersionSelections) {
    const offering = checkedOffering(selection.termLearningModuleId);
    const version = moduleVersions.get(selection.learningModuleVersionId.toLowerCase());
    if (!version || version.learningModuleId !== offering.learningModuleId) {
      throw new NotFoundError("Learning Module version not found");
    }
    for (const membership of version.activities) addCandidate(membership.activityVersionId, undefined, offering.id, membership.sequence);
  }

  for (const selection of input.crossCuttingSelections) {
    if (selection.termLearningModuleId) checkedOffering(selection.termLearningModuleId);
    addCandidate(selection.activityVersionId, selection.activityId, selection.termLearningModuleId ?? null, null);
  }

  const existingActivities: Array<{ id: string; activityId: string; adoptedLabel: string; archivedAt: Date | null }> = await tx.termActivity.findMany({ where: { termId: term.id }, select: { id: true, activityId: true, adoptedLabel: true, archivedAt: true } });
  const existingIds = new Set(existingActivities.map((row: { activityId: string }) => row.activityId));
  return {
    term,
    existingActivities,
    alreadyAdopted: existingActivities.filter((row) => seenActivityIds.has(row.activityId))
      .map((row) => ({ activityId: row.activityId, adoptedLabel: row.adoptedLabel })),
    candidates: candidates.filter((candidate) => !existingIds.has(candidate.activityId)).sort((left, right) => {
      if ((left.termLearningModuleId ?? "") !== (right.termLearningModuleId ?? "")) {
        return (left.termLearningModuleId ?? "").localeCompare(right.termLearningModuleId ?? "");
      }
      if ((left.ordinal ?? Number.MAX_SAFE_INTEGER) !== (right.ordinal ?? Number.MAX_SAFE_INTEGER)) {
        return (left.ordinal ?? Number.MAX_SAFE_INTEGER) - (right.ordinal ?? Number.MAX_SAFE_INTEGER);
      }
      return left.activityId.localeCompare(right.activityId);
    }),
  };
}

/** Fields that identify a milestone. Date, zone, notes, and provenance may change without making it a new milestone. */
function milestoneIdentity(milestone: TermActivityMilestoneInput) {
  return [milestone.role, milestone.label, milestone.anchorPolicy, milestone.linkedTermActivityId ?? null,
    milestone.sourceTemplateId ?? null];
}

async function validateSnapshotMilestones(
  tx: RedesignTx,
  input: { termActivityId: string; baseActivityVersionId: string; milestones: TermActivityMilestoneInput[]; inheritedMilestones?: TermActivityMilestoneInput[] },
  references?: {
    activities: Map<string, { termId: string }>;
    templates: Map<string, { activityVersionId: string }>;
  },
) {
  const unmatchedLegacySelfLinks = (input.inheritedMilestones ?? [])
    .filter(source => source.linkedTermActivityId === input.termActivityId);
  for (const milestone of input.milestones) {
    if (milestone.linkedTermActivityId === input.termActivityId) {
      const index = unmatchedLegacySelfLinks.findIndex(source =>
        (source.id == null || milestone.id == null || source.id === milestone.id) &&
        isDeepStrictEqual(milestoneIdentity(source), milestoneIdentity(milestone)),
      );
      if (index === -1) throw new DomainInvariantError("A milestone cannot link to its own Term Activity");
      unmatchedLegacySelfLinks.splice(index, 1);
    }
    if (milestone.anchorPolicy === "follow_activity" && !milestone.linkedTermActivityId) {
      throw new DomainInvariantError("A milestone that follows an Activity needs a linked Term Activity in the same Term");
    }
    if ((milestone.anchorPolicy === "fixed_instant" || milestone.anchorPolicy === "standalone") && !milestone.occursAt) {
      throw new DomainInvariantError("A fixed or standalone milestone needs a date");
    }
    if (milestone.linkedTermActivityId) {
      const [owner, linked] = references
        ? [references.activities.get(input.termActivityId.toLowerCase()), references.activities.get(milestone.linkedTermActivityId.toLowerCase())]
        : await Promise.all([
        tx.termActivity.findUnique({ where: { id: input.termActivityId } }),
        tx.termActivity.findUnique({ where: { id: milestone.linkedTermActivityId } }),
      ]);
      if (!owner || !linked || linked.termId !== owner.termId) {
        if (milestone.anchorPolicy === "follow_activity") throw new DomainInvariantError("The linked Term Activity must be in the same Term");
        throw new NotFoundError("Term Activity not found");
      }
    }
    if (milestone.sourceTemplateId) {
      const template = references
        ? references.templates.get(milestone.sourceTemplateId.toLowerCase())
        : await tx.activityVersionMilestoneTemplate.findUnique({ where: { id: milestone.sourceTemplateId } });
      if (!template || template.activityVersionId !== input.baseActivityVersionId) {
        throw new DomainInvariantError("The milestone template must belong to the base Activity version");
      }
    }
  }
}

type RevisionSnapshotInput = {
  termActivityId: string;
  baseActivityVersionId: string;
  revision: number;
  title: string;
  summary: string | null;
  changeReason?: string | null;
  createdByInstructorId: string | null;
  detail: TermActivityRevisionDetailDraft;
  topicActions: TermActivityRevisionTopicActionInput[];
  milestones: TermActivityMilestoneInput[];
  inheritedMilestones?: TermActivityMilestoneInput[];
};

function revisionData(input: RevisionSnapshotInput) {
  return {
    termActivityId: input.termActivityId,
    revision: input.revision,
    baseActivityVersionId: input.baseActivityVersionId,
    title: input.title,
    summary: input.summary,
    changeReason: input.changeReason ?? null,
    createdByInstructorId: input.createdByInstructorId,
  };
}

function meetingData(revisionId: string, detail: Extract<TermActivityRevisionDetailDraft, { behaviorFamily: "meeting" }>) {
  return {
    termActivityRevisionId: revisionId,
    calendarSlotId: detail.calendarSlotId ?? null,
    startsAt: detail.startsAt ?? null,
    endsAt: detail.endsAt ?? null,
    status: detail.status ?? null,
    modality: detail.modality ?? null,
    overrideReason: detail.overrideReason ?? null,
    overrideEvidence: detail.overrideEvidence ?? null,
  };
}

function courseworkData(revisionId: string, detail: Extract<TermActivityRevisionDetailDraft, { behaviorFamily: "coursework" }>) {
  return {
    termActivityRevisionId: revisionId,
    effortMinMinutes: detail.effortMinMinutes ?? null,
    effortMaxMinutes: detail.effortMaxMinutes ?? null,
    lifecycleState: detail.lifecycleState ?? null,
    deliveryNotes: detail.deliveryNotes ?? null,
  };
}

function assessmentData(revisionId: string, detail: Extract<TermActivityRevisionDetailDraft, { behaviorFamily: "assessment" }>) {
  return {
    termActivityRevisionId: revisionId,
    effortMinMinutes: detail.effortMinMinutes ?? null,
    effortMaxMinutes: detail.effortMaxMinutes ?? null,
    lifecycleState: detail.lifecycleState ?? null,
    modality: detail.modality ?? null,
    deliveryNotes: detail.deliveryNotes ?? null,
  };
}

function topicActionData(revisionId: string, action: TermActivityRevisionTopicActionInput) {
  return {
    termActivityRevisionId: revisionId,
    topicVersionId: action.topicVersionId,
    action: action.action,
    notes: action.notes ?? null,
    provenance: action.provenance ?? null,
  };
}

function milestoneData(revisionId: string, milestone: TermActivityMilestoneInput) {
  return {
    termActivityRevisionId: revisionId,
    sourceTemplateId: milestone.sourceTemplateId ?? null,
    role: milestone.role,
    label: milestone.label,
    linkedTermActivityId: milestone.linkedTermActivityId ?? null,
    occursAt: milestone.occursAt == null ? null : new Date(milestone.occursAt),
    timeZone: milestone.timeZone ?? null,
    anchorPolicy: milestone.anchorPolicy,
    notes: milestone.notes ?? null,
    provenance: milestone.provenance ?? null,
  };
}

export async function createRevisionSnapshot(tx: RedesignTx, input: RevisionSnapshotInput) {
  await validateSnapshotMilestones(tx, input);
  const revision = await tx.termActivityRevision.create({ data: revisionData(input) });
  const { detail } = input;

  if (detail.behaviorFamily === "meeting") {
    await tx.termMeetingActivityRevision.create({ data: meetingData(revision.id, detail) });
  } else if (detail.behaviorFamily === "coursework") {
    await tx.termCourseworkActivityRevision.create({ data: courseworkData(revision.id, detail) });
  } else {
    await tx.termAssessmentActivityRevision.create({ data: assessmentData(revision.id, detail) });
  }

  for (const action of input.topicActions) {
    await tx.termActivityRevisionTopicAction.create({ data: topicActionData(revision.id, action) });
  }
  for (const milestone of input.milestones) {
    await tx.termActivityMilestone.create({ data: milestoneData(revision.id, milestone) });
  }
  return tx.termActivityRevision.findUnique({
    where: { id: revision.id },
    include: revisionInclude,
  });
}

export async function createRevisionSnapshots(tx: RedesignTx, inputs: readonly RevisionSnapshotInput[]) {
  const activityIds = new Set<string>();
  const templateIds = new Set<string>();
  for (const input of inputs) {
    for (const milestone of input.milestones) {
      if (milestone.linkedTermActivityId) {
        activityIds.add(input.termActivityId.toLowerCase());
        activityIds.add(milestone.linkedTermActivityId.toLowerCase());
      }
      if (milestone.sourceTemplateId) templateIds.add(milestone.sourceTemplateId.toLowerCase());
    }
  }
  const activities = new Map<string, { termId: string }>();
  const templates = new Map<string, { activityVersionId: string }>();
  for (const ids of batches([...activityIds])) {
    const rows: { id: string; termId: string }[] = await tx.termActivity.findMany({
      where: { id: { in: ids } }, select: { id: true, termId: true },
    });
    for (const row of rows) activities.set(row.id, row);
  }
  for (const ids of batches([...templateIds])) {
    const rows: { id: string; activityVersionId: string }[] = await tx.activityVersionMilestoneTemplate.findMany({
      where: { id: { in: ids } }, select: { id: true, activityVersionId: true },
    });
    for (const row of rows) templates.set(row.id, row);
  }

  const revisions = [];
  const meetings = [];
  const coursework = [];
  const assessments = [];
  const actions = [];
  const milestones = [];
  const createdAt = Date.now();
  for (const input of inputs) {
    await validateSnapshotMilestones(tx, input, { activities, templates });
    const id = randomUUID();
    revisions.push({ ...revisionData(input), id });
    const { detail } = input;
    if (detail.behaviorFamily === "meeting") meetings.push(meetingData(id, detail));
    else if (detail.behaviorFamily === "coursework") coursework.push(courseworkData(id, detail));
    else assessments.push(assessmentData(id, detail));
    actions.push(...input.topicActions.map(action => topicActionData(id, action)));
    milestones.push(...input.milestones.map((milestone, index) => ({
      ...milestoneData(id, milestone),
      createdAt: new Date(createdAt + index),
    })));
  }

  await createInBatches(tx.termActivityRevision, revisions);
  await createInBatches(tx.termMeetingActivityRevision, meetings);
  await createInBatches(tx.termCourseworkActivityRevision, coursework);
  await createInBatches(tx.termAssessmentActivityRevision, assessments);
  await createInBatches(tx.termActivityRevisionTopicAction, actions);
  await createInBatches(tx.termActivityMilestone, milestones);
  return revisions;
}

export async function advancePlannedRevisions(
  tx: RedesignTx,
  rows: readonly { termActivityId: string; expectedPlannedRevisionId: string | null; plannedRevisionId: string }[],
  options: { requireUndelivered?: boolean; conflictMessage?: string } = {},
) {
  for (const batch of batches(rows)) {
    const values = Prisma.join(batch.map(row => Prisma.sql`(
      ${row.termActivityId}::uuid, ${row.expectedPlannedRevisionId}::uuid, ${row.plannedRevisionId}::uuid
    )`));
    const count = await tx.$executeRaw(Prisma.sql`
      UPDATE term_activities AS target
      SET planned_revision_id = source.revision_id, updated_at = ${new Date().toISOString()}::timestamptz AT TIME ZONE 'UTC'
      FROM (VALUES ${values}) AS source(id, expected_revision_id, revision_id)
      WHERE target.id = source.id
        AND target.planned_revision_id IS NOT DISTINCT FROM source.expected_revision_id
        ${options.requireUndelivered ? Prisma.sql`AND target.delivered_revision_id IS NULL` : Prisma.empty}
    `);
    if (count !== batch.length) throw new ConcurrencyConflictError(options.conflictMessage);
  }
}

export async function loadRevisionTargets<T>(
  tx: RedesignTx,
  ids: readonly string[],
  include: Record<string, unknown>,
) {
  const targets = new Map<string, T & { id: string; revisions: { revision: number }[] }>();
  for (const batch of batches(ids)) {
    const rows: (T & { id: string; revisions: { revision: number }[] })[] = await tx.termActivity.findMany({
      where: { id: { in: batch } },
      include: { ...include, revisions: { orderBy: { revision: "desc" }, take: 1 } },
    });
    for (const row of rows) targets.set(row.id, row);
  }
  return targets;
}

export const revisionInclude = {
  baseActivityVersion: { include: { courseworkDetail: true, assessmentDetail: true } },
  meetingDetail: true,
  courseworkDetail: true,
  assessmentDetail: true,
  topicActions: { orderBy: [{ topicVersionId: "asc" as const }, { action: "asc" as const }, { id: "asc" as const }] },
  milestones: { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] },
};

async function validateTermActivityDraft(
  tx: RedesignTx,
  instructorId: string,
  termActivity: { activityTypeVersion?: { activityType: { behaviorFamily: string } }; plannedActivityVersion: { meetingDetail?: unknown; courseworkDetail?: unknown; assessmentDetail?: unknown }; termId: string; term: { courseId: string; status: "planned" | "active" | "closed" } },
  draft: TermActivityRevisionDraft,
) {
  const base = termActivity.plannedActivityVersion;
  const family = termActivity.activityTypeVersion?.activityType.behaviorFamily ?? (base?.meetingDetail ? "meeting" : base?.courseworkDetail ? "coursework" : base?.assessmentDetail ? "assessment" : null);
  if (family && family !== draft.detail.behaviorFamily) throw new DomainInvariantError("Revision detail family must match the Activity family");
  if (draft.detail.behaviorFamily !== "meeting") {
    assertEffort(draft.detail.effortMinMinutes, draft.detail.effortMaxMinutes);
  } else if ("effortMinMinutes" in draft.detail || "effortMaxMinutes" in draft.detail) {
    throw new DomainInvariantError("Meetings do not carry student effort");
  }
  if (draft.detail.behaviorFamily === "meeting" && draft.detail.calendarSlotId) {
    const slot = await getOwnedCalendarSlotForInstructor(tx, instructorId, draft.detail.calendarSlotId);
    if (slot.termId !== termActivity.termId) {
      throw new NotFoundError("Calendar slot not found");
    }
  }

  for (const action of draft.topicActions ?? []) {
    const topicVersion = await tx.topicVersion.findUnique({
      where: { id: action.topicVersionId },
      include: { topic: { select: { courseId: true, course: { select: { instructorId: true } } } } },
    });
    if (!topicVersion || topicVersion.topic.course?.instructorId !== instructorId) {
      throw new NotFoundError("Topic version not found");
    }
    assertSameCourse(termActivity.term.courseId, topicVersion.topic.courseId, "Term Activity topic action");
  }
}

function changedMilestones(before: TermActivityMilestoneInput[], after: TermActivityMilestoneInput[]) {
  const unmatched = [...before];
  const added = after.filter((milestone) => {
    const index = unmatched.findIndex((previous) =>
      isDeepStrictEqual(milestoneData("", previous), milestoneData("", milestone)),
    );
    if (index === -1) return true;
    unmatched.splice(index, 1);
    return false;
  });
  return { removed: unmatched, added };
}

async function buildRevisionPreview(
  tx: RedesignTx,
  input: {
    instructorId: string;
    termActivityId: string;
    draft: TermActivityRevisionDraft;
    advancePointer?: "planned" | "delivered";
    carryForward?: TermActivityCarryForward[];
  },
) {
  const termActivity = await getOwnedTermActivityForInstructor(tx, input.instructorId, input.termActivityId);
  const hydrated = await tx.termActivity.findUnique({
    where: { id: input.termActivityId },
    include: {
      term: true,
      plannedActivityVersion: { include: { courseworkDetail: true, assessmentDetail: true, meetingDetail: true } },
      activityTypeVersion: { include: { activityType: true } },
      plannedRevision: { include: revisionInclude },
      deliveredRevision: { include: revisionInclude },
      revisions: { orderBy: { revision: "desc" }, take: 1 },
    },
  });
  if (!hydrated) {
    throw new NotFoundError("Term Activity not found");
  }

  const current =
    input.advancePointer === "planned"
      ? hydrated.plannedRevision
      : effectiveRevision({ delivered: hydrated.deliveredRevision, planned: hydrated.plannedRevision });
  // The server owns the carry markers: a draft keeps one only when the saved record already has it.
  const topicActions: TermActivityRevisionTopicActionInput[] = (input.draft.topicActions ?? current?.topicActions ?? []).map((action: TermActivityRevisionTopicActionInput) => ({
    ...action,
    provenance: withServerCarryMarkers(
      action.provenance,
      current?.topicActions.find((saved: { topicVersionId: string; action: string }) => saved.topicVersionId === action.topicVersionId && saved.action === action.action),
    ),
  }));
  const milestones: TermActivityMilestoneInput[] =
    input.draft.milestones ?? current?.milestones ?? [];
  const draft = {
    ...input.draft,
    topicActions,
    milestones,
    detail: keepEffortOverride(
      input.draft.detail,
      current?.courseworkDetail ?? current?.assessmentDetail,
    ),
  };
  if (draft.detail.behaviorFamily === "meeting" && draft.detail.startsAt &&
      new Date(draft.detail.startsAt).getTime() !== current?.meetingDetail?.startsAt?.getTime()) {
    const patterns = await tx.termMeetingPattern.findMany({
      where: { termId: hydrated.termId },
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
      orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    });
    const zoneArgs = {
      typeKey: hydrated.activityTypeVersion?.activityTypeId ?? `version:${hydrated.activityTypeVersionId}`,
      patterns: patterns.map((pattern: { id: string; activityTypeVersion: { activityTypeId: string }; daysOfWeek: string[]; startsOn: Date; endsOn: Date; timeZone: string }) => ({
        id: pattern.id,
        typeKey: pattern.activityTypeVersion.activityTypeId,
        daysOfWeek: pattern.daysOfWeek,
        startsOn: pattern.startsOn.toISOString().slice(0, 10),
        endsOn: pattern.endsOn.toISOString().slice(0, 10),
        timeZone: pattern.timeZone,
      })),
      // The client's Term zone is its first pattern's zone, so the server uses the same.
      termTimeZone: patterns[0]?.timeZone ?? "UTC",
      startsAt: new Date(draft.detail.startsAt).toISOString(),
    };
    // Load every swap weekday first, so the resolver sees the same inputs as the
    // calendar: a swap date follows another weekday's patterns but keeps its
    // actual date, in whichever zone the instant lands.
    const term = await tx.term.findUniqueOrThrow({ where: { id: hydrated.termId } });
    const swaps = await loadTermTeachingDaySwaps(tx, term);
    // Monday-first, as resolveMeetingZone expects.
    const effectiveWeekdays = new Map<string, number>(
      [...swaps.values()].map((swap) => [swap.date, (swap.effectiveWeekday + 6) % 7]),
    );
    // When the instant is a valid date in more than one pattern zone, the date
    // the editor chose (its calendar slot) decides which zone's date is kept.
    const chosenSlot = draft.detail.calendarSlotId
      ? await tx.calendarSlot.findUnique({ where: { id: draft.detail.calendarSlotId }, select: { termId: true, date: true } })
      : null;
    const preferDate = chosenSlot?.termId === hydrated.termId && chosenSlot.date ? chosenSlot.date.toISOString().slice(0, 10) : null;
    const date = resolveMeetingZone({ ...zoneArgs, effectiveWeekdays, preferDate }).date!;
    const slot = await tx.calendarSlot.findFirst({ where: { termId: hydrated.termId, date: new Date(`${date}T00:00:00Z`) } });
    draft.detail = { ...draft.detail, calendarSlotId: slot?.id ?? null };
  }
  await validateTermActivityDraft(tx, input.instructorId, hydrated, draft);
  const carried = await resolveCarryForward(tx, {
    term: hydrated.term, sourceActivityId: hydrated.id, advancePointer: input.advancePointer ?? "delivered",
    carryForward: input.carryForward ?? [], draftTopicActions: draft.topicActions, currentTopicActions: current?.topicActions ?? [], now: new Date(),
  });
  // The delivered record names the meeting each carried action went to.
  draft.topicActions = markCarriedActions(draft.topicActions, input.carryForward ?? []);
  await validateSnapshotMilestones(tx, { termActivityId: hydrated.id, baseActivityVersionId: hydrated.plannedActivityVersionId, milestones: draft.milestones, inheritedMilestones: current?.milestones ?? [] });

  const before: TermActivityMilestoneInput[] = current?.milestones ?? [];
  const { removed, added } = input.draft.milestones
    ? changedMilestones(before, milestones)
    : { removed: [], added: [] };
  const editsMilestones = removed.length + added.length > 0;
  // A delivered revision records what happened. Planned edits cannot alter
  // milestones after delivery, and both paths validate newly introduced links.
  const recordsDelivery = input.advancePointer === "delivered";
  if (editsMilestones) {
    assertWritableTerm(hydrated.term.status);
    if (recordsDelivery && hydrated.term.status !== "active") {
      throw new DomainInvariantError("Delivered revisions may only be created for active Terms");
    }
    if (!recordsDelivery && hydrated.deliveredRevisionId) {
      throw new DomainInvariantError("Delivered Activities cannot have their milestones edited");
    }
    const newLinks = [...new Set(added.flatMap(({ id, linkedTermActivityId }) =>
      linkedTermActivityId && !before.some((previous) => previous.id === id && previous.linkedTermActivityId === linkedTermActivityId)
        ? [linkedTermActivityId.toLowerCase()] : [],
    ))];
    if (newLinks.length) {
      const meetingCount = await tx.termActivity.count({ where: {
        id: { in: newLinks }, termId: hydrated.termId, archivedAt: null,
        activityTypeVersion: { activityType: { behaviorFamily: "meeting" } },
      } });
      if (meetingCount !== newLinks.length) throw new DomainInvariantError("Select a meeting in this Term");
    }
  }
  const now = Date.now();
  const requiresPastConfirmation =
    (!recordsDelivery && [...removed, ...added].some(({ occursAt }) => occursAt != null && new Date(occursAt).getTime() < now)) ||
    (recordsDelivery && (await changesPastMeeting(tx, current, draft, now)));

  // A milestone that keeps its identity is the same milestone, even with a new date:
  // it keeps its saved id, so a warning that already existed is not reported as new.
  const unmatchedBefore = [...before];
  const takeBefore = (matches: (previous: TermActivityMilestoneInput) => boolean) => {
    const at = unmatchedBefore.findIndex(matches);
    return at === -1 ? null : unmatchedBefore.splice(at, 1)[0].id ?? null;
  };
  const draftMilestones = draft.milestones ?? [];
  const retainedIds: (string | null)[] = draftMilestones.map((milestone) =>
    milestone.id ? takeBefore((previous) => previous.id === milestone.id) : null);
  draftMilestones.forEach((milestone, index) => {
    if (retainedIds[index] || milestone.id) return;
    retainedIds[index] = takeBefore((previous) =>
      isDeepStrictEqual(milestoneIdentity(previous), milestoneIdentity(milestone)));
  });
  const nextRevision = (hydrated.revisions[0]?.revision ?? 0) + 1;
  const expectedCurrentRevisionId =
    input.advancePointer === "planned"
      ? hydrated.plannedRevisionId
      : hydrated.deliveredRevisionId;
  const proposedRevision = {
    id: `preview-${hydrated.id}-${nextRevision}`,
    baseActivityVersion: hydrated.plannedActivityVersion,
    termActivityId: hydrated.id,
    revision: nextRevision,
    baseActivityVersionId: hydrated.plannedActivityVersionId,
    title: draft.title,
    summary: draft.summary ?? null,
    changeReason: draft.changeReason ?? null,
    createdByInstructorId: input.instructorId,
    createdAt: new Date(),
    meetingDetail:
      draft.detail.behaviorFamily === "meeting"
        ? {
            calendarSlotId: draft.detail.calendarSlotId ?? null,
            startsAt: draft.detail.startsAt ?? null,
            endsAt: draft.detail.endsAt ?? null,
            status: draft.detail.status ?? null,
            modality: draft.detail.modality ?? null,
            overrideReason: draft.detail.overrideReason ?? null,
            overrideEvidence: draft.detail.overrideEvidence ?? null,
          }
        : null,
    courseworkDetail:
      draft.detail.behaviorFamily === "coursework"
        ? {
            effortMinMinutes: draft.detail.effortMinMinutes ?? null,
            effortMaxMinutes: draft.detail.effortMaxMinutes ?? null,
            lifecycleState: draft.detail.lifecycleState ?? null,
            deliveryNotes: draft.detail.deliveryNotes ?? null,
          }
        : null,
    assessmentDetail:
      draft.detail.behaviorFamily === "assessment"
        ? {
            effortMinMinutes: draft.detail.effortMinMinutes ?? null,
            effortMaxMinutes: draft.detail.effortMaxMinutes ?? null,
            lifecycleState: draft.detail.lifecycleState ?? null,
            modality: draft.detail.modality ?? null,
            deliveryNotes: draft.detail.deliveryNotes ?? null,
          }
        : null,
    topicActions: (draft.topicActions ?? []).map((action, index) => ({
      id: `preview-topic-action-${index}`,
      termActivityRevisionId: `preview-${hydrated.id}-${nextRevision}`,
      topicVersionId: action.topicVersionId,
      action: action.action,
      notes: action.notes ?? null,
      provenance: action.provenance ?? null,
    })),
    milestones: (draft.milestones ?? []).map((milestone, index) => ({
      // A retained milestone keeps its saved id, so findings about it are not new.
      id: retainedIds[index] ?? `preview-milestone-${index}`,
      termActivityRevisionId: `preview-${hydrated.id}-${nextRevision}`,
      sourceTemplateId: milestone.sourceTemplateId ?? null,
      role: milestone.role,
      label: milestone.label,
      linkedTermActivityId: milestone.linkedTermActivityId ?? null,
      occursAt: milestone.occursAt ?? null,
      timeZone: milestone.timeZone ?? null,
      anchorPolicy: milestone.anchorPolicy,
      notes: milestone.notes ?? null,
      provenance: milestone.provenance ?? null,
      createdAt: new Date(index),
    })),
  };

  return {
    termActivity,
    nextRevision,
    draft,
    inheritedMilestones: before,
    editsMilestones,
    requiresPastConfirmation,
    expectedCurrentRevisionId,
    proposedRevision,
    carried,
  };
}

type PastCheckRevision = {
  title: string;
  summary: string | null;
  meetingDetail?: { calendarSlotId: string | null; startsAt: Date | null; endsAt: Date | null; status: string | null; modality: string | null } | null;
  topicActions: { topicVersionId: string; action: string; notes: string | null; provenance: unknown }[];
} | null | undefined;

function meetingContent(revision: { title: string; summary?: string | null; topicActions: { topicVersionId: string; action: string; notes?: string | null; provenance?: unknown }[] },
  detail: { calendarSlotId?: string | null; startsAt?: Date | null; endsAt?: Date | null; status?: string | null; modality?: string | null } | null | undefined) {
  return {
    title: revision.title, summary: revision.summary ?? null,
    detail: {
      calendarSlotId: detail?.calendarSlotId ?? null, startsAt: detail?.startsAt?.getTime() ?? null,
      endsAt: detail?.endsAt?.getTime() ?? null, status: detail?.status ?? null, modality: detail?.modality ?? null,
    },
    topicActions: revision.topicActions
      .map((action) => ({ topicVersionId: action.topicVersionId, action: action.action, notes: action.notes ?? null, provenance: action.provenance ?? null }))
      .sort((left, right) => `${left.topicVersionId}:${left.action}`.localeCompare(`${right.topicVersionId}:${right.action}`)),
  };
}

/**
 * A delivery correction that changes a meeting already held rewrites a past record, so
 * principle 9 asks for an explicit confirmation. Confirming a meeting exactly as recorded
 * changes nothing and needs none.
 */
async function changesPastMeeting(tx: RedesignTx, current: PastCheckRevision, draft: TermActivityRevisionDraft, now: number) {
  if (!current?.meetingDetail || draft.detail.behaviorFamily !== "meeting") return false;
  if (isDeepStrictEqual(meetingContent(current, current.meetingDetail), meetingContent({ ...draft, topicActions: draft.topicActions ?? [] }, draft.detail))) return false;
  const saved = current.meetingDetail;
  if (saved.startsAt) return saved.startsAt.getTime() < now;
  if (!saved.calendarSlotId) return false;
  const slot = await tx.calendarSlot.findUnique({ where: { id: saved.calendarSlotId }, select: { date: true } });
  return Boolean(slot) && slot.date.getTime() + 86_400_000 <= now;
}

export async function listTermActivitiesForTerm(
  db: RedesignDb,
  instructorId: string,
  termId: string,
) {
  return db.$transaction(async (tx) => {
    await getOwnedTermForInstructor(tx, instructorId, termId);
    return tx.termActivity.findMany({
      where: { termId },
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
      orderBy: [
        { termLearningModuleId: "asc" },
        { ordinal: "asc" },
        { createdAt: "asc" },
        { id: "asc" },
      ],
    });
  });
}

export async function listTermActivitiesForTermWithRevisions(
  db: RedesignDb,
  instructorId: string,
  termId: string,
) {
  return db.$transaction(async (tx) => {
    await getOwnedTermForInstructor(tx, instructorId, termId);
    const termActivities = await tx.termActivity.findMany({
      where: { termId },
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
      orderBy: [
        { termLearningModuleId: "asc" },
        { ordinal: "asc" },
        { createdAt: "asc" },
        { id: "asc" },
      ],
    });
    const revisionIds = termActivities.flatMap((activity: {
      plannedRevisionId: string | null;
      deliveredRevisionId: string | null;
    }) =>
      [activity.plannedRevisionId, activity.deliveredRevisionId].filter(
        (id): id is string => id !== null,
      ),
    );
    const revisions = await tx.termActivityRevision.findMany({
      where: { id: { in: revisionIds } },
      include: revisionInclude,
    });
    const revisionsById = new Map(revisions.map((revision: { id: string }) => [revision.id, revision]));

    return {
      termActivities,
      revisionsByTermActivityId: Object.fromEntries(
        termActivities.map((activity: {
          id: string;
          plannedRevisionId: string | null;
          deliveredRevisionId: string | null;
        }) => [
          activity.id,
          {
            planned: activity.plannedRevisionId
              ? revisionsById.get(activity.plannedRevisionId) ?? null
              : null,
            delivered: activity.deliveredRevisionId
              ? revisionsById.get(activity.deliveredRevisionId) ?? null
              : null,
          },
        ]),
      ),
    };
  });
}

export async function getTermActivityForInstructor(
  db: RedesignDb,
  instructorId: string,
  termActivityId: string,
) {
  return db.$transaction((tx) => getOwnedTermActivityForInstructor(tx, instructorId, termActivityId));
}

function adoptionPreview(
  { term, candidates, existingActivities, alreadyAdopted }: Awaited<ReturnType<typeof buildAdoptionCandidates>>,
  expectedCurrentActivityCount: number,
) {
  const adoptedIds = new Set([...existingActivities.filter((row) => !row.archivedAt).map((row) => row.activityId), ...candidates.map((row) => row.activityId)]);
  return {
    kind: "preview" as const,
    previewToken: previewToken({
      termId: term.id,
      expectedCurrentActivityCount,
      candidates: candidates.map((candidate) => ({
        activityId: candidate.activityId,
        activityVersionId: candidate.activityVersionId,
        termLearningModuleId: candidate.termLearningModuleId,
        ordinal: candidate.ordinal,
        milestoneTemplates: candidate.milestoneTemplates,
      })),
    }),
    expectedCurrentActivityCount,
    alreadyAdopted,
    candidates: candidates.map((candidate) => {
      // A milestone with no date must follow a Term Activity: the database
      // rejects an undated standalone milestone. A template that has nothing
      // to follow is not created, and the preview lists it here.
      const notCreated = candidate.milestoneTemplates
        .flatMap((template) => {
          if (!template.linkedActivityId)
            return [{ sourceTemplateId: template.id, label: template.label, reason: "The template has no linked Activity to follow" }];
          const reason = template.linkedActivityId === candidate.activityId
            ? "A milestone cannot follow its own Activity"
            : existingActivities.some((row) => row.activityId === template.linkedActivityId && row.archivedAt)
              ? "Linked Activity is archived in this Term"
              : !adoptedIds.has(template.linkedActivityId) ? "Linked Activity is not adopted in this Term" : null;
          return reason ? [{ sourceTemplateId: template.id, label: template.label, reason }] : [];
        });
      return {
        activityId: candidate.activityId,
        activityVersionId: candidate.activityVersionId,
        adoptedLabel: candidate.adoptedLabel,
        milestoneCount: candidate.milestoneTemplates.length - notCreated.length,
        notCreatedMilestones: notCreated,
        ordinal: candidate.ordinal,
        termLearningModuleId: candidate.termLearningModuleId,
      };
    }),
    impact: emptyImpact(),
  };
}

export async function previewTermActivityAdoption(db: RedesignDb, input: AdoptionInput) {
  return db.$transaction(async (tx) => {
    const adoption = await buildAdoptionCandidates(tx, input);
    const count = await tx.termActivity.count({ where: { termId: adoption.term.id } });
    return adoptionPreview(adoption, count);
  });
}

export async function applyTermActivityAdoption(
  db: RedesignDb,
  input: AdoptionInput & { previewToken: string; expectedCurrentActivityCount: number },
) {
  try {
    return await db.$transaction(
      async (tx) => {
        // Serialize with Term activation, then read the Term status after the lock.
        await lockTermRow(tx, input.termId);
        const adoption = await buildAdoptionCandidates(tx, input);
        const count = await tx.termActivity.count({ where: { termId: adoption.term.id } });
        const preview = adoptionPreview(adoption, count);
        const term = await getOwnedTermForInstructor(tx, input.instructorId, input.termId);
        assertWritableTerm(term.status);

        if (
          preview.previewToken !== input.previewToken ||
          preview.expectedCurrentActivityCount !== input.expectedCurrentActivityCount
        ) {
          throw new ConcurrencyConflictError("Term Activity adoption preview is stale");
        }

        const currentCount = await tx.termActivity.count({ where: { termId: term.id } });
        if (currentCount !== input.expectedCurrentActivityCount) {
          throw new ConcurrencyConflictError("Term Activity adoption changed while this edit was in progress");
        }

        const createdAt = Date.now();
        const createdActivities = adoption.candidates.map((candidate, index) => ({
          createdAt: new Date(createdAt + index),
          id: randomUUID(),
          termId: term.id,
          courseId: term.courseId,
          activityId: candidate.activityId,
          plannedActivityVersionId: candidate.activityVersionId,
          activityTypeVersionId: candidate.activityTypeVersionId,
          adoptedLabel: candidate.adoptedLabel,
          termLearningModuleId: candidate.termLearningModuleId,
          ordinal: candidate.ordinal,
          lifecycleState: null,
        }));
        await createInBatches(tx.termActivity, createdActivities);
        const linkedIds = new Map(
          [...adoption.existingActivities.filter(row => !row.archivedAt), ...createdActivities]
            .map(row => [row.activityId, row.id]),
        );
        const snapshots = adoption.candidates.map((candidate, index): RevisionSnapshotInput => ({
          termActivityId: createdActivities[index].id,
          baseActivityVersionId: candidate.activityVersionId,
          revision: 1,
          title: candidate.baseRevision.title,
          summary: candidate.baseRevision.summary,
          createdByInstructorId: input.instructorId,
          detail: candidate.baseRevision.detail,
          topicActions: candidate.baseRevision.topicActions,
          milestones: candidate.milestoneTemplates.flatMap(template => {
            const linkedTermActivityId = template.linkedActivityId && template.linkedActivityId !== candidate.activityId
              ? linkedIds.get(template.linkedActivityId)
              : null;
            // The preview lists undated milestones that have nothing to follow.
            if (!linkedTermActivityId) return [];
            return [{
              sourceTemplateId: template.id, role: template.role, label: template.label,
              timeZone: template.timeZone, notes: template.notes, occursAt: null,
              linkedTermActivityId, anchorPolicy: "follow_activity",
            }];
          }),
        }));
        const revisions = await createRevisionSnapshots(tx, snapshots);
        await advancePlannedRevisions(tx, revisions.map(revision => ({
          termActivityId: revision.termActivityId,
          expectedPlannedRevisionId: null,
          plannedRevisionId: revision.id,
        })), { conflictMessage: "Term Activity adoption changed while this edit was in progress" });

        // Meetings join their Term's series. A planned Term shows tentative
        // numbers; an active Term numbers the new meetings after the existing ones.
        if (term.status === "active") await assignTermMeetingNumbers(tx, term.id);
        else await attachTermMeetingSeries(tx, term.id);

        return {
          kind: "applied" as const,
          termActivities: await tx.termActivity.findMany({
            where: { termId: term.id },
            include: { activityTypeVersion: { select: { activityTypeId: true } } },
            orderBy: [{ termLearningModuleId: "asc" }, { ordinal: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          }),
        };
      },
      { timeout: 300_000, maxWait: 30_000 },
    );
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new ConcurrencyConflictError("Term Activity adoption changed while this edit was in progress");
    throw error;
  }
}

export async function previewTermActivityRevision(
  db: RedesignDb,
  input: {
    instructorId: string;
    termActivityId: string;
    draft: TermActivityRevisionDraft;
    advancePointer?: "planned" | "delivered";
    carryForward?: TermActivityCarryForward[];
  },
) {
  return db.$transaction(async (tx) => {
    const preview = await buildRevisionPreview(tx, input);
    return {
      kind: "preview" as const,
      previewToken: previewToken({
        termActivityId: input.termActivityId,
        advancePointer: input.advancePointer ?? "delivered",
        expectedCurrentRevisionId: preview.expectedCurrentRevisionId,
        draft: preview.draft,
        ...(preview.requiresPastConfirmation ? { requiresPastConfirmation: true } : {}),
        ...carryTokenFields(preview.carried),
      }),
      requiresPastConfirmation: preview.requiresPastConfirmation,
      expectedCurrentRevisionId: preview.expectedCurrentRevisionId,
      proposedRevision: preview.proposedRevision,
      impact: emptyImpact(),
      affects: await revisionAffects(
        tx, preview.termActivity.term, input.termActivityId, toTermActivityRevisionDto(preview.proposedRevision),
        input.advancePointer ?? "delivered", new Date(),
        preview.carried.map(({ target, proposed }) => ({ termActivityId: target.id, proposed })),
      ),
    };
  });
}

/** The token covers each target's planned revision, so a target that changed after the preview is stale. */
function carryTokenFields(carried: readonly ResolvedCarry[]) {
  return carried.length
    ? { carry: carried.flatMap(({ carries, target }) => carries.map((carry) => ({ ...carry, plannedRevisionId: target.plannedRevisionId }))) }
    : {};
}

export async function applyTermActivityRevision(
  db: RedesignDb,
  input: {
    instructorId: string;
    termActivityId: string;
    expectedCurrentRevisionId: string | null;
    previewToken: string;
    confirmedPast?: boolean;
    advancePointer: "planned" | "delivered";
    draft: TermActivityRevisionDraft;
    carryForward?: TermActivityCarryForward[];
  },
) {
  try {
    return await db.$transaction(async (tx) => {
      const preview = await buildRevisionPreview(tx, {
        instructorId: input.instructorId,
        termActivityId: input.termActivityId,
        draft: input.draft,
        advancePointer: input.advancePointer,
        carryForward: input.carryForward,
      });
      const termActivity = await tx.termActivity.findUnique({
        where: { id: input.termActivityId },
        include: { term: true, revisions: { orderBy: { revision: "desc" }, take: 1 } },
      });
      if (!termActivity) {
        throw new NotFoundError("Term Activity not found");
      }
      if (input.advancePointer === "planned" && preview.editsMilestones && termActivity.deliveredRevisionId) {
        throw new ConcurrencyConflictError("The Term Activity was delivered while this edit was in progress");
      }
      if (input.advancePointer === "delivered") {
        if (termActivity.term.status !== "active") {
          throw new DomainInvariantError("Delivered revisions may only be created for active Terms");
        }
      } else {
        assertWritableTerm(termActivity.term.status);
      }

      if (
        previewToken({
          termActivityId: input.termActivityId,
          advancePointer: input.advancePointer,
          expectedCurrentRevisionId: preview.expectedCurrentRevisionId,
          draft: preview.draft,
          ...(preview.requiresPastConfirmation ? { requiresPastConfirmation: true } : {}),
          ...carryTokenFields(preview.carried),
        }) !== input.previewToken
      ) {
        throw new ConcurrencyConflictError("Term Activity revision preview is stale");
      }
      if (preview.expectedCurrentRevisionId !== input.expectedCurrentRevisionId) {
        throw new ConcurrencyConflictError("The Term Activity changed while this edit was in progress");
      }

      if (preview.requiresPastConfirmation && !input.confirmedPast) {
        throw new DomainInvariantError("Confirm the change to a past meeting or milestone date before applying");
      }

      const revision = await createRevisionSnapshot(tx, {
        termActivityId: termActivity.id,
        baseActivityVersionId: termActivity.plannedActivityVersionId,
        revision: (termActivity.revisions[0]?.revision ?? 0) + 1,
        title: input.draft.title,
        summary: input.draft.summary ?? null,
        changeReason: input.draft.changeReason ?? null,
        createdByInstructorId: input.instructorId,
        detail: preview.draft.detail,
        topicActions: preview.draft.topicActions,
        milestones: preview.draft.milestones,
        inheritedMilestones: preview.inheritedMilestones,
      });
      if (!revision) {
        throw new NotFoundError("Term Activity revision not found");
      }

      const pointerField =
        input.advancePointer === "planned" ? "plannedRevisionId" : "deliveredRevisionId";
      const advanced = await tx.termActivity.updateMany({
        where: {
          id: termActivity.id,
          [pointerField]: input.expectedCurrentRevisionId,
          ...(input.advancePointer === "planned" ? { deliveredRevisionId: termActivity.deliveredRevisionId } : {}),
        },
        data: {
          [pointerField]: revision.id,
          ...(input.advancePointer === "delivered" || !termActivity.deliveredRevisionId
            ? { lifecycleState: lifecycleStateFromDetail(input.draft.detail) }
            : {}),
        },
      });
      if (advanced.count !== 1) {
        throw new ConcurrencyConflictError("The Term Activity changed while this edit was in progress");
      }

      // Each carried Topic action becomes a new planned action on its target, in this transaction.
      const carriedRevisions = [];
      for (const { target, carries } of preview.carried) {
        const created = await createRevisionSnapshot(tx, {
          termActivityId: target.id,
          baseActivityVersionId: target.baseActivityVersionId,
          revision: target.nextRevision,
          title: target.title,
          summary: target.summary,
          changeReason: `Carried forward from ${input.draft.title}: not covered.`,
          createdByInstructorId: input.instructorId,
          detail: target.detail,
          topicActions: target.topicActions.map((action) =>
            carries.some((carry) => action.topicVersionId === carry.topicVersionId && action.action === carry.action)
              ? { ...action, provenance: carriedProvenance(termActivity.id, revision.id) }
              : action),
          milestones: target.milestones,
          inheritedMilestones: target.milestones,
        });
        if (!created) throw new NotFoundError("Term Activity revision not found");
        const moved = await tx.termActivity.updateMany({
          where: { id: target.id, plannedRevisionId: target.plannedRevisionId, deliveredRevisionId: null },
          data: { plannedRevisionId: created.id },
        });
        if (moved.count !== 1) throw new ConcurrencyConflictError("The target meeting changed while this edit was in progress");
        carriedRevisions.push(created);
      }

      const updated = await tx.termActivity.findUnique({ where: { id: termActivity.id } });
      if (!updated) {
        throw new NotFoundError("Term Activity not found");
      }

      return {
        kind: "applied" as const,
        termActivity: updated,
        revision,
        carriedRevisions,
      };
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConcurrencyConflictError("The Term Activity changed while this edit was in progress");
    }
    throw error;
  }
}
