import { effectiveRevision, localDate } from "./term-revision-rules";
import { isTermMeetingCancelled } from "./term-calendar-exceptions";
import type { TermCalendarModel } from "./term-calendar";
import type {
  ActivityDto,
  ActivityVersionDto,
  ActivityVersionTopicActionWithSiblingsDto,
  CalendarSlotDto,
  Id,
  LearningModuleDto,
  LearningModuleVersionDto,
  SessionDto,
  TermCalendarExceptionDto,
  TermActivityDto,
  TermActivityRevisionDto,
  TopicDto,
  TopicVersionDto,
} from "./redesign-contract";

export type ActivityBoardColumn = {
  key: Id | "unassigned" | "cross-cutting";
  label: string;
  activityVersionIds: Id[];
};

export type TopicFlowOccurrence = {
  activityVersionId: Id;
  activityId: Id;
  activityTitle: string;
  activityStableCode: string;
  columnKey: Id | "unassigned" | "cross-cutting";
  /** The Learning Module title, or the board column label for an unplaced Activity. */
  columnLabel: string;
  /** 1-based position of the Learning Module in sequence order; null outside a module. */
  moduleSequence: number | null;
  /** 1-based position of the Activity within its Learning Module; null outside a module. */
  activitySequence: number | null;
  action: "introduced" | "practiced" | "assessed";
};

const FLOW_ACTION_ORDER = { introduced: 0, practiced: 1, assessed: 2 } as const;

/** The one placement action used by both pointer drop and keyboard move. */
export function moveActivityBoardCard(args: {
  columns: ActivityBoardColumn[];
  activityVersionId: Id;
  destinationKey: ActivityBoardColumn["key"];
}): ActivityBoardColumn[] {
  return args.columns.map((column) => {
    const withoutCard = column.activityVersionIds.filter((id) => id !== args.activityVersionId);
    return column.key === args.destinationKey
      ? { ...column, activityVersionIds: [...withoutCard, args.activityVersionId] }
      : { ...column, activityVersionIds: withoutCard };
  });
}

export type TermDailyDriver = {
  nextMeeting: {
    activity: TermActivityDto;
    revision: TermActivityRevisionDto;
    meetingOrdinal: number;
  } | null;
  nextMilestone: {
    activity: TermActivityDto;
    revision: TermActivityRevisionDto;
    label: string;
    occursAt: string;
    milestoneIndex: number;
  } | null;
  currentLearningModuleId: Id | null;
  activeTopicVersionIds: Id[];
  changedActivityIds: Id[];
  totalMeetings: number;
};

/** Builds the small, time-oriented active-Term view from immutable revisions. */
export function buildTermDailyDriver(args: {
  termActivities: TermActivityDto[];
  revisionsByTermActivityId: Record<
    Id,
    {
      planned: TermActivityRevisionDto | null;
      delivered: TermActivityRevisionDto | null;
    }
  >;
  today: string;
  timeZone?: string | null;
  calendar?: Pick<TermCalendarModel, "meetingsByActivityId">;
}): TermDailyDriver {
  const timeZone = args.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const milestoneDate = (value: string, zone: string | null) => {
    try { return localDate(value, zone ?? timeZone); }
    catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return localDate(value, timeZone);
    }
  };
  const effective = args.termActivities.flatMap((activity) => {
    const revisions = args.revisionsByTermActivityId[activity.id];
    const revision = effectiveRevision(revisions);
    return revision && !activity.archivedAt
      ? [{ activity, revision, planned: revisions?.planned ?? null }]
      : [];
  });
  const projected = args.calendar?.meetingsByActivityId;
  const meetings = effective
    .flatMap(({ activity, revision }) => {
      if (revision.detail.behaviorFamily !== "meeting" || isTermMeetingCancelled(activity, revision)) return [];
      const meeting = projected?.get(activity.id);
      if (meeting?.state === "cancelled") return [];
      const startsAt = meeting ? meeting.startsAt : revision.detail.startsAt;
      const date = meeting?.date ?? localDate(startsAt, timeZone);
      return [{ activity, revision, date, startsAt }];
    })
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") ||
      (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));
  const today = localDate(args.today, timeZone)!;
  const nextIndex = meetings.findIndex(({ startsAt, date }) => startsAt && date && date >= today);
  const milestones = effective
    .flatMap(({ activity, revision }) =>
      revision.milestones
        .map((milestone, milestoneIndex) => ({ milestone, milestoneIndex }))
        .filter(
          ({ milestone }) =>
            milestone.occursAt && milestoneDate(milestone.occursAt, milestone.timeZone)! >= today,
        )
        .map(({ milestone, milestoneIndex }) => ({
          activity,
          revision,
          label: milestone.label,
          occursAt: milestone.occursAt!,
          milestoneIndex,
        })),
    )
    .sort((left, right) => left.occursAt.localeCompare(right.occursAt));
  const current = nextIndex < 0 ? null : {
    activity: meetings[nextIndex].activity,
    revision: meetings[nextIndex].revision,
    meetingOrdinal: nextIndex + 1,
  };
  const activeTopicVersionIds =
    current?.revision.topicActions.map((action) => action.topicVersionId) ?? [];
  return {
    nextMeeting: current,
    nextMilestone: milestones[0] ?? null,
    currentLearningModuleId: current?.activity.termLearningModuleId ?? null,
    activeTopicVersionIds,
    changedActivityIds: effective
      .filter(({ revision, planned }) => planned && planned.id !== revision.id)
      .map(({ activity }) => activity.id),
    totalMeetings: meetings.length,
  };
}

