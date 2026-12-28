import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { TermStartingPlanPreview, TermStartingSource } from "@/lib/redesign-contract";
import { toTermActivityRevisionDto, toTermCalendarExceptionDto } from "@/lib/redesign-serializers";
import { toTopicPrerequisiteDto } from "@/lib/redesign-serializers";
import { checkStartingPlanOrder } from "@/lib/term-start-order";
import { dateOnly, localDate } from "@/lib/term-revision-rules";
import { sourceVersionForClone } from "./clone-service";
import { createInBatches } from "./db-batches";
import { ConcurrencyConflictError, DomainInvariantError } from "./errors";
import { assertSameCourse } from "./invariants";
import { attachTermMeetingSeries } from "./meeting-series-service";
import { planMeetingPlacement, type MeetingPlacementInput } from "./meeting-placement";
import { planMilestoneDating } from "./milestone-dating";
import { compareModuleDelivery } from "./offering-service";
import { getOwnedTermForInstructor } from "./ownership-service";
import {
  advancePlannedRevisions, createRevisionSnapshots, revisionInclude, snapshotDetailFromVersion,
} from "./term-activity-service";
import type { RedesignTx } from "./types";

const activityInclude = {
  activityTypeVersion: { include: { activityType: true } },
  plannedActivityVersion: {
    include: {
      meetingDetail: true, courseworkDetail: true, assessmentDetail: true,
      topicActions: {
        include: { topicVersion: { select: { topicId: true, title: true } } },
        orderBy: [{ topicVersionId: "asc" }, { action: "asc" }],
      },
      milestoneTemplates: { orderBy: [{ sequence: "asc" }, { id: "asc" }] },
    },
  },
  plannedRevision: { include: revisionInclude },
  deliveredRevision: { include: revisionInclude },
} satisfies Prisma.TermActivityInclude;

type SourceActivity = Prisma.TermActivityGetPayload<{ include: typeof activityInclude }>;
type ModuleSelection = {
  id: string;
  learningModuleId: string;
  learningModuleVersionId: string;
  title: string;
  revision: number;
  sequence: number;
  notes: string | null;
  topicVersions: { topicId: string; topicVersionId: string }[];
  topicChanges: TermStartingPlanPreview["modules"][number]["topicChanges"];
};
type TargetCalendar = {
  startDate: Date;
  endDate: Date;
  candidates: { date: Date; slotType: string }[];
  patterns?: MeetingPlacementInput["patterns"];
  swaps?: { date: string; effectiveWeekday: number }[];
};

async function loadCurrentModules(tx: RedesignTx, courseId: string): Promise<ModuleSelection[]> {
  const rows: Prisma.LearningModuleGetPayload<{ include: { currentVersion: true } }>[] =
    await tx.learningModule.findMany({
      where: { courseId, archivedAt: null, currentVersionId: { not: null } },
      include: { currentVersion: true },
      orderBy: [{ currentVersion: { defaultSequence: { sort: "asc", nulls: "last" } } }, { stableCode: "asc" }],
    });
  return rows.flatMap((row, index) => row.currentVersion ? [{
    id: row.id, learningModuleId: row.id, learningModuleVersionId: row.currentVersion.id,
    title: row.currentVersion.title, revision: row.currentVersion.revision, sequence: index + 1,
    notes: null, topicVersions: [], topicChanges: [],
  }] : []);
}

