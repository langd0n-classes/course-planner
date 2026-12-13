// One rule for the zone a meeting's clock is read in. The editor, the calendar
// display, and the server's revision persistence all call it, so a meeting
// lands on the same local date everywhere.
//
// A Term can hold several patterns for one Activity Type, with different
// zones and date ranges. The pattern that governs a meeting is the one whose
// date range holds the meeting's local date and whose weekdays include it.
// When no pattern fits (a meeting moved to a day the pattern skips), the
// fallback is the first pattern of the same type, then the Term's zone.

export type ZonePattern = {
  /** Activity Type identity, stable across versions. */
  typeKey: string;
  daysOfWeek: readonly string[];
  startsOn: string;
  endsOn: string;
  timeZone: string;
  id: string;
};

export type MeetingZoneSource = "pattern" | "type_fallback" | "term_fallback";

export type MeetingZone = { timeZone: string; date: string | null; source: MeetingZoneSource };

const DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function weekdayOf(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
}

function dateIn(instant: string, zone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(instant));
    const get = (type: string) => parts.find((part) => part.type === type)?.value;
    const year = get("year");
    const month = get("month");
    const day = get("day");
    return year && month && day ? `${year}-${month}-${day}` : null;
  } catch {
    return null;
  }
}

/** Monday-first weekday index (Mon=0 … Sun=6) by local date, for dates that follow another weekday's schedule. */
export type EffectiveWeekdays = ReadonlyMap<string, number>;

function fits(pattern: ZonePattern, date: string, effectiveWeekdays?: EffectiveWeekdays): boolean {
  if (date < pattern.startsOn || date > pattern.endsOn) return false;
  const days = pattern.daysOfWeek.map((name) => DAY_NAMES.indexOf(name.trim().toLowerCase().slice(0, 3)));
  return days.includes(effectiveWeekdays?.get(date) ?? weekdayOf(date));
}

/**
 * Resolves the zone of a meeting of one Activity Type. Give the instant the
 * meeting starts, or only its local date when it has no start time.
 */
export function resolveMeetingZone(args: {
  typeKey: string | null;
  patterns: readonly ZonePattern[];
  termTimeZone: string;
  startsAt?: string | null;
  date?: string | null;
  /** A teaching-day swap date follows another weekday's patterns; the meeting keeps its actual date. */
  effectiveWeekdays?: EffectiveWeekdays;
  /**
   * The date the meeting is already stored on or the editor chose. When the
   * instant fits several patterns whose zones give different dates, the
   * pattern that gives this date wins; otherwise the first fitting one does.
   */
  preferDate?: string | null;
}): MeetingZone {
  const ordered = args.patterns
    .filter((pattern) => args.typeKey !== null && pattern.typeKey === args.typeKey)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.id.localeCompare(b.id));
  const fitting: MeetingZone[] = [];
  for (const pattern of ordered) {
    const date = args.startsAt ? dateIn(args.startsAt, pattern.timeZone) : (args.date ?? null);
    if (date && fits(pattern, date, args.effectiveWeekdays)) fitting.push({ timeZone: pattern.timeZone, date, source: "pattern" });
  }
  if (fitting.length > 0) {
    return (args.preferDate ? fitting.find((zone) => zone.date === args.preferDate) : undefined) ?? fitting[0]!;
  }
  const first = ordered[0];
  if (first && dateIn("2000-01-01T00:00:00Z", first.timeZone)) {
    const date = args.startsAt ? dateIn(args.startsAt, first.timeZone) : (args.date ?? null);
    return { timeZone: first.timeZone, date, source: "type_fallback" };
  }
  const date = args.startsAt ? dateIn(args.startsAt, args.termTimeZone) : (args.date ?? null);
  return { timeZone: args.termTimeZone, date, source: "term_fallback" };
}
