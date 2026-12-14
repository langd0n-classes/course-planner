// Shared calendar materialization for Term calendar preview and apply, and for
// Term creation from a named institution term. One set of matching rules keeps
// every preview identical to what apply writes.

export type CalendarSlotCandidate = {
  date: string;
  slotType: "class_day" | "holiday" | "finals" | "break_day";
  label: string | null;
  source: string;
  academicCalendarEventId: string | null;
  meetingRoleKeys: string[];
  meetingRoleLabels: string[];
  instructionalCapacity: "normal" | "reduced_engagement" | "recovery" | "assessment_period";
  capacitySource: "baseline" | "heuristic" | "instructor_override";
  capacityReason: string | null;
  provenance: Array<{
    source: "academic_calendar_event" | "instructor_override" | "meeting_role_pattern";
    referenceId: string | null;
    detail: string;
  }>;
};

export type CalendarConflict = {
  code: string;
  date: string | null;
  meetingRoleKey: string | null;
  message: string;
};

export type DayMapEvent = {
  id: string;
  eventType: string;
  startsOn: Date;
  endsOn: Date;
  label: string;
  effectiveWeekday?: number | null;
};

export type DayMapPeriod = {
  kind: "instructional" | "no_instruction" | "special_schedule";
  label: string;
  startsOn: Date;
  endsOn: Date;
};

export type DayMapPattern = {
  activityTypeVersionId: string;
  label?: string | null;
  daysOfWeek: string[];
  startsOn: string;
  endsOn: string;
};

export type TeachingDaySwap = {
  eventId: string;
  date: string;
  actualWeekday: number;
  effectiveWeekday: number;
  label: string;
};

/** A course exception that sets the final outcome of a swap date. */
export type SwapCourseOverride = { action: "add" | "replace"; label: string; movedTo: string | null };

export type SwapScheduleEffect = TeachingDaySwap & {
  meets: string[];
  skipped: string[];
  gained: string[];
  blockedBy: string | null;
  courseOverride: SwapCourseOverride | null;
};

export const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

export const DAY_INDEX: Record<string, number> = Object.fromEntries(
  WEEKDAY_NAMES.map((name, index) => [name, index]),
);

export function toIsoDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