async function loadEarlierModules(tx: RedesignTx, termId: string): Promise<ModuleSelection[]> {
  const versionInclude = {
    topics: { select: { topicVersionId: true, topicVersion: { select: { topicId: true } } }, orderBy: { sequence: "asc" } },
  } as const;
  const include = {
    learningModuleVersion: { include: versionInclude },
    deliveredLearningModuleVersion: { include: versionInclude },
  } as const;
  const rows: Prisma.TermLearningModuleGetPayload<{ include: typeof include }>[] =
    await tx.termLearningModule.findMany({ where: { termId }, include, orderBy: { sequence: "asc" } });
  return Promise.all(rows.map(async (row) => {
    const version = row.deliveredLearningModuleVersion ?? row.learningModuleVersion;
    const changes = row.deliveredLearningModuleVersionId && row.deliveredLearningModuleVersionId !== row.learningModuleVersionId
      ? (await compareModuleDelivery(tx, row)).topicChanges : [];
    const topicVersions: { id: string; title: string }[] = changes.length ? await tx.topicVersion.findMany({
      where: { id: { in: changes.map(change => change.deliveredTopicVersionId ?? change.plannedTopicVersionId!) } },
      select: { id: true, title: true },
    }) : [];
    const titles = new Map(topicVersions.map(topic => [topic.id, topic.title]));
    return {
      id: row.id, learningModuleId: row.learningModuleId, learningModuleVersionId: sourceVersionForClone(row),
      title: version.title, revision: version.revision, sequence: row.sequence, notes: row.notes,
      topicVersions: version.topics.map(({ topicVersionId, topicVersion }) => ({
        topicVersionId, topicId: topicVersion.topicId,
      })),
      topicChanges: changes.map(change => ({
        ...change, title: titles.get(change.deliveredTopicVersionId ?? change.plannedTopicVersionId!) ?? "Topic",
      })),
    };
  }));
}

function alignTopicActions(activity: SourceActivity, module: ModuleSelection | undefined) {
  const actions = activity.plannedActivityVersion.topicActions;
  const droppedTopicActions: TermStartingPlanPreview["activities"][number]["droppedTopicActions"] = [];
  if (!module) return { topicActions: actions, droppedTopicActions };

  const versionsByTopic = new Map(module.topicVersions.map(topic => [topic.topicId, topic.topicVersionId]));
  const versionIds = new Set(module.topicVersions.map(topic => topic.topicVersionId));
  const carriedActions = new Map<string, { source: (typeof actions)[number]; topicVersionId: string }>();
  function recordDrop({ topicVersionId, topicVersion, action }: (typeof actions)[number]) {
    droppedTopicActions.push({ topicVersionId, title: topicVersion.title, action });
  }
  for (const source of actions) {
    const exact = versionIds.has(source.topicVersionId);
    const topicVersionId = exact ? source.topicVersionId : versionsByTopic.get(source.topicVersion.topicId);
    if (!topicVersionId) {
      recordDrop(source);
      continue;
    }
    const key = `${topicVersionId}:${source.action}`;
    const previous = carriedActions.get(key);
    if (previous && !exact) {
      recordDrop(source);
      continue;
    }
    if (previous) recordDrop(previous.source);
    carriedActions.set(key, { source, topicVersionId });
  }
  const topicActions = [...carriedActions.values()].map(({ source, topicVersionId }) => ({ ...source, topicVersionId }));
  return { topicActions, droppedTopicActions };
}

type PreviewDelivery = TermStartingPlanPreview["delivery"];
async function loadDelivery(tx: RedesignTx, activities: SourceActivity[], termId: string): Promise<PreviewDelivery> {
  const changes = activities.flatMap(({ plannedRevision, deliveredRevision }) =>
    plannedRevision && deliveredRevision && plannedRevision.id !== deliveredRevision.id
      ? [{ planned: toTermActivityRevisionDto(plannedRevision), delivered: toTermActivityRevisionDto(deliveredRevision) }]
      : [],
  );
  const topicIds = [...new Set(changes.flatMap(({ planned, delivered }) =>
    [...planned.topicActions, ...delivered.topicActions].map(action => action.topicVersionId)))];
  const [exceptions, slots, topicLabels, pattern] = await Promise.all([
    tx.termCalendarException.findMany({ where: { termId }, orderBy: { id: "asc" } }),
    tx.calendarSlot.findMany({ where: { termId }, select: { id: true, date: true }, orderBy: { date: "asc" } }),
    topicIds.length ? tx.topicVersion.findMany({
      where: { id: { in: topicIds } }, select: { id: true, title: true }, orderBy: { id: "asc" },
    }) : [],
    tx.termMeetingPattern.findFirst({ where: { termId }, orderBy: [{ startsOn: "asc" }, { id: "asc" }] }),
  ]);
  return {
    changes,
    deliveredOnly: activities.flatMap(row => row.deliveredRevision && !row.plannedRevision
      ? [{ id: row.id, title: row.deliveredRevision.title }] : []),
    archived: activities.filter(row => row.archivedAt).map(row => ({ id: row.id, title: row.adoptedLabel })),
    exceptions: (exceptions as Prisma.TermCalendarExceptionGetPayload<object>[]).map(toTermCalendarExceptionDto),
    slots: (slots as { id: string; date: Date }[]).map(slot => ({ ...slot, date: dateOnly(slot.date) })),
    topicLabels,
    timeZone: pattern?.timeZone ?? "UTC",
  };
}

