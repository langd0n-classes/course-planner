// Rules shared by every write to the versioned institution calendar: the
// per-calendar lock, named-term validation, and publication of an immutable
// successor version. Find-or-create and version publication both call these,
// so the two write paths cannot disagree.

import { DomainInvariantError } from "./errors";
import { fromIsoDate, toIsoDate } from "./calendar-day-map";
import type { RedesignTx } from "./types";

/** Inclusive day count a Term may span. Matches the materialization limit. */
export const MAX_TERM_DAYS = 400;

export const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function normalizeTermName(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export function termKey(value: string) {
  return normalizeTermName(value).toLowerCase();
}

export function realDate(value: string, field: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || toIsoDate(fromIsoDate(value)) !== value) {
    throw new DomainInvariantError(`${field} must be a real calendar date`);
  }
  return value;
}

/** Serialize every write to one calendar's versions and named terms. */
export async function lockAcademicCalendar(tx: RedesignTx, academicCalendarId: string) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${academicCalendarId}, 1))`;
}

export type TermRange = { startsOn: string; endsOn: string };
export type TermHolidayDraft = { label: string; startsOn: string; endsOn: string };
export type TermSwapDraft = { date: string; effectiveWeekday: number; label?: string | null };

export type NamedTermDraft = {
  name: string;
  instructionalStart: string;
  instructionalEnd: string;
  finals?: TermRange | null;
  breaks?: TermHolidayDraft[];
  holidays?: TermHolidayDraft[];
  swaps?: TermSwapDraft[];
};

export type ValidatedNamedTerm = {
  name: string;
  instructionalStart: string;
  instructionalEnd: string;
  finals: TermRange | null;
  termEnd: string;
  breaks: TermHolidayDraft[];
  holidays: TermHolidayDraft[];
  swaps: Array<{ date: string; effectiveWeekday: number; label: string }>;
};

function validateRanges(
  kind: string,
  rows: TermHolidayDraft[] | undefined,
  window: { start: string; end: string },
) {
  return (rows ?? []).map((row) => {
    const label = (row.label ?? "").trim();
    if (!label) throw new DomainInvariantError(`${kind} label is required`);
    if (!row.startsOn || !row.endsOn) throw new DomainInvariantError(`${kind} "${label}" needs a start and an end date`);
    const startsOn = realDate(row.startsOn, `${kind} start`);
    const endsOn = realDate(row.endsOn, `${kind} end`);
    if (endsOn < startsOn) throw new DomainInvariantError(`${kind} end must be on or after the start`);
    if (startsOn < window.start || endsOn > window.end) {
      throw new DomainInvariantError(`${kind} "${label}" must fall within the term dates`);
    }
    return { label, startsOn, endsOn };
  });
}

/** Validate one named term and return its normalized form. */
export function validateNamedTerm(draft: NamedTermDraft): ValidatedNamedTerm {
  const name = normalizeTermName(draft.name ?? "");
  if (!name) throw new DomainInvariantError("Institution term name is required");
  if (!draft.instructionalStart || !draft.instructionalEnd) {
    throw new DomainInvariantError(`Institution term "${name}" needs instructional start and end dates`);
  }
  const start = realDate(draft.instructionalStart, "Instructional start");
  const end = realDate(draft.instructionalEnd, "Instructional end");
  if (end < start) throw new DomainInvariantError("Instructional end must be on or after the start");

  let finals: TermRange | null = null;
  if (draft.finals) {
    if (!draft.finals.startsOn || !draft.finals.endsOn) {
      throw new DomainInvariantError("Finals need both a start and an end date");
    }
    const finalsStart = realDate(draft.finals.startsOn, "Finals start");
    const finalsEnd = realDate(draft.finals.endsOn, "Finals end");
    if (finalsEnd < finalsStart) throw new DomainInvariantError("Finals end must be on or after the start");
    if (finalsStart <= end) throw new DomainInvariantError("Finals must start after the last instructional day");
    finals = { startsOn: finalsStart, endsOn: finalsEnd };
  }
  const termEnd = finals?.endsOn ?? end;
  const span = (fromIsoDate(termEnd).getTime() - fromIsoDate(start).getTime()) / 86_400_000 + 1;
  if (span > MAX_TERM_DAYS) {
    throw new DomainInvariantError(`A Term cannot be longer than ${MAX_TERM_DAYS} days`);
  }

  const window = { start, end: termEnd };
  const breaks = validateRanges("Break", draft.breaks, window);
  const holidays = validateRanges("Holiday", draft.holidays, window);
  const swapDates = new Set<string>();
  const swaps = (draft.swaps ?? []).map((swap) => {
    if (!swap.date) throw new DomainInvariantError("Teaching-day swap needs a date");
    const date = realDate(swap.date, "Teaching-day swap date");
    if (!Number.isInteger(swap.effectiveWeekday) || swap.effectiveWeekday < 0 || swap.effectiveWeekday > 6) {
      throw new DomainInvariantError("Teaching-day swap weekday must be 0 (Sunday) through 6 (Saturday)");
    }
    if (date < start || date > end) {
      throw new DomainInvariantError(`Teaching-day swap ${date} must fall within the instructional dates`);
    }
    if (swapDates.has(date)) throw new DomainInvariantError(`Teaching-day swap ${date} is listed twice`);
    swapDates.add(date);
    const label = swap.label?.trim() || `Follows ${WEEKDAY_LABELS[swap.effectiveWeekday]} schedule`;
    return { date, effectiveWeekday: swap.effectiveWeekday, label };
  });

  return { name, instructionalStart: start, instructionalEnd: end, finals, termEnd, breaks, holidays, swaps };
}

/** Reject two named terms whose windows overlap or that share a name. */
export function assertTermsDisjoint(terms: ValidatedNamedTerm[]) {
  const seen = new Set<string>();
  for (const term of terms) {
    const key = termKey(term.name);
    if (seen.has(key)) throw new DomainInvariantError(`Institution term "${term.name}" is listed twice`);
    seen.add(key);
  }
  const sorted = [...terms].sort((a, b) => a.instructionalStart.localeCompare(b.instructionalStart));
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const current = sorted[index]!;
    if (current.instructionalStart <= previous.termEnd) {
      throw new DomainInvariantError(
        `Term dates of "${current.name}" overlap the institution term "${previous.name}"`,
      );
    }
  }
}

export type VersionPeriodRow = {
  kind: "instructional" | "no_instruction" | "special_schedule";
  label: string;
  termName?: string | null;
  startsOn: Date;
  endsOn: Date;
};

export type VersionEventRow = {
  eventType: string;
  startsOn: Date;
  endsOn: Date;
  label: string;
  termName?: string | null;
  effectiveWeekday?: number | null;
  sourceUri?: string | null;
};

/**
 * Group the named rows of a version into terms, validate each one, and check
 * that the terms do not overlap. Throws on a row whose name has no
 * instructional period. Returns the normalized terms.
 */
export function validateVersionNamedTerms(periods: VersionPeriodRow[], events: VersionEventRow[]) {
  const groups = new Map<string, { periods: VersionPeriodRow[]; events: VersionEventRow[] }>();
  const group = (name: string) => {
    const key = termKey(name);
    let entry = groups.get(key);
    if (!entry) groups.set(key, (entry = { periods: [], events: [] }));
    return entry;
  };
  for (const period of periods) {
    if (period.termName === null || period.termName === undefined) continue;
    if (!normalizeTermName(period.termName)) throw new DomainInvariantError("Institution term name is required");
    group(period.termName).periods.push(period);
  }
  for (const event of events) {
    if (event.termName === null || event.termName === undefined) continue;
    if (!normalizeTermName(event.termName)) throw new DomainInvariantError("Institution term name is required");
    group(event.termName).events.push(event);
  }
  for (const event of events) {
    if (event.eventType === "teaching_day_swap" && !event.termName) {
      throw new DomainInvariantError("A teaching-day swap must belong to a named institution term");
    }
  }

  const terms: ValidatedNamedTerm[] = [];
  for (const [, entry] of groups) {
    const displayName = normalizeTermName(entry.periods[0]?.termName ?? entry.events[0]?.termName ?? "");
    const instructional = entry.periods.filter((period) => period.kind === "instructional");
    const finals = entry.periods.filter((period) => period.kind === "special_schedule");
    if (instructional.length !== 1) {
      throw new DomainInvariantError(`Institution term "${displayName}" needs exactly one instructional period`);
    }
    if (finals.length > 1) {
      throw new DomainInvariantError(`Institution term "${displayName}" has more than one finals period`);
    }
    const holidayEvents = entry.events.filter((event) => event.eventType === "holiday");
    const swapEvents = entry.events.filter((event) => event.eventType === "teaching_day_swap");
    const swapDays: TermSwapDraft[] = [];
    for (const event of swapEvents) {
      if (toIsoDate(event.startsOn) !== toIsoDate(event.endsOn)) {
        throw new DomainInvariantError("A teaching-day swap covers exactly one date");
      }
      swapDays.push({ date: toIsoDate(event.startsOn), effectiveWeekday: event.effectiveWeekday as number, label: event.label });
    }
    const asRange = (row: { label: string; startsOn: Date; endsOn: Date }) => ({
      label: row.label,
      startsOn: toIsoDate(row.startsOn),
      endsOn: toIsoDate(row.endsOn),
    });
    terms.push(
      validateNamedTerm({
        name: displayName,
        instructionalStart: toIsoDate(instructional[0]!.startsOn),
        instructionalEnd: toIsoDate(instructional[0]!.endsOn),
        finals: finals[0] ? { startsOn: toIsoDate(finals[0].startsOn), endsOn: toIsoDate(finals[0].endsOn) } : null,
        breaks: entry.periods.filter((period) => period.kind === "no_instruction").map(asRange),
        holidays: holidayEvents.map(asRange),
        swaps: swapDays,
      }),
    );
  }
  assertTermsDisjoint(terms);
  return terms;
}

/** Rows (periods and events) of one named term in a version, for carry-forward. */
export async function loadNamedTermRows(tx: RedesignTx, versionId: string) {
  const [periods, events] = await Promise.all([
    tx.academicCalendarPeriod.findMany({
      where: { academicCalendarVersionId: versionId, termName: { not: null } },
      orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    }),
    tx.academicCalendarEvent.findMany({
      where: { academicCalendarVersionId: versionId, termName: { not: null } },
      orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    }),
  ]);
  return { periods: periods as VersionPeriodRow[], events: events as VersionEventRow[] };
}

export type PublishVersionInput = {
  calendar: { id: string; name: string; academicYear: string; sourceUri: string | null };
  name?: string;
  academicYear?: string;
  sourceUri?: string | null;
  periods: VersionPeriodRow[];
  events: VersionEventRow[];
};

/**
 * Publish an immutable successor version and move the calendar's current
 * pointer to it. The caller holds the calendar lock and runs inside the one
 * transaction. Earlier versions keep every row, so Terms pinned to them read
 * the same data.
 */
export async function publishCalendarVersion(tx: RedesignTx, input: PublishVersionInput) {
  const { calendar } = input;
  const latest = await tx.academicCalendarVersion.findFirst({
    where: { academicCalendarId: calendar.id },
    orderBy: [{ version: "desc" }],
  });
  const versionNumber = (latest?.version ?? 0) + 1;
  const name = input.name ?? calendar.name;
  const academicYear = input.academicYear ?? calendar.academicYear;
  const sourceUri = input.sourceUri === undefined ? calendar.sourceUri : input.sourceUri;
  const version = await tx.academicCalendarVersion.create({
    data: {
      academicCalendarId: calendar.id,
      version: versionNumber,
      name,
      academicYear,
      sourceUri: sourceUri ?? null,
      publishedAt: new Date(),
    },
  });
  if (input.events.length > 0) {
    await tx.academicCalendarEvent.createMany({
      data: input.events.map((event) => ({
        academicCalendarId: calendar.id,
        academicCalendarVersionId: version.id,
        eventType: event.eventType as never,
        startsOn: event.startsOn,
        endsOn: event.endsOn,
        label: event.label,
        termName: event.termName ?? null,
        effectiveWeekday: event.effectiveWeekday ?? null,
        sourceUri: event.sourceUri ?? null,
      })),
    });
  }
  if (input.periods.length > 0) {
    await tx.academicCalendarPeriod.createMany({
      data: input.periods.map((period) => ({
        academicCalendarVersionId: version.id,
        kind: period.kind,
        label: period.label,
        termName: period.termName ?? null,
        startsOn: period.startsOn,
        endsOn: period.endsOn,
      })),
    });
  }
  await tx.academicCalendar.update({
    where: { id: calendar.id },
    data: {
      currentVersionId: version.id,
      version: versionNumber,
      name,
      academicYear,
      sourceUri: sourceUri ?? null,
      publishedAt: version.publishedAt,
    },
  });
  return version;
}
