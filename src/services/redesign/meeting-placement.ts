import { dateOnly, isUndatedMeeting, localDate } from "@/lib/term-revision-rules";
import { resolveMeetingZone, type ZonePattern } from "@/lib/meeting-zone";
import { DomainInvariantError } from "./errors";

export type DefaultMeetingTime = {
  startTimeLocal: string;
  endTimeLocal: string | null;
  timeZone: string;
};
type Meeting = {
  termActivityId: string;
  activityTypeVersionId: string;
  /** Stable type identity across versions; date resolution uses it. */
  activityTypeId?: string | null;
  termLearningModuleSequence: number | null;
  ordinal: number | null;
  createdAt: Date | string;
  plannedRevisionId: string | null;
  deliveredRevisionId?: string | null;
  calendarSlotId: string | null;
  startsAt: Date | string | null;
  status: string | null;
  defaultDurationMinutes: number | null;
};
export type MeetingPlacementInput = {
  now?: () => Date;
  meetings: Meeting[];
  /** `effectiveWeekday` (0=Sunday) is set on a teaching-day swap date; it follows that weekday's patterns. */
  slots: { id: string; date: string; slotType: string; effectiveWeekday?: number | null }[];
  /** Pinned swaps can apply to dates without a slot. Weekdays are 0=Sunday. */
  teachingDaySwaps?: ReadonlyMap<string, number>;
  patterns: (DefaultMeetingTime & {
    id?: string;
    activityTypeVersionId: string;
    activityTypeId?: string | null;
    daysOfWeek: string[];
    startsOn: Date | string;
    endsOn: Date | string;
  })[];
  cancelExceptions: { date: string; activityTypeVersionId: string | null }[];
  defaultMeetingTime: DefaultMeetingTime | null;
  /** Date range of the patterns Apply saves from the preset. Without it, the range is unbounded. */
  term?: { startDate: Date | string; endDate: Date | string };
  /** Use Apply's pattern identity for date-resolution ties during preview. */
  presetPatternId?: (activityTypeVersionId: string) => string;
};
const DAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  try {
    const created = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, created);
    return created;
  } catch {
    throw new DomainInvariantError(`Invalid time zone: ${timeZone}`);
  }
}
function localParts(instant: Date, timeZone: string) {
  return Object.fromEntries(
    formatter(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
}
function validateTime(time: DefaultMeetingTime) {
  formatter(time.timeZone);
  for (const value of [time.startTimeLocal, time.endTimeLocal]) {
    if (value !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      throw new DomainInvariantError(
        `Invalid local time: ${value}; expected HH:MM`,
      );
    }
  }
  if (time.endTimeLocal !== null && time.endTimeLocal <= time.startTimeLocal) {
    throw new DomainInvariantError(
      `The end time ${time.endTimeLocal} must be after the start time ${time.startTimeLocal}`,
    );
  }
}
function renderedAsUtc(instant: number, timeZone: string) {
  const p = localParts(new Date(instant), timeZone);
  return Date.parse(
    `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`,
  );
}
/**
 * Resolves a local wall time with the zone offsets in force one day before
 * and one day after it, so the offset is the one for that date. A local time
 * that occurs twice (the clock goes back) resolves to the earlier instant. A
 * local time that does not occur (the clock goes forward) is rejected.
 */
export function localInstant(date: string, time: string, timeZone: string) {
  const target = Date.parse(`${date}T${time}:00Z`);
  const day = 86_400_000;
  const candidates = [target - day, target + day]
    .map((probe) => target - (renderedAsUtc(probe, timeZone) - probe))
    .filter((candidate) => renderedAsUtc(candidate, timeZone) === target);
  if (candidates.length === 0) {
    throw new DomainInvariantError(
      `Local time does not exist: ${date} ${time} in ${timeZone}`,
    );
  }
  return new Date(Math.min(...candidates));
}

/** Weekday names Apply saves for a preset pattern: the weekday each class day follows. */
export function presetPatternDays(
  slotDates: string[],
  effectiveWeekdayOf: (date: string) => number | null | undefined,
) {
  const weekdays = new Set(
    slotDates.map(
      (date) =>
        effectiveWeekdayOf(date) ?? new Date(`${date}T12:00:00Z`).getUTCDay(),
    ),
  );
  return DAYS.filter((_, index) => weekdays.has(index));
}

/**
 * Plans placement. A type with no pattern gets one from the request preset
 * when Apply places it, so existing meetings of that type are read through the
 * pattern Apply would save. Remove a prospective pattern when its type has
 * no safe placement. Exclude that type on subsequent passes so the planner
 * cannot offer a slot that becomes occupied when Apply saves the pattern.
 */
export function planMeetingPlacement(input: MeetingPlacementInput) {
  const versionByMeeting = new Map(
    input.meetings.map((meeting) => [meeting.termActivityId, meeting.activityTypeVersionId]),
  );
  const now = (input.now ?? (() => new Date()))();
  let assumed: ReadonlySet<string> | null = null;
  while (true) {
    const { prospectiveVersions, ...plan } = planPass(input, assumed, now);
    const placed = new Set(plan.placements.map(
      (placement) => versionByMeeting.get(placement.termActivityId),
    ));
    const remaining = new Set([...prospectiveVersions].filter((version) => placed.has(version)));
    if (remaining.size === prospectiveVersions.size) return plan;
    assumed = remaining;
  }
}

function planPass(
  input: MeetingPlacementInput,
  assumed: ReadonlySet<string> | null,
  now: Date,
) {
  input.patterns.forEach(validateTime);
  if (input.defaultMeetingTime) validateTime(input.defaultMeetingTime);
  const placements: {
    termActivityId: string;
    expectedPlannedRevisionId: string | null;
    calendarSlotId: string;
    date: string;
    startsAt: Date;
    endsAt: Date | null;
    timeZone: string;
  }[] = [];
  const unplacedMeetings: {
    termActivityId: string;
    reason: "no_learning_module" | "no_slot_left";
  }[] = [];
  const meetings = input.meetings.filter((m) => m.status !== "canceled");
  const dated = meetings.filter((m) => m.startsAt || m.calendarSlotId);
  const slots = input.slots
    .filter((s) => s.slotType === "class_day")
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const canceled = (date: string, type: string | null) =>
    input.cancelExceptions.some(
      (e) =>
        e.date === date &&
        (e.activityTypeVersionId === null ||
          (type !== null && e.activityTypeVersionId === type)),
    );
  const patternsFor = (type: string) =>
    input.patterns.filter((p) => p.activityTypeVersionId === type);
  const swapWeekday = new Map(
    input.slots.flatMap((s) =>
      s.effectiveWeekday === null || s.effectiveWeekday === undefined
        ? []
        : [[s.date, s.effectiveWeekday] as const],
    ),
  );
  for (const [date, weekday] of input.teachingDaySwaps ?? []) {
    swapWeekday.set(date, weekday);
  }
  const timeFor = (type: string, date: string) => {
    const weekday = swapWeekday.get(date) ?? new Date(`${date}T12:00:00Z`).getUTCDay();
    const patterns = patternsFor(type);
    return patterns.length
      ? (patterns.find(
          (p) =>
            date >= dateOnly(p.startsOn) &&
            date <= dateOnly(p.endsOn) &&
            p.daysOfWeek.includes(DAYS[weekday]),
        ) ?? null)
      : input.defaultMeetingTime;
  };
  // A dated meeting occupies the one date the calendar shows it on, from the
  // shared zone resolver with the calendar's type identity, pattern order,
  // Term zone, effective weekdays and saved-slot preference.
  const typeKeyOf = (typeId: string | null | undefined, versionId: string) =>
    typeId ?? `version:${versionId}`;
  const zonePatterns: ZonePattern[] = input.patterns.map((p, index) => ({
    id: p.id ?? String(index).padStart(8, "0"),
    typeKey: typeKeyOf(p.activityTypeId, p.activityTypeVersionId),
    daysOfWeek: p.daysOfWeek,
    startsOn: dateOnly(p.startsOn),
    endsOn: dateOnly(p.endsOn),
    timeZone: p.timeZone,
  }));
  // Types whose undated meetings Apply places with the preset get a pattern
  // for the preset zone, so their existing meetings resolve through it.
  const prospectiveVersions = new Set<string>();
  if (input.defaultMeetingTime) {
    const hasPattern = (version: string) => patternsFor(version).length > 0;
    const candidates = new Map<string, string | null | undefined>();
    for (const m of meetings) {
      if (
        m.termLearningModuleSequence !== null &&
        isUndatedMeeting({ delivered: m.deliveredRevisionId, planned: m }) &&
        !hasPattern(m.activityTypeVersionId)
      )
        candidates.set(m.activityTypeVersionId, m.activityTypeId);
    }
    const days = presetPatternDays(
      slots.map((s) => s.date),
      (date) => swapWeekday.get(date),
    );
    for (const [version, typeId] of candidates) {
      if (assumed && !assumed.has(version)) continue;
      prospectiveVersions.add(version);
      zonePatterns.push({
        id: input.presetPatternId?.(version) ?? `preset:${version}`,
        typeKey: typeKeyOf(typeId, version),
        daysOfWeek: days,
        startsOn: input.term ? dateOnly(input.term.startDate) : "0000-01-01",
        endsOn: input.term ? dateOnly(input.term.endDate) : "9999-12-31",
        timeZone: input.defaultMeetingTime.timeZone,
      });
    }
  }
  const termTimeZone = [...zonePatterns].sort(
    (a, b) => a.startsOn.localeCompare(b.startsOn) || a.id.localeCompare(b.id),
  )[0]?.timeZone ?? input.defaultMeetingTime?.timeZone ?? "UTC";
  // Monday-first, as resolveMeetingZone expects.
  const effectiveWeekdays = new Map(
    [...swapWeekday].map(([date, weekday]) => [date, (weekday + 6) % 7] as const),
  );
  const slotDateById = new Map(input.slots.map((s) => [s.id, s.date]));
  const occupiedDates = new Set<string>();
  const occupiedByType = new Map<string, Set<string>>();
  const reserveDate = (typeKey: string, date: string) => {
    occupiedDates.add(date);
    const dates = occupiedByType.get(typeKey) ?? new Set<string>();
    dates.add(date);
    occupiedByType.set(typeKey, dates);
  };
  for (const meeting of dated) {
    const slotDate = meeting.calendarSlotId
      ? (slotDateById.get(meeting.calendarSlotId) ?? null)
      : null;
    const startsAt = meeting.startsAt
      ? new Date(meeting.startsAt).toISOString()
      : null;
    const typeKey = typeKeyOf(meeting.activityTypeId, meeting.activityTypeVersionId);
    const { date } = resolveMeetingZone({
      typeKey,
      patterns: zonePatterns,
      termTimeZone,
      startsAt,
      date: slotDate,
      effectiveWeekdays,
      preferDate: slotDate,
    });
    if (date) reserveDate(typeKey, date);
  }
  const groups = new Map<string, Meeting[]>();
  for (const meeting of meetings.filter(
    (m) => isUndatedMeeting({ delivered: m.deliveredRevisionId, planned: m }),
  )) {
    if (meeting.termLearningModuleSequence === null) {
      unplacedMeetings.push({
        termActivityId: meeting.termActivityId,
        reason: "no_learning_module",
      });
    } else {
      const group = groups.get(meeting.activityTypeVersionId) ?? [];
      group.push(meeting);
      groups.set(meeting.activityTypeVersionId, group);
    }
  }
  let missingMeetingTime = false;
  for (const [type, group] of [...groups].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    group.sort(
      (a, b) =>
        a.termLearningModuleSequence! - b.termLearningModuleSequence! ||
        (a.ordinal ?? Infinity) - (b.ordinal ?? Infinity) ||
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
        a.termActivityId.localeCompare(b.termActivityId),
    );
    if (!patternsFor(type).length && !input.defaultMeetingTime) {
      missingMeetingTime = true;
      continue;
    }
    if (!patternsFor(type).length && assumed && !assumed.has(type)) {
      unplacedMeetings.push(...group.map((meeting) => ({
        termActivityId: meeting.termActivityId,
        reason: "no_slot_left" as const,
      })));
      continue;
    }
    const typeKey = typeKeyOf(group[0].activityTypeId, type);
    const eligible = slots.filter(
      (s) =>
        timeFor(type, s.date) &&
        s.date >= localDate(now, timeFor(type, s.date)!.timeZone)! &&
        !canceled(s.date, type) &&
        !occupiedByType.get(typeKey)?.has(s.date),
    );
    group.forEach((meeting, index) => {
      const slot = eligible[index];
      if (!slot) {
        unplacedMeetings.push({
          termActivityId: meeting.termActivityId,
          reason: "no_slot_left",
        });
        return;
      }
      const time = timeFor(type, slot.date)!;
      const startsAt = localInstant(
        slot.date,
        time.startTimeLocal,
        time.timeZone,
      );
      const endsAt = time.endTimeLocal
        ? localInstant(slot.date, time.endTimeLocal, time.timeZone)
        : meeting.defaultDurationMinutes === null
          ? null
          : new Date(
              startsAt.getTime() + meeting.defaultDurationMinutes * 60_000,
            );
      placements.push({
        termActivityId: meeting.termActivityId,
        expectedPlannedRevisionId: meeting.plannedRevisionId,
        calendarSlotId: slot.id,
        date: slot.date,
        startsAt,
        endsAt,
        timeZone: time.timeZone,
      });
      reserveDate(typeKey, slot.date);
    });
  }
  placements.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.startsAt.getTime() - b.startsAt.getTime() ||
      a.termActivityId.localeCompare(b.termActivityId),
  );
  return {
    placements,
    unplacedMeetings,
    emptySlots: slots
      .filter((s) => !occupiedDates.has(s.date) && !canceled(s.date, null))
      .map((s) => ({ calendarSlotId: s.id, date: s.date })),
    alreadyDatedCount: dated.length,
    missingMeetingTime,
    prospectiveVersions,
  };
}