function scheduleActivities(activities: SourceActivity[], modules: ModuleSelection[], calendar: TargetCalendar) {
  const moduleSequences = new Map(modules.map(row => [row.id, row.sequence]));
  const slots = calendar.candidates.map(slot => ({ id: dateOnly(slot.date), date: dateOnly(slot.date), slotType: slot.slotType }));
  const meetings = activities.filter(row => row.activityTypeVersion.activityType.behaviorFamily === "meeting");
  const placements = new Map<string, { date: string; startsAt: Date | null; endsAt: Date | null }>();
  if (calendar.patterns) {
    const plan = planMeetingPlacement({
      meetings: meetings.map(row => ({
        termActivityId: row.id, activityTypeVersionId: row.activityTypeVersionId,
        activityTypeId: row.activityTypeVersion.activityTypeId,
        termLearningModuleSequence: moduleSequences.get(row.termLearningModuleId ?? "") ?? null,
        ordinal: row.ordinal, createdAt: row.createdAt, plannedRevisionId: null,
        calendarSlotId: null, startsAt: null, status: null,
        defaultDurationMinutes: row.plannedActivityVersion.meetingDetail?.defaultDurationMinutes ?? null,
      })),
      slots, patterns: calendar.patterns,
      teachingDaySwaps: new Map(calendar.swaps?.map(swap => [swap.date, swap.effectiveWeekday])),
      cancelExceptions: [], defaultMeetingTime: null, term: calendar,
      // Creation also supports planning a past-dated offering.
      now: () => new Date(calendar.startDate.getTime() - 86_400_000),
    });
    for (const item of plan.placements) placements.set(item.termActivityId, item);
  } else {
    const classDays = slots.filter(slot => slot.slotType === "class_day");
    const nextByType = new Map<string, number>();
    const ordered = meetings.filter(row => moduleSequences.has(row.termLearningModuleId ?? "")).sort((a, b) =>
      moduleSequences.get(a.termLearningModuleId!)! - moduleSequences.get(b.termLearningModuleId!)! ||
      (a.ordinal ?? Infinity) - (b.ordinal ?? Infinity) ||
      a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
    );
    for (const row of ordered) {
      const typeId = row.activityTypeVersion.activityTypeId;
      const index = nextByType.get(typeId) ?? 0;
      if (classDays[index]) placements.set(row.id, { date: classDays[index].date, startsAt: null, endsAt: null });
      nextByType.set(typeId, index + 1);
    }
  }

  const dating = planMilestoneDating({
    slots,
    activities: activities.map(row => {
      const placed = placements.get(row.id);
      return {
        id: row.id, activityId: row.activityId, adoptedLabel: row.adoptedLabel, plannedRevisionId: null,
        milestones: [], templates: row.plannedActivityVersion.milestoneTemplates,
        meeting: row.activityTypeVersion.activityType.behaviorFamily === "meeting"
          ? { startsAt: placed?.startsAt ?? null, calendarSlotId: placed?.date ?? null } : null,
      };
    }),
  });
  const milestoneDates = new Map(dating.dates.map(item => [item.sourceTemplateId, item]));
  const milestoneLinks = new Map(dating.creates.map(item => [item.sourceTemplateId, item.milestone]));
  return { placements, milestoneDates, milestoneLinks };
}