export type ActivityMovePlanStep = {
  learningModuleId: Id;
  expectedCurrentVersionId: Id;
  activities: Array<{ activityVersionId: Id; sequence: number; notes: string | null }>;
};

/**
 * Orders the per-LM revisions for a board move so a mid-move failure can only
 * duplicate the card across columns (visible and self-healing on retry), never
 * lose it: the destination append is always the first step, source removals
 * follow. Cross-LM moves are not atomic server-side, so ordering is the safety.
 */
export function planActivityMove(args: {
  learningModules: LearningModuleDto[];
  currentVersionsByLearningModuleId: Map<Id, LearningModuleVersionDto | null>;
  activityVersionId: Id;
  destinationLearningModuleId: Id | null;
  /** Resolves a Module membership that pins an older version of the same Activity. */
  activityIdsByVersionId?: Record<Id, Id>;
}): ActivityMovePlanStep[] {
  const steps: ActivityMovePlanStep[] = [];
  const activityIdOf = (versionId: Id) => args.activityIdsByVersionId?.[versionId] ?? versionId;
  const movedActivityId = activityIdOf(args.activityVersionId);
  const isMoved = (versionId: Id) => versionId === args.activityVersionId || activityIdOf(versionId) === movedActivityId;
  for (const learningModule of args.learningModules) {
    const current = args.currentVersionsByLearningModuleId.get(learningModule.id);
    if (!current) continue;
    const memberships = [...(current.activities ?? [])].sort((left, right) => left.sequence - right.sequence);
    const hasCard = memberships.some((membership) => isMoved(membership.activityVersionId));
    const isDestination = learningModule.id === args.destinationLearningModuleId;
    if (isDestination && !hasCard) {
      steps.unshift({
        learningModuleId: learningModule.id,
        expectedCurrentVersionId: current.id,
        activities: [
          ...memberships.map((membership, index) => ({
            activityVersionId: membership.activityVersionId,
            sequence: index + 1,
            notes: membership.notes ?? null,
          })),
          { activityVersionId: args.activityVersionId, sequence: memberships.length + 1, notes: null },
        ],
      });
    } else if (!isDestination && hasCard) {
      steps.push({
        learningModuleId: learningModule.id,
        expectedCurrentVersionId: current.id,
        activities: memberships
          .filter((membership) => !isMoved(membership.activityVersionId))
          .map((membership, index) => ({
            activityVersionId: membership.activityVersionId,
            sequence: index + 1,
            notes: membership.notes ?? null,
          })),
      });
    }
  }
  return steps;
}

