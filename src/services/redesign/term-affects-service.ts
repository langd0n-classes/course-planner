import type { TermActivityRevisionDto, TermAffectsDto, TermActivityDto, Id } from "@/lib/redesign-contract";
import {
  toCalendarSlotDto, toTermActivityDto, toTermActivityRevisionDto, toTermCalendarExceptionDto, toTermMeetingPatternDto,
  toTopicPrerequisiteDto,
} from "@/lib/redesign-serializers";
import { buildTermCalendarModel, type TermCalendarInput } from "@/lib/term-calendar";
import { computeTermAffects, type TermAffectsContext, type TermAffectsState } from "@/lib/term-affects";
import { localDate } from "@/lib/term-revision-rules";
import { toIsoDate } from "./calendar-day-map";
import { revisionInclude } from "./term-activity-service";
import { TERM_EXCEPTION_ORDER } from "./term-exception-order";
import { loadTermTeachingDaySwaps } from "./term-swaps";
import type { RedesignTx } from "./types";

type RevisionPairs = TermCalendarInput["revisionsByTermActivityId"];
type TermRow = { id: string; courseId: string; startDate: Date; endDate: Date; institutionId?: string | null;
  academicCalendarId: string; academicCalendarVersionId: string | null };

/** The first saved meeting-pattern zone, then the Institution zone, then UTC. */
export async function termZone(tx: RedesignTx, term: Pick<TermRow, "institutionId">, firstPatternZone: string | undefined) {
  if (firstPatternZone) return firstPatternZone;
  const institution = term.institutionId
    ? await tx.institution.findUnique({ where: { id: term.institutionId }, select: { timeZone: true } })
    : null;
  return institution?.timeZone ?? "UTC";
}

/** Topic, prerequisite and Learning Module facts that both states of a Term share. */
export async function loadTermAffectsContext(
  tx: RedesignTx, term: Pick<TermRow, "id" | "courseId">,
  termActivities: TermActivityDto[], revisions: RevisionPairs, timeZone: string,
  extraTopicVersionIds: Iterable<Id> = [],
): Promise<TermAffectsContext> {
  const referenced = new Set<Id>(extraTopicVersionIds);
  for (const pair of Object.values(revisions)) {
    for (const revision of [pair.planned, pair.delivered]) {
      for (const { topicVersionId } of revision?.topicActions ?? []) referenced.add(topicVersionId);
    }
  }
  const [versions, prerequisites, modules]: [
    { id: string; topicId: string; revision: number; title: string; topic: { currentVersion: { title: string } | null } }[],
    Parameters<typeof toTopicPrerequisiteDto>[0][],
    { id: string; learningModuleVersion: { title: string } }[],
  ] = await Promise.all([
    referenced.size
      ? tx.topicVersion.findMany({
        where: { id: { in: [...referenced] } },
        include: { topic: { select: { currentVersion: { select: { title: true } } } } },
        orderBy: { id: "asc" },
      })
      : [],
    tx.topicPrerequisite.findMany({ where: { courseId: term.courseId }, orderBy: [{ topicId: "asc" }, { prerequisiteTopicId: "asc" }] }),
    tx.termLearningModule.findMany({
      where: { termId: term.id }, orderBy: { id: "asc" },
      select: { id: true, learningModuleVersion: { select: { title: true } } },
    }),
  ]);
  return {
    termActivities,
    // A Topic carries its current title in every view, however old the referenced version.
    topicVersions: versions.map((version) => ({
      id: version.id, topicId: version.topicId, revision: version.revision,
      title: version.topic.currentVersion?.title ?? version.title,
      category: null, description: null, changeSummary: null, publishedAt: null,
    })),
    prerequisites: prerequisites.map(toTopicPrerequisiteDto),
    moduleTitles: Object.fromEntries(modules.map((module) => [module.id, module.learningModuleVersion.title])),
    timeZone,
  };
}