export async function buildTermStartingPlan(tx: RedesignTx, input: {
  instructorId: string;
  courseId: string;
  institutionId?: string;
  academicCalendarId: string;
  code: string;
  name: string;
  startFrom?: TermStartingSource;
}, calendar: TargetCalendar) {
  if (!input.startFrom) return;
  const source = input.startFrom.kind === "earlier"
    ? await getOwnedTermForInstructor(tx, input.instructorId, input.startFrom.sourceTermId)
    : null;
  if (source) {
    assertSameCourse(input.courseId, source.courseId, "Term planning");
    if (source.archivedAt) throw new DomainInvariantError("Choose a source Term that has not been deleted");
    if (source.startDate >= calendar.startDate) throw new DomainInvariantError("Choose a source Term that starts before the new Term");
  }
  const [modules, sourceActivities] = await Promise.all([
    source ? loadEarlierModules(tx, source.id) : loadCurrentModules(tx, input.courseId),
    source ? tx.termActivity.findMany({
      where: { termId: source.id }, include: activityInclude, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }) as Promise<SourceActivity[]> : [],
  ]);
  const modulesById = new Map(modules.map(module => [module.id, module]));
  const activities = sourceActivities.filter(row => !row.archivedAt).map(row => ({
    ...row,
    ...alignTopicActions(row, modulesById.get(row.termLearningModuleId ?? "")),
  }));
  const { placements, milestoneDates, milestoneLinks } = scheduleActivities(activities, modules, calendar);
  const delivery = source ? await loadDelivery(tx, sourceActivities, source.id) : {
    changes: [], deliveredOnly: [], archived: [], exceptions: [], slots: [], topicLabels: [], timeZone: "UTC",
  };
  const prerequisites = await tx.topicPrerequisite.findMany({
    where: { courseId: input.courseId }, orderBy: [{ topicId: "asc" }, { prerequisiteTopicId: "asc" }],
  });
  // A Topic carries its current title in every view, however old the version an Activity references.
  const topicIds = [...new Set(activities.flatMap((row) => row.topicActions.map(({ topicVersion }) => topicVersion.topicId)))];
  const currentTitles = new Map<string, string>((topicIds.length ? await tx.topic.findMany({
    where: { id: { in: topicIds } }, select: { id: true, currentVersion: { select: { title: true } } }, orderBy: { id: "asc" },
  }) : []).flatMap((topic: { id: string; currentVersion: { title: string } | null }) =>
    topic.currentVersion ? [[topic.id, topic.currentVersion.title] as [string, string]] : []));
  const orderFindings = checkStartingPlanOrder({
    prerequisites: prerequisites.map(toTopicPrerequisiteDto),
    timeZone: calendar.patterns?.[0]?.timeZone ?? "UTC",
    activities: activities.map((row) => ({
      id: row.id, label: row.adoptedLabel,
      meeting: row.activityTypeVersion.activityType.behaviorFamily === "meeting",
      date: placements.get(row.id)?.date ?? null, startsAt: placements.get(row.id)?.startsAt ?? null,
      topicActions: row.topicActions.map(({ topicVersionId, topicVersion, action }) => ({
        topicVersionId, topicId: topicVersion.topicId, title: currentTitles.get(topicVersion.topicId) ?? topicVersion.title, action,
      })),
      // The apply creates a milestone only for a template with a link.
      milestones: row.plannedActivityVersion.milestoneTemplates.flatMap((template) => {
        const link = milestoneLinks.get(template.id);
        const date = milestoneDates.get(template.id);
        return link ? [{
          id: template.id, label: template.label, role: link.role, occursAt: date?.occursAt ?? null,
          timeZone: date?.timeZone ?? link.timeZone ?? null, linkedTermActivityId: link.linkedTermActivityId ?? null,
        }] : [];
      }),
    })),
  });
  const content: Omit<TermStartingPlanPreview, "previewToken"> = {
    sourceTerm: source && { id: source.id, name: source.name },
    modules: modules.map(({ id, title, revision, sequence, topicChanges }) => ({ id, title, revision, sequence, topicChanges })),
    activities: activities.map(row => ({
      id: row.id, label: row.adoptedLabel, revision: row.plannedActivityVersion.revision,
      meeting: row.activityTypeVersion.activityType.behaviorFamily === "meeting",
      date: placements.get(row.id)?.date ?? null,
      droppedTopicActions: row.droppedTopicActions,
      milestones: row.plannedActivityVersion.milestoneTemplates.map(template => {
        const date = milestoneDates.get(template.id);
        return { id: template.id, label: template.label,
          date: date ? localDate(date.occursAt, date.timeZone) : null, linked: milestoneLinks.has(template.id) };
      }),
    })),
    orderFindings,
    delivery,
  };
  const previewToken = createHash("sha256").update(JSON.stringify({
    input: [input.courseId, input.institutionId, input.academicCalendarId, input.code, input.name, input.startFrom],
    calendar, content, modules, placements: [...placements], milestoneDates: [...milestoneDates],
    activityVersions: activities.map(row => [
      row.id, row.plannedActivityVersionId, row.termLearningModuleId, row.ordinal, row.topicActions,
    ]),
  })).digest("hex");
  const preview: TermStartingPlanPreview = { ...content, previewToken };
  return { preview, modules, activities, placements, milestoneDates, milestoneLinks };
}