export function buildActivityBoardColumns(args: {
  learningModules: LearningModuleDto[];
  currentVersionsByLearningModuleId: Map<Id, LearningModuleVersionDto | null>;
  activities: ActivityDto[];
  currentVersionsByActivityId: Map<Id, ActivityVersionDto | null>;
  /**
   * Maps every Activity version to its Activity. A Learning Module version pins
   * the Activity version it was saved with, so a newer Activity version is placed
   * by Activity ID. The pinned membership itself is not changed.
   */
  activityIdsByVersionId?: Record<Id, Id>;
}): ActivityBoardColumn[] {
  const resolveVersionId = (versionId: Id) => {
    const activityId = args.activityIdsByVersionId?.[versionId];
    return (activityId ? args.currentVersionsByActivityId.get(activityId)?.id : undefined) ?? versionId;
  };
  const columns: ActivityBoardColumn[] = [
    { key: "unassigned", label: "Unassigned", activityVersionIds: [] },
    ...[...args.learningModules]
      .sort((left, right) => (args.currentVersionsByLearningModuleId.get(left.id)?.defaultSequence ?? Number.MAX_SAFE_INTEGER) - (args.currentVersionsByLearningModuleId.get(right.id)?.defaultSequence ?? Number.MAX_SAFE_INTEGER))
      .map((learningModule) => ({
        key: learningModule.id,
        label: args.currentVersionsByLearningModuleId.get(learningModule.id)?.title ?? learningModule.stableCode,
        activityVersionIds: [...(args.currentVersionsByLearningModuleId.get(learningModule.id)?.activities ?? [])]
          .sort((left, right) => left.sequence - right.sequence)
          .map((membership) => resolveVersionId(membership.activityVersionId))
          .filter((versionId, index, all) => all.indexOf(versionId) === index),
      })),
    { key: "cross-cutting", label: "Cross-cutting", activityVersionIds: [] },
  ];
  const placed = new Set(columns.flatMap((column) => column.activityVersionIds));
  for (const activity of args.activities) {
    const version = args.currentVersionsByActivityId.get(activity.id);
    if (version && !placed.has(version.id)) columns[0]!.activityVersionIds.push(version.id);
  }
  return columns;
}

/** Unassigned Activities with a Learning Module scope are cross-cutting, not unassigned. */
export function moveScopedToCrossCutting(columns: ActivityBoardColumn[], scopedVersionIds: Set<Id>): ActivityBoardColumn[] {
  const unassigned = columns.find((column) => column.key === "unassigned");
  const scoped = unassigned?.activityVersionIds.filter((id) => scopedVersionIds.has(id)) ?? [];
  return columns.map((column) => column.key === "unassigned"
    ? { ...column, activityVersionIds: column.activityVersionIds.filter((id) => !scopedVersionIds.has(id)) }
    : column.key === "cross-cutting" ? { ...column, activityVersionIds: [...column.activityVersionIds, ...scoped] } : column);
}

export function buildTopicFlow(args: {
  columns: ActivityBoardColumn[];
  activities: ActivityDto[];
  versionsByActivityId: Map<Id, ActivityVersionDto | null>;
  actionsByActivityVersionId: Map<Id, ActivityVersionTopicActionWithSiblingsDto[]>;
}): Map<Id, TopicFlowOccurrence[]> {
  type Placement = { column: ActivityBoardColumn; moduleSequence: number | null; activitySequence: number | null };
  // An Activity can sit in several Modules: every membership is kept.
  const placementsByVersion = new Map<Id, Placement[]>();
  let moduleSequence = 0;
  for (const column of args.columns) {
    const inModule = column.key !== "unassigned" && column.key !== "cross-cutting";
    if (inModule) moduleSequence += 1;
    column.activityVersionIds.forEach((id, index) => placementsByVersion.set(id, [
      ...(placementsByVersion.get(id) ?? []),
      { column, moduleSequence: inModule ? moduleSequence : null, activitySequence: inModule ? index + 1 : null },
    ]));
  }
  const unplaced = args.columns.find((column) => column.key === "unassigned");
  const activityById = new Map(args.activities.map((activity) => [activity.id, activity]));
  const flow = new Map<Id, TopicFlowOccurrence[]>();
  for (const [activityId, version] of args.versionsByActivityId) {
    if (!version) continue;
    const activity = activityById.get(activityId);
    const placements = placementsByVersion.get(version.id) ?? [undefined];
    for (const action of args.actionsByActivityVersionId.get(version.id) ?? []) for (const placement of placements) {
      const occurrence: TopicFlowOccurrence = {
        activityVersionId: version.id,
        activityId,
        activityTitle: version.title,
        activityStableCode: activity?.stableCode ?? activityId,
        columnKey: placement?.column.key ?? "unassigned",
        columnLabel: placement?.column.label ?? unplaced?.label ?? "Unassigned",
        moduleSequence: placement?.moduleSequence ?? null,
        activitySequence: placement?.activitySequence ?? null,
        action: action.action,
      };
      flow.set(action.topicVersionId, [...(flow.get(action.topicVersionId) ?? []), occurrence]);
    }
  }
  for (const [topicVersionId, occurrences] of flow) flow.set(topicVersionId, [...occurrences].sort(compareTopicFlowOccurrences));
  return flow;
}

