import { isNotCovered } from "./topic-action-delivery";
import { effectiveEffort, type EffortRange } from "@/lib/effort";
import type {
  CalendarSlotDto,
  CalendarSlotTeachingDaySwapDto,
  Id,
  MilestoneRole,
  TermActivityDto,
  TermActivityMilestoneDto,
  TermActivityRevisionDto,
  TermCalendarExceptionDto,
  TermMeetingPatternDto,
  TermStatus,
} from "@/lib/redesign-contract";
import { formatSeriesLabel, planSeriesNumbers, type SeriesMeetingInput } from "@/lib/meeting-series";
import { resolveMeetingZone, type ZonePattern } from "@/lib/meeting-zone";
import { effectiveRevision, localDate } from "@/lib/term-revision-rules";
import { instantToZonedInput } from "@/lib/zoned-time";
import { calendarDateDifference, exceptionDates as scheduleExceptionDates, exceptionScheduleProvenance, isTermMeetingCancelled, shiftCalendarInstant } from "@/lib/term-calendar-exceptions";

// ─── Date helpers (calendar dates are `YYYY-MM-DD` strings; no clock reads) ───

export function addDays(date: string, days: number): string {
  const instant = new Date(`${date}T12:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

/** Monday = 0 … Sunday = 6. */
export function weekdayIndex(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
}

/**
 * The Monday of the work week that contains `date`. Friday still belongs to
 * its own week. A Saturday or Sunday points at the coming work week, because
 * the current one is over.
 */
export function workWeekStart(date: string): string {
  const index = weekdayIndex(date);
  return index >= 5 ? addDays(date, 7 - index) : addDays(date, -index);
}

export type CalendarView = "whole_term" | "work_week" | "rolling_days";

export function defaultCalendarView(status: TermStatus): CalendarView {
  return status === "active" ? "work_week" : "whole_term";
}

export const ROLLING_DAY_OPTIONS = [3, 5, 7, 10, 14] as const;
export const DEFAULT_ROLLING_DAYS = 7;

/**
 * Inclusive date range shown by the day-based views. A work week is Monday to
 * Friday. When the instructor picked a Saturday or Sunday on purpose
 * (`explicitDate`), the work week widens to Monday to Sunday so the chosen
 * date is on screen.
 */
export function visibleRange(args: {
  view: Exclude<CalendarView, "whole_term">;
  anchor: string;
  rollingDays: number;
  explicitDate?: boolean;
}): { start: string; end: string; dates: string[] } {
  const weekendPick = args.view === "work_week" && args.explicitDate === true && weekdayIndex(args.anchor) >= 5;
  const start = args.view === "work_week"
    ? (weekendPick ? addDays(args.anchor, -weekdayIndex(args.anchor)) : workWeekStart(args.anchor))
    : args.anchor;
  const length = args.view === "work_week" ? (weekendPick ? 7 : 5) : Math.max(1, Math.floor(args.rollingDays));
  const dates = Array.from({ length }, (_, index) => addDays(start, index));
  return { start, end: dates[dates.length - 1]!, dates };
}

/** Moves the selected date by one page of the given view. */
export function shiftAnchor(args: {
  view: CalendarView;
  anchor: string;
  direction: -1 | 1;
  rollingDays: number;
}): string {
  if (args.view === "work_week") return addDays(workWeekStart(args.anchor), 7 * args.direction);
  if (args.view === "rolling_days") return addDays(args.anchor, args.rollingDays * args.direction);
  return addDays(args.anchor, 7 * args.direction);
}

/** Months (first-of-month dates) that intersect the Term. */
export function termMonths(startDate: string, endDate: string): string[] {
  const months: string[] = [];
  let cursor = `${startDate.slice(0, 7)}-01`;
  while (cursor <= endDate) {
    months.push(cursor);
    const next = new Date(`${cursor}T12:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1, 1);
    cursor = next.toISOString().slice(0, 10);
  }
  return months;
}