type StartingPlan = NonNullable<Awaited<ReturnType<typeof buildTermStartingPlan>>>;
export function assertReviewedStartingPlan(plan: StartingPlan | undefined, token: string | undefined) {
  if (plan && plan.preview.previewToken !== token) {
    throw new ConcurrencyConflictError("The starting plan changed. Preview the Term again before creating it.");
  }
}

export async function applyTermStartingPlan(
  tx: RedesignTx, term: { id: string; courseId: string }, instructorId: string,
  plan: StartingPlan | undefined, slots: ReadonlyMap<string, string>,
) {
  if (!plan) return;
  const moduleIds = new Map(plan.modules.map(row => [row.id, randomUUID()]));
  await createInBatches(tx.termLearningModule, plan.modules.map(row => ({
    id: moduleIds.get(row.id)!, termId: term.id, courseId: term.courseId,
    learningModuleId: row.learningModuleId, learningModuleVersionId: row.learningModuleVersionId,
    sequence: row.sequence, notes: row.notes,
  })));
  const activityIds = new Map(plan.activities.map(row => [row.id, randomUUID()]));
  const createdAt = Date.now();
  await createInBatches(tx.termActivity, plan.activities.map((row, index) => ({
    id: activityIds.get(row.id)!, termId: term.id, courseId: term.courseId,
    activityId: row.activityId, plannedActivityVersionId: row.plannedActivityVersionId,
    activityTypeVersionId: row.activityTypeVersionId, adoptedLabel: row.adoptedLabel,
    termLearningModuleId: moduleIds.get(row.termLearningModuleId ?? "") ?? null, ordinal: row.ordinal,
    createdAt: new Date(createdAt + index),
  })));
  const revisions = await createRevisionSnapshots(tx, plan.activities.map(row => {
    const version = row.plannedActivityVersion;
    const detail = snapshotDetailFromVersion(version);
    const placed = plan.placements.get(row.id);
    const milestones = version.milestoneTemplates.flatMap(template => {
      const link = plan.milestoneLinks.get(template.id);
      if (!link) return [];
      const date = plan.milestoneDates.get(template.id);
      return [{
        ...link, linkedTermActivityId: activityIds.get(link.linkedTermActivityId!)!,
        occursAt: date?.occursAt ?? null, timeZone: date?.timeZone ?? link.timeZone,
      }];
    });
    return {
      termActivityId: activityIds.get(row.id)!, revision: 1, baseActivityVersionId: version.id,
      title: version.title, summary: version.summary, createdByInstructorId: instructorId,
      detail: detail.behaviorFamily === "meeting" && placed ? {
        ...detail, calendarSlotId: slots.get(placed.date)!, startsAt: placed.startsAt, endsAt: placed.endsAt,
      } : detail,
      topicActions: row.topicActions, milestones,
    };
  }));
  await advancePlannedRevisions(tx, revisions.map(row => ({
    termActivityId: row.termActivityId, expectedPlannedRevisionId: null, plannedRevisionId: row.id,
  })), { conflictMessage: "The new Term plan changed during creation" });
  if (plan.activities.length) await attachTermMeetingSeries(tx, term.id);
}