/** The calendar model's input for a Term as saved now, in the form the Term views build it. */
export async function loadTermCalendarState(tx: RedesignTx, term: TermRow, now: Date) {
  const [exceptions, slots, patterns, activities, swaps] = await Promise.all([
    tx.termCalendarException.findMany({
      where: { termId: term.id }, include: { activityTypeVersion: { select: { activityTypeId: true } } },
      orderBy: TERM_EXCEPTION_ORDER,
    }),
    tx.calendarSlot.findMany({
      where: { termId: term.id }, orderBy: [{ date: "asc" }, { id: "asc" }],
      include: { academicCalendarEvent: { select: { id: true, eventType: true, label: true, effectiveWeekday: true } } },
    }),
    tx.termMeetingPattern.findMany({
      where: { termId: term.id }, orderBy: [{ startsOn: "asc" }, { id: "asc" }],
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
    }),
    tx.termActivity.findMany({
      where: { termId: term.id, archivedAt: null }, orderBy: { id: "asc" },
      include: {
        activityTypeVersion: { select: { activityTypeId: true } },
        plannedRevision: { include: revisionInclude }, deliveredRevision: { include: revisionInclude },
      },
    }),
    loadTermTeachingDaySwaps(tx, term),
  ]);
  const timeZone = await termZone(tx, term, patterns[0]?.timeZone);
  const input: TermCalendarInput = {
    today: localDate(now, timeZone)!, timeZone, termStart: toIsoDate(term.startDate), termEnd: toIsoDate(term.endDate),
    calendarSlots: slots.map(toCalendarSlotDto),
    exceptions: exceptions.map(toTermCalendarExceptionDto),
    termActivities: activities.map(toTermActivityDto),
    teachingDaySwaps: [...swaps.values()].map((swap) => ({
      sourceEventId: swap.eventId, actualDate: swap.date, actualWeekday: swap.actualWeekday,
      effectiveWeekday: swap.effectiveWeekday, label: swap.label,
    })),
    meetingPatterns: patterns.map(toTermMeetingPatternDto),
    revisionsByTermActivityId: Object.fromEntries(activities.map((row: { id: string; plannedRevision: unknown; deliveredRevision: unknown }) => [row.id, {
      planned: row.plannedRevision ? toTermActivityRevisionDto(row.plannedRevision as Parameters<typeof toTermActivityRevisionDto>[0]) : null,
      delivered: row.deliveredRevision ? toTermActivityRevisionDto(row.deliveredRevision as Parameters<typeof toTermActivityRevisionDto>[0]) : null,
    }])),
  };
  return { input, timeZone };
}

export function stateOf(input: TermCalendarInput): TermAffectsState {
  return {
    calendar: buildTermCalendarModel(input),
    revisionsByTermActivityId: input.revisionsByTermActivityId,
    calendarSlots: input.calendarSlots,
    termActivities: input.termActivities,
  };
}

/** Affects of a calendar change, from the two inputs the exception preview already built. */
export async function calendarChangeAffects(
  tx: RedesignTx, term: TermRow, before: TermAffectsState, after: TermAffectsState, input: TermCalendarInput,
): Promise<TermAffectsDto> {
  const context = await loadTermAffectsContext(tx, term, input.termActivities, input.revisionsByTermActivityId, input.timeZone);
  return computeTermAffects({ context, before, after });
}