const flowRank = (item: TopicFlowOccurrence) => item.moduleSequence !== null ? 0 : item.columnKey === "cross-cutting" ? 1 : 2;

/** Module sequence, then Activity sequence; Cross-cutting, then Unassigned, follow the Modules. */
export function compareTopicFlowOccurrences(left: TopicFlowOccurrence, right: TopicFlowOccurrence): number {
  return flowRank(left) - flowRank(right)
    || (left.moduleSequence ?? 0) - (right.moduleSequence ?? 0)
    || (left.activitySequence ?? 0) - (right.activitySequence ?? 0)
    || FLOW_ACTION_ORDER[left.action] - FLOW_ACTION_ORDER[right.action];
}

/**
 * Groups flow occurrences by stable Topic ID, so Topic versions merge into one
 * list, then sorts each list once with the shared comparator.
 */
export function groupTopicFlowByTopic(
  flow: Map<Id, TopicFlowOccurrence[]>,
  resolveTopicId: (topicVersionId: Id) => Id | undefined,
): Map<Id, TopicFlowOccurrence[]> {
  const grouped = new Map<Id, TopicFlowOccurrence[]>();
  for (const [topicVersionId, occurrences] of flow) {
    const topicId = resolveTopicId(topicVersionId);
    if (topicId) grouped.set(topicId, [...(grouped.get(topicId) ?? []), ...occurrences]);
  }
  for (const [topicId, occurrences] of grouped) grouped.set(topicId, occurrences.sort(compareTopicFlowOccurrences));
  return grouped;
}

export type TopicBrowserEntry = {
  topic: TopicDto;
  currentVersion: TopicVersionDto | null;
  prerequisiteTopicIds: Id[];
};

export type ComparedTopicChange = {
  kind: "added" | "removed" | "reordered";
  title: string;
  baseSequence: number | null;
  compareSequence: number | null;
};

export type LearningModuleVersionComparison = {
  summary: string[];
  topicChanges: ComparedTopicChange[];
};

export type TermPlanningGaps = {
  unscheduledSessions: SessionDto[];
  unplannedClassDays: CalendarSlotDto[];
  unplannedSpecialScheduleSlots: CalendarSlotDto[];
  canceledSessions: SessionDto[];
};

export type CalendarTimelineRow = {
  slot: CalendarSlotDto;
  session: SessionDto | null;
  isClassDay: boolean;
  isGap: boolean;
  isToday: boolean;
  provenance: "calendar_inherited" | "term_specific";
};

export type TermCalendarTimeline = {
  allRows: CalendarTimelineRow[];
  windowRows: CalendarTimelineRow[];
  hiddenBeforeCount: number;
  hiddenAfterCount: number;
  progressPercent: number;
  completedClassDays: number;
  totalClassDays: number;
  todaySignal:
    | "no_class_days"
    | "before_term"
    | "today_class_day"
    | "between_class_days"
    | "after_term";
};

export function suggestTopicStableCode(title: string): string {
  const slug = title
    .toLocaleLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug ? `topic-${slug}` : "";
}