/** Week rows (Monday-first, 7 dates each) covering a month. */
export function monthWeeks(monthStart: string): string[][] {
  const first = addDays(monthStart, -weekdayIndex(monthStart));
  const next = new Date(`${monthStart}T12:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1, 1);
  const last = next.toISOString().slice(0, 10);
  const weeks: string[][] = [];
  for (let cursor = first; cursor < last; cursor = addDays(cursor, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addDays(cursor, index)));
  }
  return weeks;
}

// ─── Calendar model ───────────────────────────────────────────────────────

export type MeetingState = "planned" | "delivered" | "awaiting_confirmation" | "cancelled";

export type CalendarMeeting = {
  kind: "meeting";
  key: string;
  date: string;
  activity: TermActivityDto;
  revision: TermActivityRevisionDto;
  typeVersionId: Id;
  /** Activity Type identity, stable across versions. Matches expected occurrences and cancellations. */
  typeKey: string;
  /** The label pinned to the version this meeting adopted; it stays as it was when the type is revised. */
  typeLabel: string;
  /** The zone the meeting's times are read in: its pattern's zone, else the Term's. */
  timeZone: string;
  /** Number in the meeting's Term series: the stored number, else the planned-sequence number. Null for an archived, unnumbered meeting. */
  number: number | null;
  /** True when `number` is computed from the planned sequence and not stored yet. */
  numberTentative: boolean;
  title: string;
  startsAt: string | null;
  endsAt: string | null;
  state: MeetingState;
  changedFromPlan: boolean;
};

export type CalendarGap = {
  kind: "gap";
  key: string;
  date: string;
  typeVersionId: Id | null;
  typeKey: string | null;
  typeLabel: string;
  startTimeLocal: string | null;
};

export type CalendarHoliday = {
  kind: "holiday";
  key: string;
  date: string;
  label: string;
  slotType: CalendarSlotDto["slotType"];
};

export type CalendarCancelledOccurrence = {
  kind: "cancelled_occurrence";
  key: string;
  date: string;
  typeLabel: string;
  reason: string | null;
};

export type CalendarMilestone = {
  kind: "milestone";
  key: string;
  date: string;
  activity: TermActivityDto;
  label: string;
  role: MilestoneRole;
  occursAt: string;
  linkedTermActivityId: Id | null;
  milestoneIndex: number;
};

export type CalendarEntry =
  | CalendarMeeting
  | CalendarGap
  | CalendarHoliday
  | CalendarCancelledOccurrence
  | CalendarMilestone;

type WorkWindowPoint = { date: string; milestone: TermActivityMilestoneDto };

type CalendarWorkItem = {
  activity: TermActivityDto;
  title: string;
  effort: EffortRange | null;
};

export type CalendarWorkWithoutWindow = CalendarWorkItem & { dates: string[] };

export type CalendarWorkWindow = CalendarWorkItem & {
  typeKey: string;
  start: WorkWindowPoint;
  end: WorkWindowPoint;
  phases: WorkWindowPoint[];
};

type IncompleteWorkWindow = Pick<CalendarWorkWindow, "activity" | "title"> & {
  reason: "missing_due" | "due_before_start";
};

export type ClippedWorkWindow = CalendarWorkWindow & {
  visibleStart: string;
  visibleEnd: string;
  continuesBefore: boolean;
  continuesAfter: boolean;
};

function isWeekend(date: string) {
  return weekdayIndex(date) >= 5;
}

/**
 * Clips work windows to a visible range. With `skipWeekends`, the range is a
 * five-day Work week: a window "continues" only when it reaches a day that a
 * neighbouring page shows, so a window that ends on a Saturday or Sunday does
 * not point past Friday, and one that starts on a weekend does not point
 * before Monday. A window that sits wholly on hidden days is omitted.
 */
export function clipWorkWindows(
  windows: readonly CalendarWorkWindow[],
  range: { start: string; end: string },
  options: { skipWeekends?: boolean } = {},
): ClippedWorkWindow[] {
  const skip = options.skipWeekends === true;
  let nextShown = addDays(range.end, 1);
  while (skip && isWeekend(nextShown)) nextShown = addDays(nextShown, 1);
  let previousShown = addDays(range.start, -1);
  while (skip && isWeekend(previousShown)) previousShown = addDays(previousShown, -1);
  return windows
    .filter(({ start, end }) => start.date <= range.end && end.date >= range.start)
    .map((workWindow) => ({
      ...workWindow,
      visibleStart: workWindow.start.date < range.start ? range.start : workWindow.start.date,
      visibleEnd: workWindow.end.date > range.end ? range.end : workWindow.end.date,
      continuesBefore: workWindow.start.date <= previousShown,
      continuesAfter: workWindow.end.date >= nextShown,
    }));
}

/** Activity Type keys of the given windows in a stable order, which does not depend on the visible range. */
export function workWindowTypeOrder(windows: readonly Pick<CalendarWorkWindow, "typeKey">[]): string[] {
  return [...new Set(windows.map(({ typeKey }) => typeKey))].sort();
}

export type TermCalendarModel = {
  entriesByDate: Map<string, CalendarEntry[]>;
  meetings: CalendarMeeting[];
  meetingsByActivityId: ReadonlyMap<Id, CalendarMeeting>;
  gaps: CalendarGap[];
  awaitingConfirmation: CalendarMeeting[];
  /** Planned meetings with neither a date nor a slot; reachable from the attention list. */
  undatedMeetings: { activity: TermActivityDto; revision: TermActivityRevisionDto }[];
  undatedMilestones: CalendarMilestone[];
  workWindows: CalendarWorkWindow[];
  incompleteWorkWindows: IncompleteWorkWindow[];
  workWithoutWindow: CalendarWorkWithoutWindow[];
};

const ENTRY_ORDER: Record<CalendarEntry["kind"], number> = {
  holiday: 0,
  cancelled_occurrence: 1,
  meeting: 2,
  gap: 3,
  milestone: 4,
};

/**
 * Monday-first weekday index by date for every teaching-day swap slot. A swap
 * date follows another weekday's meeting patterns but keeps its own date.
 * Slots without a swap are absent: their own weekday applies.
 */
export function effectiveWeekdayMap(
  calendarSlots: readonly CalendarSlotDto[],
  teachingDaySwaps: readonly CalendarSlotTeachingDaySwapDto[] = [],
): Map<string, number> {
  const map = new Map<string, number>();
  // Swaps of the pinned calendar win, and also cover dates with no class slot.
  for (const swap of teachingDaySwaps) map.set(swap.actualDate, (swap.effectiveWeekday + 6) % 7);
  for (const slot of calendarSlots) {
    const weekday = slot.teachingDaySwap?.effectiveWeekday ?? null;
    if (weekday === null || map.has(slot.date)) continue;
    map.set(slot.date, (weekday + 6) % 7);
  }
  return map;
}

function dayNameToIndex(name: string): number {
  const names = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  return names.indexOf(name.trim().toLowerCase().slice(0, 3));
}

function safeLocalDate(value: string, zone: string | null | undefined, fallbackZone: string): string {
  try {
    return localDate(value, zone ?? fallbackZone)!;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return localDate(value, fallbackZone)!;
  }
}

/** A delivered revision that only confirms the plan has the same content, so it is not a change. */
function differsFromPlan(revisions: RevisionPair | undefined): boolean {
  const planned = revisions?.planned;
  const delivered = revisions?.delivered;
  if (!planned || !delivered || planned.id === delivered.id) return false;
  const content = (revision: TermActivityRevisionDto) =>
    JSON.stringify([
      revision.title,
      revision.summary,
      revision.detail,
      revision.topicActions.map((action) => [action.topicVersionId, action.action, isNotCovered(action)]),
    ]);
  return content(planned) !== content(delivered);
}

type RevisionPair = { planned: TermActivityRevisionDto | null; delivered: TermActivityRevisionDto | null };

/** Identity of an Activity Type across its versions; a version id stands in when the server did not send the type id. */
export function activityTypeKey(typeId: Id | null | undefined, typeVersionId: Id): string {
  return typeId ?? `version:${typeVersionId}`;
}

type TypedRow = { activityTypeVersionId: Id | null; activityTypeId?: Id | null };

/** Maps an Activity Type version id to the identity of its type, from every row that names both. */
export function activityTypeKeyResolver(
  activities: readonly (TermActivityDto)[],
  patterns: readonly TermMeetingPatternDto[],
  exceptions: readonly TermCalendarExceptionDto[],
): (typeVersionId: Id | null) => string | null {
  const keyByVersion = new Map<Id, string>();
  for (const activity of activities) {
    keyByVersion.set(activity.activityTypeVersionId, activityTypeKey(activity.activityTypeId, activity.activityTypeVersionId));
  }
  for (const row of [...patterns, ...exceptions] as TypedRow[]) {
    if (row.activityTypeVersionId && row.activityTypeId) keyByVersion.set(row.activityTypeVersionId, row.activityTypeId);
  }
  return (typeVersionId) => (typeVersionId ? (keyByVersion.get(typeVersionId) ?? activityTypeKey(null, typeVersionId)) : null);
}

function zonePatterns(
  patterns: readonly TermMeetingPatternDto[],
  typeKeyOf: (typeVersionId: Id | null) => string | null,
): ZonePattern[] {
  return patterns.map((pattern) => ({
    id: pattern.id,
    typeKey: typeKeyOf(pattern.activityTypeVersionId)!,
    daysOfWeek: pattern.daysOfWeek,
    startsOn: pattern.startsOn,
    endsOn: pattern.endsOn,
    timeZone: pattern.timeZone,
  }));
}

/**
 * The zone a meeting's times are read in. The editor, the calendar, and the
 * server's revision persistence all use `resolveMeetingZone`: the type's
 * pattern that covers the meeting's local date and weekday, else the type's
 * first pattern, else the Term's zone. Pass the meeting's start instant, or
 * its date when it has no start time.
 */
export function meetingZoneResolver(args: {
  termActivities: readonly TermActivityDto[];
  meetingPatterns: readonly TermMeetingPatternDto[];
  exceptions?: readonly TermCalendarExceptionDto[];
  calendarSlots?: readonly CalendarSlotDto[];
  teachingDaySwaps?: readonly CalendarSlotTeachingDaySwapDto[];
  timeZone: string;
}): (activity: Pick<TermActivityDto, "activityTypeVersionId">, when?: { startsAt?: string | null; date?: string | null; preferDate?: string | null }) => string {
  const typeKeyOf = activityTypeKeyResolver(args.termActivities, args.meetingPatterns, args.exceptions ?? []);
  const patterns = zonePatterns(args.meetingPatterns, typeKeyOf);
  const effectiveWeekdays = effectiveWeekdayMap(args.calendarSlots ?? [], args.teachingDaySwaps);
  return (activity, when) =>
    resolveMeetingZone({
      typeKey: typeKeyOf(activity.activityTypeVersionId),
      patterns,
      termTimeZone: args.timeZone,
      startsAt: when?.startsAt,
      date: when?.date,
      effectiveWeekdays,
      preferDate: when?.preferDate,
    }).timeZone;
}

type Occurrence = {
  key: string;
  date: string;
  typeVersionId: Id | null;
  typeKey: string | null;
  typeLabel: string;
  startTimeLocal: string | null;
};

export type TermCalendarInput = {
  today: string;
  timeZone: string;
  termStart: string;
  termEnd: string;
  calendarSlots: CalendarSlotDto[];
  teachingDaySwaps?: readonly CalendarSlotTeachingDaySwapDto[];
  meetingPatterns: TermMeetingPatternDto[];
  exceptions: TermCalendarExceptionDto[];
  termActivities: TermActivityDto[];
  revisionsByTermActivityId: Record<Id, RevisionPair>;
  /** Learning Module sequence by Term Learning Module id; breaks ties between undated meetings. */
  learningModuleSequences?: ReadonlyMap<Id, number>;
};

export function milestoneDate(milestone: TermActivityMilestoneDto, timeZone: string): string | null {
  return milestone.occursAt ? safeLocalDate(milestone.occursAt, milestone.timeZone, timeZone) : null;
}

export function workItemEffort(revision: TermActivityRevisionDto): EffortRange | null {
  return revision.effectiveEffort === undefined
    ? effectiveEffort(revision.baseEffort, revision.detail.behaviorFamily === "meeting" ? null : revision.detail)
    : revision.effectiveEffort;
}

export function workWindowDates(revision: TermActivityRevisionDto, timeZone: string) {
  const points = revision.milestones.flatMap((milestone) => {
    const date = milestoneDate(milestone, timeZone);
    return date ? [{ date, milestone }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
  const start = points.find(({ milestone }) => milestone.role === "release" || milestone.role === "work");
  const end = points.filter(({ milestone }) => milestone.role === "due").at(-1);
  const phases = start && end ? points.filter(({ date, milestone }) =>
    date >= start.date && date <= end.date && (milestone.role === "phase_release" || milestone.role === "review")) : [];
  return { points, start, end, phases };
}

export function buildWorkWindows(args: TermCalendarInput): Pick<TermCalendarModel, "workWindows" | "incompleteWorkWindows" | "workWithoutWindow"> {
  const typeKeyOf = activityTypeKeyResolver(args.termActivities, args.meetingPatterns, args.exceptions);
  const workWindows: CalendarWorkWindow[] = [];
  const incompleteWorkWindows: IncompleteWorkWindow[] = [];
  const workWithoutWindow: CalendarWorkWithoutWindow[] = [];

  for (const activity of args.termActivities) {
    if (activity.archivedAt) continue;
    const revision = effectiveRevision(args.revisionsByTermActivityId[activity.id]);
    const family = revision?.detail.behaviorFamily;
    if (!revision || (family !== "coursework" && family !== "assessment")) continue;

    const { points, start, end, phases } = workWindowDates(revision, args.timeZone);
    const item = {
      activity,
      title: revision.title || activity.adoptedLabel,
      effort: workItemEffort(revision),
    };
    if (!start || !end || end.date < start.date) {
      if (start) incompleteWorkWindows.push({
        activity, title: item.title, reason: end ? "due_before_start" : "missing_due",
      });
      const dueOnly = !start && revision.milestones.some(({ role }) => role === "due");
      if (item.effort || dueOnly) workWithoutWindow.push({
        ...item, dates: [...new Set(points.map(({ date }) => date))],
      });
      continue;
    }
    workWindows.push({ ...item, typeKey: typeKeyOf(activity.activityTypeVersionId)!, start, end, phases });
  }

  workWindows.sort((a, b) => a.start.date.localeCompare(b.start.date) || a.title.localeCompare(b.title));
  return { workWindows, incompleteWorkWindows, workWithoutWindow };
}

/**
 * Builds the Term calendar from Calendar Slots, meeting patterns, exceptions,
 * Term Activities, and their planned and delivered revisions.
 *
 * Every expected meeting occurrence (a pattern day on a class day) needs a
 * meeting of the same activity type. A meeting of another type on that date
 * does not satisfy it, so a lecture cannot hide a missing lab.
 */
export function buildTermCalendarModel(args: TermCalendarInput): TermCalendarModel {
  const { today, timeZone } = args;
  const entriesByDate = new Map<string, CalendarEntry[]>();
  const push = (entry: CalendarEntry) => {
    const list = entriesByDate.get(entry.date) ?? [];
    list.push(entry);
    entriesByDate.set(entry.date, list);
  };

  const slotsByDate = new Map(args.calendarSlots.map((slot) => [slot.date, slot]));
  const slotsById = new Map(args.calendarSlots.map((slot) => [slot.id, slot]));
  // A pattern or exception can name an older version of a type than the one a
  // meeting adopted, so every match below uses the type's identity.
  const typeKeyOf = activityTypeKeyResolver(args.termActivities, args.meetingPatterns, args.exceptions);
  const zonePatternList = zonePatterns(args.meetingPatterns, typeKeyOf);
  const effectiveWeekdays = effectiveWeekdayMap(args.calendarSlots, args.teachingDaySwaps);

  // Labels for occurrences: the meeting that adopted the same version, else the
  // pattern's own label, else any meeting of the type.
  const labelByVersion = new Map<Id, string>();
  const labelByType = new Map<string, string>();
  for (const activity of args.termActivities) {
    if (!labelByVersion.has(activity.activityTypeVersionId)) labelByVersion.set(activity.activityTypeVersionId, activity.adoptedLabel);
    const key = typeKeyOf(activity.activityTypeVersionId)!;
    if (!labelByType.has(key)) labelByType.set(key, activity.adoptedLabel);
  }
  const typeLabelFor = (typeVersionId: Id | null, patternLabel?: string | null) =>
    (typeVersionId ? labelByVersion.get(typeVersionId) : null) ??
    patternLabel ??
    (typeVersionId ? labelByType.get(typeKeyOf(typeVersionId)!) : null) ??
    "Meeting";

  for (const slot of args.calendarSlots) {
    if (slot.slotType === "class_day") continue;
    push({
      kind: "holiday",
      key: `holiday:${slot.id}`,
      date: slot.date,
      label: slot.label ?? (slot.slotType === "finals" ? "Finals" : slot.slotType === "break_day" ? "Break" : "Holiday"),
      slotType: slot.slotType,
    });
  }

  // Meetings and milestones from the effective (delivered-over-planned) revision.
  const meetingRows: CalendarMeeting[] = [];
  const undatedMeetings: TermCalendarModel["undatedMeetings"] = [];
  const undatedMilestones: CalendarMilestone[] = [];
  const adjustedRevisions = { ...args.revisionsByTermActivityId };

  // Series numbers use the same planned sequence the server uses at activation.
  const seriesInputs: SeriesMeetingInput[] = [];
  for (const activity of args.termActivities) {
    const revision = effectiveRevision(args.revisionsByTermActivityId[activity.id]);
    if (revision?.detail.behaviorFamily !== "meeting") continue;
    const slotDate = revision.detail.calendarSlotId ? slotsById.get(revision.detail.calendarSlotId)?.date : null;
    seriesInputs.push({
      id: activity.id,
      seriesKey: activity.meetingSeriesId ?? `type:${typeKeyOf(activity.activityTypeVersionId)}`,
      seriesNumber: activity.seriesNumber ?? null,
      archived: activity.archivedAt !== null,
      sortInstant: revision.detail.startsAt ?? (slotDate ? `${slotDate}T00:00:00.000Z` : null),
      moduleSequence: activity.termLearningModuleId
        ? (args.learningModuleSequences?.get(activity.termLearningModuleId) ?? null)
        : null,
      moduleOrdinal: activity.ordinal,
    });
  }
  const seriesNumbers = planSeriesNumbers(seriesInputs);

  const originalMeetings = new Map<Id, CalendarMeeting>();
  const ruleDates = (exception: TermCalendarExceptionDto) => scheduleExceptionDates(
    exception,
    exception.calendarSlotId ? slotsById.get(exception.calendarSlotId)?.date ?? null : null,
    exceptionScheduleProvenance(exception.provenance)?.timeZone ?? timeZone,
  );

  for (const activity of args.termActivities) {
    if (activity.archivedAt) continue;
    const revisions = args.revisionsByTermActivityId[activity.id];
    const revision = effectiveRevision(revisions);
    if (!revision) continue;

    if (revision.detail.behaviorFamily !== "meeting") continue;
    const detail = revision.detail;
    const cancelled = isTermMeetingCancelled(activity, revision);
    const typeKey = typeKeyOf(activity.activityTypeVersionId)!;
    const slotDate = detail.calendarSlotId ? (slotsById.get(detail.calendarSlotId)?.date ?? null) : null;
    const resolved = resolveMeetingZone({ typeKey, patterns: zonePatternList, termTimeZone: timeZone, startsAt: detail.startsAt, date: slotDate, effectiveWeekdays, preferDate: slotDate });
    const zone = resolved.timeZone;
    const date = resolved.date;
    if (!date) {
      if (!cancelled) undatedMeetings.push({ activity, revision });
      continue;
    }
    const delivered = Boolean(revisions?.delivered) || detail.status === "delivered";
    const state: MeetingState = cancelled
      ? "cancelled"
      : delivered
        ? "delivered"
        : date < today
          ? "awaiting_confirmation"
          : "planned";
    let meeting: CalendarMeeting = {
      kind: "meeting",
      key: `meeting:${activity.id}`,
      date,
      activity,
      revision,
      typeVersionId: activity.activityTypeVersionId,
      typeKey,
      typeLabel: activity.adoptedLabel,
      timeZone: zone,
      number: seriesNumbers.get(activity.id)?.number ?? null,
      numberTentative: seriesNumbers.get(activity.id)?.tentative ?? false,
      title: revision.title,
      startsAt: detail.startsAt,
      endsAt: detail.endsAt,
      state,
      changedFromPlan: differsFromPlan(revisions),
    };
    originalMeetings.set(activity.id, meeting);
    if (!cancelled && !delivered) {
      for (const exception of args.exceptions) {
        if (!exceptionScheduleProvenance(exception.provenance) || exception.action === "add") continue;
        if (exception.activityTypeVersionId && typeKeyOf(exception.activityTypeVersionId) !== typeKey) continue;
        const { source, target } = ruleDates(exception);
        if (source !== meeting.date || meeting.state === "cancelled") continue;
        if (exception.action === "cancel") {
          meeting = { ...meeting, state: "cancelled", changedFromPlan: true };
          continue;
        }
        const nextDate = target ?? meeting.date;
        const days = calendarDateDifference(meeting.date, nextDate);
        const startsAt = exception.startsAt ?? shiftCalendarInstant(meeting.startsAt, days, zone);
        const endByDuration = startsAt && meeting.startsAt && meeting.endsAt
          ? new Date(Date.parse(startsAt) + Date.parse(meeting.endsAt) - Date.parse(meeting.startsAt)).toISOString()
          : null;
        const endsAt = exception.endsAt ?? endByDuration ?? shiftCalendarInstant(meeting.endsAt, days, zone);
        meeting = {
          ...meeting, date: nextDate, startsAt, endsAt, changedFromPlan: true,
          state: nextDate < today ? "awaiting_confirmation" : "planned",
        };
      }
    }
    meetingRows.push(meeting);
    push(meeting);
  }

  const meetingsByActivityId = new Map(meetingRows.map((meeting) => [meeting.activity.id, meeting]));
  for (const activity of args.termActivities) {
    if (activity.archivedAt) continue;
    const pair = args.revisionsByTermActivityId[activity.id];
    const revision = effectiveRevision(pair);
    if (!revision) continue;
    const milestones = revision.milestones.map((milestone) => {
      const linkedId = milestone.linkedTermActivityId;
      if (milestone.anchorPolicy !== "follow_activity" || !linkedId || !milestone.occursAt) return milestone;
      const before = originalMeetings.get(linkedId);
      const after = meetingsByActivityId.get(linkedId);
      if (!before || !after || before === after) return milestone;
      const zone = milestone.timeZone ?? timeZone;
      const from = before.startsAt ? localDate(before.startsAt, zone)! : before.date;
      const to = after.startsAt ? localDate(after.startsAt, zone)! : after.date;
      const occursAt = after.state === "cancelled" ? null
        : shiftCalendarInstant(milestone.occursAt, calendarDateDifference(from, to), zone);
      return { ...milestone, occursAt };
    });
    const adjusted = { ...revision, milestones };
    if (milestones.some((milestone, index) => milestone !== revision.milestones[index])) {
      adjustedRevisions[activity.id] = pair.delivered ? { ...pair, delivered: adjusted } : { ...pair, planned: adjusted };
    }
    milestones.forEach((milestone, milestoneIndex) => {
      const row = {
        kind: "milestone" as const,
        key: `milestone:${activity.id}:${milestoneIndex}`,
        activity,
        label: milestone.label,
        role: milestone.role,
        linkedTermActivityId: milestone.linkedTermActivityId,
        milestoneIndex,
      };
      if (!milestone.occursAt) {
        undatedMilestones.push({ ...row, date: "", occursAt: "" });
        return;
      }
      const date = milestoneDate(milestone, timeZone)!;
      const entry = { ...row, date, occursAt: milestone.occursAt };
      push(entry);
    });

  }

  // Expected occurrences.
  const occurrences: Occurrence[] = [];
  // Every local date an exception can name: its target date, its slot's date,
  // and the date of its start instant read in the zone of the exception's type.
  const exceptionDates = (exception: TermCalendarExceptionDto): string[] => {
    if (exceptionScheduleProvenance(exception.provenance)) {
      const { source, target } = ruleDates(exception);
      return [target, source].filter((date): date is string => date !== null);
    }
    const dates: string[] = [];
    if (exception.targetDate) dates.push(exception.targetDate);
    const slotDate = exception.calendarSlotId ? slotsById.get(exception.calendarSlotId)?.date : null;
    if (slotDate) dates.push(slotDate);
    if (exception.startsAt) {
      const date = resolveMeetingZone({
        typeKey: typeKeyOf(exception.activityTypeVersionId),
        patterns: zonePatternList,
        termTimeZone: timeZone,
        startsAt: exception.startsAt,
        effectiveWeekdays,
      }).date;
      if (date) dates.push(date);
    }
    return dates;
  };
  const cancelledByException = (date: string, typeKey: string | null) =>
    args.exceptions.find(
      (exception) =>
        exception.action === "cancel" &&
        exceptionDates(exception).includes(date) &&
        (!exception.activityTypeVersionId || typeKeyOf(exception.activityTypeVersionId) === typeKey),
    ) ?? null;
  const isClassDate = (date: string) => {
    if (args.calendarSlots.length === 0) return true;
    const slot = slotsByDate.get(date);
    if (slot?.slotType !== "class_day") return false;
    const added = args.exceptions.find((rule) =>
      (rule.action === "add" || rule.action === "replace") &&
      slot.source === `term_calendar_exception:${rule.action}:${rule.id}`,
    );
    const base = added && exceptionScheduleProvenance(added.provenance)?.baseSlots;
    return !base || base[date]?.slotType === "class_day";
  };

  if (args.meetingPatterns.length > 0) {
    const seen = new Set<string>();
    const ordered = [...args.meetingPatterns].sort(
      (a, b) => a.startsOn.localeCompare(b.startsOn) || a.id.localeCompare(b.id),
    );
    for (const pattern of ordered) {
      const days = new Set(pattern.daysOfWeek.map(dayNameToIndex).filter((index) => index >= 0));
      const from = pattern.startsOn > args.termStart ? pattern.startsOn : args.termStart;
      const to = pattern.endsOn < args.termEnd ? pattern.endsOn : args.termEnd;
      for (let date = from; date <= to; date = addDays(date, 1)) {
        if (!days.has(effectiveWeekdays.get(date) ?? weekdayIndex(date)) || !isClassDate(date)) continue;
        // Overlapping patterns for one type on one date use the first, as placement does.
        const typeKey = typeKeyOf(pattern.activityTypeVersionId);
        const key = `${typeKey}|${date}`;
        if (seen.has(key)) continue;
        seen.add(key);
        occurrences.push({
          key,
          date,
          typeVersionId: pattern.activityTypeVersionId,
          typeKey,
          typeLabel: typeLabelFor(pattern.activityTypeVersionId, pattern.label),
          startTimeLocal: pattern.startTimeLocal,
        });
      }
    }
  } else {
    for (const slot of args.calendarSlots) {
      if (!isClassDate(slot.date)) continue;
      occurrences.push({ key: `any|${slot.date}`, date: slot.date, typeVersionId: null, typeKey: null, typeLabel: "Meeting", startTimeLocal: null });
    }
  }
  for (const exception of args.exceptions) {
    const scheduled = exceptionScheduleProvenance(exception.provenance);
    if (exception.action !== "add" && !(scheduled && exception.action === "replace")) continue;
    const date = exceptionDates(exception)[0];
    if (!date) continue;
    const typeKey = typeKeyOf(exception.activityTypeVersionId);
    const key = scheduled ? `exception:${exception.id}` : `${typeKey ?? "any"}|${date}`;
    if (exception.action === "replace" && (occurrences.some((occurrence) =>
      occurrence.date === date && (typeKey === null || occurrence.typeKey === typeKey),
    ) || meetingRows.some((meeting) => meeting.date === date && (typeKey === null || meeting.typeKey === typeKey)))) continue;
    if (occurrences.some((occurrence) => occurrence.key === key)) continue;
    occurrences.push({
      key,
      date,
      typeVersionId: exception.activityTypeVersionId,
      typeKey,
      typeLabel: scheduled && exception.label ? exception.label : typeLabelFor(exception.activityTypeVersionId, exception.label),
      startTimeLocal: scheduled && exception.startsAt
        ? instantToZonedInput(exception.startsAt, scheduled.timeZone).slice(11)
        : null,
    });
  }

  const gaps: CalendarGap[] = [];
  const claimed = new Set<string>();
  for (const occurrence of occurrences.sort((a, b) => a.date.localeCompare(b.date))) {
    const candidate = meetingRows.find(
      (meeting) =>
        !claimed.has(meeting.key) &&
        meeting.date === occurrence.date &&
        (occurrence.typeKey === null || meeting.typeKey === occurrence.typeKey),
    );
    if (candidate) {
      claimed.add(candidate.key);
      continue;
    }
    const exception = cancelledByException(occurrence.date, occurrence.typeKey);
    if (exception) {
      push({
        kind: "cancelled_occurrence",
        key: `cancelled:${occurrence.key}`,
        date: occurrence.date,
        typeLabel: occurrence.typeLabel,
        reason: exception.reason ?? exception.label,
      });
      continue;
    }
    const gap: CalendarGap = {
      kind: "gap",
      key: `gap:${occurrence.key}`,
      date: occurrence.date,
      typeVersionId: occurrence.typeVersionId,
      typeKey: occurrence.typeKey,
      typeLabel: occurrence.typeLabel,
      startTimeLocal: occurrence.startTimeLocal,
    };
    gaps.push(gap);
    push(gap);
  }

  for (const list of entriesByDate.values()) {
    list.sort((a, b) => {
      if (a.kind === "meeting" && b.kind === "meeting") {
        return (a.startsAt ?? "").localeCompare(b.startsAt ?? "") || a.typeLabel.localeCompare(b.typeLabel);
      }
      return ENTRY_ORDER[a.kind] - ENTRY_ORDER[b.kind];
    });
  }
  meetingRows.sort((a, b) => a.date.localeCompare(b.date) || (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));

  return {
    entriesByDate,
    meetings: meetingRows,
    meetingsByActivityId,
    gaps,
    awaitingConfirmation: meetingRows.filter((meeting) => meeting.state === "awaiting_confirmation"),
    undatedMeetings,
    undatedMilestones,
    ...buildWorkWindows({ ...args, revisionsByTermActivityId: adjustedRevisions }),
  };
}

/** Builds the model for a Term from the data the workspace page loads. The calendar and the planning summary both use it. */
export function buildTermWorkspaceModel(args: {
  term: { startDate: string; endDate: string; meetingPatterns?: TermMeetingPatternDto[] | null };
  today: string;
  timeZone: string;
  calendarSlots: CalendarSlotDto[];
  teachingDaySwaps?: readonly CalendarSlotTeachingDaySwapDto[];
  exceptions: TermCalendarExceptionDto[];
  termActivities: TermActivityDto[];
  revisionsByTermActivityId: Record<Id, RevisionPair>;
  learningModuleSequences?: ReadonlyMap<Id, number>;
}): TermCalendarModel {
  return buildTermCalendarModel({
    today: args.today,
    timeZone: args.timeZone,
    termStart: args.term.startDate,
    termEnd: args.term.endDate,
    calendarSlots: args.calendarSlots,
    teachingDaySwaps: args.teachingDaySwaps,
    meetingPatterns: args.term.meetingPatterns ?? [],
    exceptions: args.exceptions,
    termActivities: args.termActivities,
    revisionsByTermActivityId: args.revisionsByTermActivityId,
    learningModuleSequences: args.learningModuleSequences,
  });
}

export type TermPlanningSummary = {
  /** Expected meetings with no meeting of their type on that date. */
  gaps: CalendarGap[];
  undatedMeetings: TermCalendarModel["undatedMeetings"];
  awaitingConfirmation: CalendarMeeting[];
  cancelledMeetings: CalendarMeeting[];
  /** Finals slots that hold no meeting and have no explicit alternate-schedule decision. */
  unresolvedSpecialSlots: CalendarSlotDto[];
};

/** Planning gaps for the workspace summary, from the same occurrences the calendar shows. */
export function summarizeTermPlanning(
  model: TermCalendarModel,
  calendarSlots: readonly CalendarSlotDto[],
  exceptions: readonly TermCalendarExceptionDto[],
): TermPlanningSummary {
  const decided = exceptions.filter((exception) => exception.action === "modify" || exception.action === "replace");
  const decidedSlotIds = new Set(decided.map((exception) => exception.calendarSlotId).filter((id): id is Id => id !== null));
  const decidedDates = new Set(decided.map((exception) => exception.targetDate).filter((date): date is string => date !== null));
  const heldDates = new Set(model.meetings.filter((meeting) => meeting.state !== "cancelled").map((meeting) => meeting.date));
  return {
    gaps: model.gaps,
    undatedMeetings: model.undatedMeetings,
    awaitingConfirmation: model.awaitingConfirmation,
    cancelledMeetings: model.meetings.filter((meeting) => meeting.state === "cancelled"),
    unresolvedSpecialSlots: calendarSlots.filter(
      (slot) => slot.slotType === "finals" && !heldDates.has(slot.date) && !decidedSlotIds.has(slot.id) && !decidedDates.has(slot.date),
    ),
  };
}

/** Today's meetings, or the next one if none run today. */
export function todayOrNextMeetings(model: TermCalendarModel, today: string): { meetings: CalendarMeeting[]; isToday: boolean } {
  const live = model.meetings.filter((meeting) => meeting.state !== "cancelled" && meeting.date >= today);
  const first = live[0];
  if (!first) return { meetings: [], isToday: false };
  return { meetings: live.filter((meeting) => meeting.date === first.date), isToday: first.date === today };
}

/** Deadlines worth showing beside a meeting: milestones linked to it, and due dates in its module within a week after it. */
export function relevantDeadlines(model: TermCalendarModel, meeting: CalendarMeeting, windowDays = 7): CalendarMilestone[] {
  const until = addDays(meeting.date, windowDays);
  const all = [...model.entriesByDate.values()].flat();
  return all
    .filter((entry): entry is CalendarMilestone => entry.kind === "milestone")
    .filter((milestone) => {
      if (milestone.linkedTermActivityId === meeting.activity.id) return true;
      if (milestone.role !== "due" && milestone.role !== "review") return false;
      if (milestone.date < meeting.date || milestone.date > until) return false;
      return (
        meeting.activity.termLearningModuleId !== null &&
        milestone.activity.termLearningModuleId === meeting.activity.termLearningModuleId
      );
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
}

/** `Lec 07`-style label: type label plus zero-padded series number. */
export function meetingSeriesLabel(meeting: Pick<CalendarMeeting, "typeLabel" | "number">): string {
  return formatSeriesLabel(meeting.typeLabel, meeting.number);
}