/** Affects of recording one revision, with the proposed revision as the Activity's current one. */
export async function revisionAffects(
  tx: RedesignTx, term: TermRow, termActivityId: Id, proposed: TermActivityRevisionDto,
  advancePointer: "planned" | "delivered", now: Date,
  /** Planned revisions that other Activities receive in the same apply, such as carried Topic actions. */
  alsoPlanned: readonly { termActivityId: Id; proposed: TermActivityRevisionDto }[] = [],
): Promise<TermAffectsDto> {
  const { input, timeZone } = await loadTermCalendarState(tx, term, now);
  const pair = input.revisionsByTermActivityId[termActivityId] ?? { planned: null, delivered: null };
  // Apply writes the Activity's lifecycle with the delivered pointer, or with the planned
  // pointer while nothing is delivered. The preview projects the same write.
  const writesLifecycle = advancePointer === "delivered" || !pair.delivered;
  const proposedLifecycle = proposed.detail.behaviorFamily === "meeting"
    ? proposed.detail.status : proposed.detail.lifecycleState;
  const next: TermCalendarInput = {
    ...input,
    termActivities: writesLifecycle
      ? input.termActivities.map((activity) => activity.id === termActivityId
        ? { ...activity, lifecycleState: proposedLifecycle ?? null } : activity)
      : input.termActivities,
    revisionsByTermActivityId: {
      ...input.revisionsByTermActivityId,
      ...Object.fromEntries(alsoPlanned.map((entry) => [entry.termActivityId, {
        ...(input.revisionsByTermActivityId[entry.termActivityId] ?? { planned: null, delivered: null }), planned: entry.proposed,
      }])),
      [termActivityId]: { ...pair, [advancePointer]: proposed },
    },
  };
  // A Topic version that only the replaced revision carries still names a Topic in the current state.
  const context = await loadTermAffectsContext(
    tx, term, input.termActivities, input.revisionsByTermActivityId, timeZone,
    [proposed, ...alsoPlanned.map((entry) => entry.proposed)].flatMap((revision) =>
      (revision.topicActions ?? []).map(({ topicVersionId }) => topicVersionId)),
  );
  return computeTermAffects({ context, before: stateOf(input), after: stateOf(next) });
}

/** Affects of confirming meetings as planned: each gets a delivered revision equal to its planned one. */
export async function confirmAsPlannedAffects(
  tx: RedesignTx, term: TermRow, input: TermCalendarInput, timeZone: string, activityIds: readonly Id[],
): Promise<TermAffectsDto> {
  const confirmed = new Set(activityIds);
  const next: TermCalendarInput = {
    ...input,
    termActivities: input.termActivities.map((activity) => {
      const planned = input.revisionsByTermActivityId[activity.id]?.planned;
      return confirmed.has(activity.id) && planned?.detail.behaviorFamily === "meeting"
        ? { ...activity, lifecycleState: planned.detail.status ?? null } : activity;
    }),
    revisionsByTermActivityId: {
      ...input.revisionsByTermActivityId,
      ...Object.fromEntries(activityIds.map((id) => {
        const pair = input.revisionsByTermActivityId[id];
        return [id, { ...pair, delivered: pair.planned }];
      })),
    },
  };
  const context = await loadTermAffectsContext(tx, term, input.termActivities, input.revisionsByTermActivityId, timeZone);
  return computeTermAffects({ context, before: stateOf(input), after: stateOf(next) });
}

/**
 * Affects of a change that rewrites planned data in bulk (placement, milestone dating, the calendar
 * editor). `change` returns the Term's calendar input as it will stand once the change is applied.
 */
export async function changedStateAffects(
  tx: RedesignTx, term: TermRow, now: Date,
  change: (input: TermCalendarInput) => TermCalendarInput | Promise<TermCalendarInput>,
): Promise<TermAffectsDto> {
  const { input, timeZone } = await loadTermCalendarState(tx, term, now);
  const next = await change(input);
  const context = await loadTermAffectsContext(tx, term, input.termActivities, input.revisionsByTermActivityId, timeZone);
  return computeTermAffects({ context, before: stateOf(input), after: stateOf(next) });
}

/** The same input with these planned revisions in place of the Activities' current ones. */
export function withPlannedRevisions(
  input: TermCalendarInput, changes: ReadonlyMap<Id, (current: TermActivityRevisionDto) => TermActivityRevisionDto>,
): TermCalendarInput {
  return {
    ...input,
    revisionsByTermActivityId: Object.fromEntries(Object.entries(input.revisionsByTermActivityId).map(([id, pair]) => {
      const edit = changes.get(id);
      return [id, edit && pair.planned ? { ...pair, planned: edit(pair.planned) } : pair];
    })),
  };
}