export function compareLearningModuleVersions(args: {
  base: LearningModuleVersionDto;
  compare: LearningModuleVersionDto;
  topicVersionsById: Map<Id, TopicVersionDto>;
}): LearningModuleVersionComparison {
  const summary: string[] = [];
  if ((args.base.title ?? "") !== (args.compare.title ?? "")) {
    summary.push(`Title changed from "${args.base.title}" to "${args.compare.title}".`);
  }
  if ((args.base.description ?? "") !== (args.compare.description ?? "")) {
    summary.push("Description changed.");
  }
  if ((args.base.notes ?? "") !== (args.compare.notes ?? "")) {
    summary.push("Planning notes changed.");
  }
  if (args.base.learningObjectives.join("\n") !== args.compare.learningObjectives.join("\n")) {
    summary.push("Learning objectives changed.");
  }

  const baseByTopic = new Map(args.base.topics.map((topic) => [topic.topicVersionId, topic.sequence]));
  const compareByTopic = new Map(args.compare.topics.map((topic) => [topic.topicVersionId, topic.sequence]));
  const allTopicVersionIds = new Set([...baseByTopic.keys(), ...compareByTopic.keys()]);
  const topicChanges: ComparedTopicChange[] = [];

  for (const topicVersionId of allTopicVersionIds) {
    const title = args.topicVersionsById.get(topicVersionId)?.title ?? topicVersionId;
    const baseSequence = baseByTopic.get(topicVersionId) ?? null;
    const compareSequence = compareByTopic.get(topicVersionId) ?? null;
    if (baseSequence === null && compareSequence !== null) {
      topicChanges.push({ kind: "added", title, baseSequence, compareSequence });
    } else if (baseSequence !== null && compareSequence === null) {
      topicChanges.push({ kind: "removed", title, baseSequence, compareSequence });
    } else if (baseSequence !== compareSequence) {
      topicChanges.push({ kind: "reordered", title, baseSequence, compareSequence });
    }
  }

  topicChanges.sort((left, right) => left.title.localeCompare(right.title));

  return { summary, topicChanges };
}

export function deriveTermPlanningGaps(args: {
  calendarSlots: CalendarSlotDto[];
  sessions: SessionDto[];
  exceptions?: TermCalendarExceptionDto[];
}): TermPlanningGaps {
  const activeSessionDates = new Set(
    args.sessions
      .filter((session) => session.status !== "canceled" && session.date)
      .map((session) => session.date as string),
  );

  const resolvedSlotIds = new Set(
    (args.exceptions ?? [])
      .filter((exception) => exception.action === "modify" || exception.action === "replace")
      .map((exception) => exception.calendarSlotId)
      .filter((slotId): slotId is string => slotId !== null),
  );
  const resolvedDates = new Set(
    (args.exceptions ?? [])
      .filter((exception) => exception.action === "modify" || exception.action === "replace")
      .map((exception) => exception.targetDate)
      .filter((date): date is string => date !== null),
  );

  return {
    unscheduledSessions: args.sessions.filter((session) => session.date === null && session.status !== "canceled"),
    unplannedClassDays: args.calendarSlots.filter(
      (slot) => slot.slotType === "class_day" && !activeSessionDates.has(slot.date),
    ),
    // Finals and other special slots are deliberately not regular meeting-pattern
    // gaps. They need an explicit alternate/manual decision, so keep them in a
    // separate signal rather than folding them into ordinary class-day coverage.
    unplannedSpecialScheduleSlots: args.calendarSlots.filter(
      (slot) =>
        slot.slotType === "finals" &&
        !activeSessionDates.has(slot.date) &&
        !resolvedSlotIds.has(slot.id) &&
        !resolvedDates.has(slot.date),
    ),
    canceledSessions: args.sessions.filter((session) => session.status === "canceled"),
  };
}

const DEFAULT_WINDOW_RADIUS = 7;

function clamp(value: number, lower: number, upper: number) {
  return Math.min(upper, Math.max(lower, value));
}