export function fromIsoDate(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

export function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function eachDateInclusive(start: Date, end: Date) {
  const dates: Date[] = [];
  for (let current = new Date(start); current <= end; current = addDays(current, 1)) {
    dates.push(new Date(current));
  }
  return dates;
}

function mapEventTypeToSlotType(eventType: string): "holiday" | "break_day" | "finals" | null {
  switch (eventType) {
    case "holiday":
      return "holiday";
    case "break_day":
    case "reading_day":
      return "break_day";
    case "finals_start":
    case "finals_end":
      return "finals";
    default:
      return null;
  }
}

function mapPeriodToSlotType(period: Pick<DayMapPeriod, "kind">): "break_day" | "finals" | null {
  if (period.kind === "instructional") return null;
  if (period.kind === "special_schedule") return "finals";
  return "break_day";
}

/**
 * Teaching-day swaps: a date that follows another weekday's meeting pattern.
 * The map is keyed by the actual date; the value carries the effective weekday.
 */
export function collectTeachingDaySwaps(
  events: DayMapEvent[],
  range: { startDate: Date; endDate: Date },
): { swaps: Map<string, TeachingDaySwap>; conflicts: CalendarConflict[] } {
  const swaps = new Map<string, TeachingDaySwap>();
  const conflicts: CalendarConflict[] = [];
  for (const event of events) {
    if (event.eventType !== "teaching_day_swap") continue;
    const weekday = event.effectiveWeekday;
    if (weekday === null || weekday === undefined || weekday < 0 || weekday > 6) continue;
    const start = event.startsOn > range.startDate ? event.startsOn : range.startDate;
    const end = event.endsOn < range.endDate ? event.endsOn : range.endDate;
    for (const date of eachDateInclusive(start, end)) {
      const key = toIsoDate(date);
      const existing = swaps.get(key);
      if (existing && existing.effectiveWeekday !== weekday) {
        conflicts.push({
          code: "teaching_day_swap_conflict",
          date: key,
          meetingRoleKey: null,
          message: `Conflicting teaching-day swaps on ${key}`,
        });
        continue;
      }
      swaps.set(key, {
        eventId: event.id,
        date: key,
        actualWeekday: date.getUTCDay(),
        effectiveWeekday: weekday,
        label: event.label,
      });
    }
  }
  return { swaps, conflicts };
}

/** The weekday whose meeting patterns apply on `date`. */
export function effectiveWeekdayFor(date: Date, swaps: Map<string, TeachingDaySwap>) {
  return swaps.get(toIsoDate(date))?.effectiveWeekday ?? date.getUTCDay();
}

function patternMeetsOn(pattern: DayMapPattern, date: Date, weekday: number) {
  return (
    date >= fromIsoDate(pattern.startsOn) &&
    date <= fromIsoDate(pattern.endsOn) &&
    pattern.daysOfWeek.some((day) => DAY_INDEX[day.trim().toLowerCase()] === weekday)
  );
}

export function buildBaseCalendar(input: {
  startDate: Date;
  endDate: Date;
  events: DayMapEvent[];
  periods: DayMapPeriod[];
  patterns: DayMapPattern[];
}) {
  const { startDate, endDate, events, periods, patterns } = input;
  const dayMap = new Map<string, CalendarSlotCandidate>();
  const conflicts: CalendarConflict[] = [];

  for (const event of events) {
    const slotType = mapEventTypeToSlotType(event.eventType);
    if (!slotType) continue;
    for (const date of eachDateInclusive(
      event.startsOn > startDate ? event.startsOn : startDate,
      event.endsOn < endDate ? event.endsOn : endDate,
    )) {
      const key = toIsoDate(date);
      dayMap.set(key, {
        date: key,
        slotType,
        label: event.label,
        source: `academic_calendar_event:${event.eventType}`,
        academicCalendarEventId: event.id,
        meetingRoleKeys: [],
        meetingRoleLabels: [],
        instructionalCapacity: slotType === "finals" ? "assessment_period" : "normal",
        capacitySource: "baseline",
        capacityReason: null,
        provenance: [{ source: "academic_calendar_event", referenceId: event.id, detail: `${event.eventType}:${event.label}` }],
      });
    }
  }

  for (const period of periods) {
    const slotType = mapPeriodToSlotType(period);
    if (!slotType) continue;
    for (const date of eachDateInclusive(
      period.startsOn > startDate ? period.startsOn : startDate,
      period.endsOn < endDate ? period.endsOn : endDate,
    )) {
      const key = toIsoDate(date);
      if (!dayMap.has(key)) {
        dayMap.set(key, {
          date: key,
          slotType,
          label: period.label,
          source: `academic_calendar_period:${period.kind}`,
          academicCalendarEventId: null,
          meetingRoleKeys: [],
          meetingRoleLabels: [],
          instructionalCapacity: slotType === "finals" ? "assessment_period" : "normal",
          capacitySource: "baseline",
          capacityReason: null,
          provenance: [],
        });
      }
    }
  }

  const { swaps, conflicts: swapConflicts } = collectTeachingDaySwaps(events, { startDate, endDate });
  conflicts.push(...swapConflicts);

  for (const date of eachDateInclusive(startDate, endDate)) {
    const key = toIsoDate(date);
    const swap = swaps.get(key) ?? null;
    const weekday = swap?.effectiveWeekday ?? date.getUTCDay();
    const matchingPatterns = patterns.filter((pattern) => patternMeetsOn(pattern, date, weekday));
    if (matchingPatterns.length === 0) continue;
    const existing = dayMap.get(key);
    if (existing && existing.slotType !== "class_day") {
      conflicts.push({
        code: "meeting_day_blocked",
        date: key,
        meetingRoleKey: matchingPatterns[0]?.activityTypeVersionId ?? null,
        message: `Meeting pattern on ${key} is blocked by ${existing.slotType}`,
      });
      continue;
    }
    const meetingRoleKeys = matchingPatterns.map((pattern) => pattern.activityTypeVersionId);
    const meetingRoleLabels = matchingPatterns.map((pattern) => pattern.label ?? "Meeting");
    const classLabel =
      meetingRoleLabels.length === 1 ? `${meetingRoleLabels[0]} class day` : `${meetingRoleLabels.join(" / ")} class day`;
    dayMap.set(key, {
      date: key,
      slotType: "class_day",
      label: swap ? `${classLabel} (follows ${WEEKDAY_NAMES[swap.effectiveWeekday]} schedule)` : classLabel,
      source: `meeting_patterns:${meetingRoleKeys.join(",")}`,
      academicCalendarEventId: swap?.eventId ?? existing?.academicCalendarEventId ?? null,
      meetingRoleKeys,
      meetingRoleLabels,
      instructionalCapacity: "normal",
      capacitySource: "baseline",
      capacityReason: null,
      provenance: [
        ...meetingRoleKeys.map((referenceId, index) => ({
          source: "meeting_role_pattern" as const,
          referenceId,
          detail: `${meetingRoleLabels[index]}:${referenceId}`,
        })),
        ...(swap
          ? [{
              source: "academic_calendar_event" as const,
              referenceId: swap.eventId,
              detail: `teaching_day_swap:${swap.label}:${WEEKDAY_NAMES[swap.effectiveWeekday]}`,
            }]
          : []),
      ],
    });
  }

  return { dayMap, conflicts, swaps };
}

/** What each swap date gains or skips for the given course meeting patterns. */
export function describeSwapEffects(
  swaps: Map<string, TeachingDaySwap>,
  patterns: DayMapPattern[],
  blocked: Map<string, string>,
  overrides: Map<string, SwapCourseOverride> = new Map(),
): SwapScheduleEffect[] {
  return [...swaps.values()]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((swap) => {
      const date = fromIsoDate(swap.date);
      const label = (pattern: DayMapPattern) => pattern.label ?? "Meeting";
      const meets = patterns.filter((pattern) => patternMeetsOn(pattern, date, swap.effectiveWeekday));
      const usual = patterns.filter((pattern) => patternMeetsOn(pattern, date, swap.actualWeekday));
      return {
        ...swap,
        meets: meets.map(label),
        skipped: usual.filter((pattern) => !meets.includes(pattern)).map(label),
        gained: meets.filter((pattern) => !usual.includes(pattern)).map(label),
        blockedBy: blocked.get(swap.date) ?? null,
        courseOverride: overrides.get(swap.date) ?? null,
      };
    });
}