export function buildTermCalendarTimeline(args: {
  calendarSlots: CalendarSlotDto[];
  sessions: SessionDto[];
  today: string;
  windowRadius?: number;
  exceptions?: TermCalendarExceptionDto[];
}): TermCalendarTimeline {
  const orderedSlots = [...args.calendarSlots].sort((left, right) => left.date.localeCompare(right.date));
  const sessionsBySlotId = new Map<string, SessionDto>();
  const sessionsByDate = new Map<string, SessionDto>();
  // Mirrors deriveTermPlanningGaps: a targeted modify/replace exception is a
  // Term-specific decision about that slot/date, whatever the slot inherited.
  const overridingExceptions = (args.exceptions ?? []).filter(
    (exception) => exception.action === "modify" || exception.action === "replace",
  );
  const exceptionSlotIds = new Set(
    overridingExceptions.map((exception) => exception.calendarSlotId).filter((slotId): slotId is string => slotId !== null),
  );
  const exceptionDates = new Set(
    overridingExceptions.map((exception) => exception.targetDate).filter((date): date is string => date !== null),
  );

  for (const session of args.sessions) {
    if (session.calendarSlotId && !sessionsBySlotId.has(session.calendarSlotId)) {
      sessionsBySlotId.set(session.calendarSlotId, session);
    }
    if (session.date && !sessionsByDate.has(session.date)) {
      sessionsByDate.set(session.date, session);
    }
  }

  const allRows = orderedSlots.map((slot) => {
    const session = sessionsBySlotId.get(slot.id) ?? sessionsByDate.get(slot.date) ?? null;
    const isClassDay = slot.slotType === "class_day";
    const isGap = isClassDay && (!session || session.status === "canceled");
    const provenance: CalendarTimelineRow["provenance"] =
      session?.scheduleOverrideLabel ||
      slot.capacitySource === "instructor_override" ||
      !slot.academicCalendarEventId ||
      exceptionSlotIds.has(slot.id) ||
      exceptionDates.has(slot.date)
        ? "term_specific"
        : "calendar_inherited";
    return {
      slot,
      session,
      isClassDay,
      isGap,
      isToday: slot.date === args.today,
      provenance,
    };
  });

  const totalClassDays = allRows.filter((row) => row.isClassDay).length;
  const completedClassDays = allRows.filter((row) => row.isClassDay && row.slot.date <= args.today).length;
  const progressPercent =
    totalClassDays === 0 ? 0 : Math.round((completedClassDays / totalClassDays) * 100);

  const classDayDates = allRows.filter((row) => row.isClassDay).map((row) => row.slot.date);
  let todaySignal: TermCalendarTimeline["todaySignal"] = "no_class_days";
  if (classDayDates.length > 0) {
    const firstClassDay = classDayDates[0]!;
    const lastClassDay = classDayDates[classDayDates.length - 1]!;
    if (args.today < firstClassDay) {
      todaySignal = "before_term";
    } else if (args.today > lastClassDay) {
      todaySignal = "after_term";
    } else if (classDayDates.includes(args.today)) {
      todaySignal = "today_class_day";
    } else {
      todaySignal = "between_class_days";
    }
  }

  if (allRows.length === 0) {
    return {
      allRows,
      windowRows: [],
      hiddenBeforeCount: 0,
      hiddenAfterCount: 0,
      progressPercent,
      completedClassDays,
      totalClassDays,
      todaySignal,
    };
  }

  const radius = args.windowRadius ?? DEFAULT_WINDOW_RADIUS;
  const exactIndex = allRows.findIndex((row) => row.slot.date === args.today);
  const insertionIndex = allRows.findIndex((row) => row.slot.date > args.today);
  const anchorIndex =
    exactIndex >= 0
      ? exactIndex
      : insertionIndex >= 0
        ? insertionIndex
        : allRows.length - 1;

  let startIndex = clamp(anchorIndex - radius, 0, allRows.length - 1);
  let endIndex = clamp(anchorIndex + radius, 0, allRows.length - 1);

  const targetSize = Math.min(allRows.length, radius * 2 + 1);
  while (endIndex - startIndex + 1 < targetSize && (startIndex > 0 || endIndex < allRows.length - 1)) {
    if (startIndex > 0) startIndex -= 1;
    if (endIndex - startIndex + 1 >= targetSize) break;
    if (endIndex < allRows.length - 1) endIndex += 1;
  }

  return {
    allRows,
    windowRows: allRows.slice(startIndex, endIndex + 1),
    hiddenBeforeCount: startIndex,
    hiddenAfterCount: allRows.length - endIndex - 1,
    progressPercent,
    completedClassDays,
    totalClassDays,
    todaySignal,
  };
}
