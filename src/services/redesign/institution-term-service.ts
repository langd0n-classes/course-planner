// Named institution terms in the shared, versioned institution calendar.
//
// A named term is stored with the calendar version it was created in:
//   - an `instructional` period and an optional `special_schedule` (finals)
//     period, both tagged with `termName`;
//   - `holiday` and `teaching_day_swap` events tagged with `termName`.
// Every instructor with an active membership at the Institution can find or
// create terms; that is the same rule the calendar routes already apply.

import { DomainInvariantError, NotFoundError } from "./errors";
import { assertInstructorInstitution } from "./course-service";
import { fromIsoDate, toIsoDate } from "./calendar-day-map";
import {
  assertTermsDisjoint,
  lockAcademicCalendar,
  normalizeTermName,
  publishCalendarVersion,
  termKey,
  validateNamedTerm,
  type VersionEventRow,
  type VersionPeriodRow,
} from "./institution-term-rules";
import type { RedesignDb, RedesignTx } from "./types";

export { normalizeTermName };

export type InstitutionTermHoliday = { label: string; startsOn: string; endsOn: string };
export type InstitutionTermSwap = { date: string; effectiveWeekday: number; label?: string | null };

export type FindOrCreateInstitutionTermInput = {
  instructorId: string;
  academicCalendarId: string;
  name: string;
  instructionalStart: string;
  instructionalEnd: string;
  finals?: { startsOn: string; endsOn: string } | null;
  breaks?: InstitutionTermHoliday[];
  holidays?: InstitutionTermHoliday[];
  swaps?: InstitutionTermSwap[];
};

export type InstitutionTermSummary = {
  name: string;
  academicCalendarId: string;
  academicCalendarName: string;
  academicCalendarVersionId: string;
  version: number;
  academicYear: string;
  instructionalStart: string;
  instructionalEnd: string;
  finalsStart: string | null;
  finalsEnd: string | null;
  breaks: Array<{ id: string; label: string; startsOn: string; endsOn: string }>;
  holidays: Array<{ id: string; label: string; startsOn: string; endsOn: string }>;
  swaps: Array<{ id: string; date: string; effectiveWeekday: number; label: string }>;
};

type CalendarRow = { id: string; institutionId: string; name: string; academicYear: string; currentVersionId: string | null };

async function loadMemberCalendar(tx: RedesignTx, instructorId: string, academicCalendarId: string): Promise<CalendarRow> {
  const calendar = await tx.academicCalendar.findUnique({ where: { id: academicCalendarId } });
  if (!calendar) throw new NotFoundError("Academic Calendar not found");
  await assertInstructorInstitution(tx, instructorId, calendar.institutionId);
  return calendar;
}

async function summarizeTerms(
  tx: RedesignTx,
  calendar: CalendarRow,
  version: { id: string; version: number; academicYear: string },
): Promise<InstitutionTermSummary[]> {
  const [periods, events] = await Promise.all([
    tx.academicCalendarPeriod.findMany({
      where: { academicCalendarVersionId: version.id, termName: { not: null } },
      orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    }),
    tx.academicCalendarEvent.findMany({
      where: { academicCalendarVersionId: version.id, termName: { not: null } },
      orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    }),
  ]);
  const summaries: InstitutionTermSummary[] = [];
  for (const period of periods as Array<{ kind: string; termName: string; startsOn: Date; endsOn: Date }>) {
    if (period.kind !== "instructional") continue;
    const key = termKey(period.termName);
    const finals = (periods as typeof periods).find(
      (candidate: { kind: string; termName: string }) =>
        candidate.kind === "special_schedule" && termKey(candidate.termName) === key,
    );
    const owned = (events as Array<{
      id: string; eventType: string; termName: string; label: string; startsOn: Date; endsOn: Date; effectiveWeekday: number | null;
    }>).filter((event) => termKey(event.termName) === key);
    summaries.push({
      name: period.termName,
      academicCalendarId: calendar.id,
      academicCalendarName: calendar.name,
      academicCalendarVersionId: version.id,
      version: version.version,
      academicYear: version.academicYear,
      instructionalStart: toIsoDate(period.startsOn),
      instructionalEnd: toIsoDate(period.endsOn),
      finalsStart: finals ? toIsoDate(finals.startsOn) : null,
      finalsEnd: finals ? toIsoDate(finals.endsOn) : null,
      breaks: (periods as Array<{ id: string; kind: string; termName: string | null; label: string; startsOn: Date; endsOn: Date }>)
        .filter((candidate) => candidate.kind === "no_instruction" && candidate.termName && termKey(candidate.termName) === key)
        .map((candidate) => ({ id: candidate.id, label: candidate.label, startsOn: toIsoDate(candidate.startsOn), endsOn: toIsoDate(candidate.endsOn) })),
      holidays: owned
        .filter((event) => event.eventType === "holiday")
        .map((event) => ({ id: event.id, label: event.label, startsOn: toIsoDate(event.startsOn), endsOn: toIsoDate(event.endsOn) })),
      swaps: owned
        .filter((event) => event.eventType === "teaching_day_swap" && event.effectiveWeekday !== null)
        .map((event) => ({
          id: event.id,
          date: toIsoDate(event.startsOn),
          effectiveWeekday: event.effectiveWeekday as number,
          label: event.label,
        })),
    });
  }
  return summaries;
}

/** Terms stored in one calendar version (the current one by default). */
export async function loadInstitutionTerms(
  tx: RedesignTx,
  calendar: CalendarRow,
  versionId?: string | null,
): Promise<InstitutionTermSummary[]> {
  const id = versionId ?? calendar.currentVersionId;
  if (!id) return [];
  const version = await tx.academicCalendarVersion.findUnique({
    where: { id_academicCalendarId: { id, academicCalendarId: calendar.id } },
  });
  if (!version) throw new NotFoundError("Academic Calendar version not found");
  return summarizeTerms(tx, calendar, version);
}

export async function listInstitutionTerms(
  db: RedesignDb,
  instructorId: string,
  academicCalendarId: string,
  versionId?: string | null,
) {
  return db.$transaction(async (tx) => {
    const calendar = await loadMemberCalendar(tx, instructorId, academicCalendarId);
    return loadInstitutionTerms(tx, calendar, versionId);
  });
}

export async function findOrCreateInstitutionTerm(
  db: RedesignDb,
  input: FindOrCreateInstitutionTermInput,
): Promise<{ term: InstitutionTermSummary; created: boolean }> {
  const name = normalizeTermName(input.name);
  if (!name) throw new DomainInvariantError("Institution term name is required");

  return db.$transaction(async (tx) => {
    const calendar = await loadMemberCalendar(tx, input.instructorId, input.academicCalendarId);
    // The same lock serializes version publication, so a publish cannot race a create.
    await lockAcademicCalendar(tx, calendar.id);

    const fresh: CalendarRow = await tx.academicCalendar.findUniqueOrThrow({ where: { id: calendar.id } });
    const existingTerms = await loadInstitutionTerms(tx, fresh);
    const existing = existingTerms.find((term) => termKey(term.name) === termKey(name));
    if (existing) return { term: existing, created: false };

    const draft = validateNamedTerm({
      name,
      instructionalStart: input.instructionalStart,
      instructionalEnd: input.instructionalEnd,
      finals: input.finals,
      breaks: input.breaks,
      holidays: input.holidays,
      swaps: input.swaps,
    });
    assertTermsDisjoint([
      ...existingTerms.map((term) => ({
        name: term.name,
        instructionalStart: term.instructionalStart,
        instructionalEnd: term.instructionalEnd,
        finals: null,
        termEnd: term.finalsEnd ?? term.instructionalEnd,
        breaks: [],
        holidays: [],
        swaps: [],
      })),
      draft,
    ]);

    // Rows for the new term.
    const newPeriods: VersionPeriodRow[] = [
      { kind: "instructional", label: draft.name, termName: draft.name, startsOn: fromIsoDate(draft.instructionalStart), endsOn: fromIsoDate(draft.instructionalEnd) },
    ];
    if (draft.finals) {
      newPeriods.push({ kind: "special_schedule", label: `${draft.name} finals`, termName: draft.name, startsOn: fromIsoDate(draft.finals.startsOn), endsOn: fromIsoDate(draft.finals.endsOn) });
    }
    for (const row of draft.breaks) {
      newPeriods.push({ kind: "no_instruction", label: row.label, termName: draft.name, startsOn: fromIsoDate(row.startsOn), endsOn: fromIsoDate(row.endsOn) });
    }
    const newEvents: VersionEventRow[] = [
      ...draft.holidays.map((row) => ({ eventType: "holiday", label: row.label, termName: draft.name, startsOn: fromIsoDate(row.startsOn), endsOn: fromIsoDate(row.endsOn), effectiveWeekday: null })),
      ...draft.swaps.map((swap) => ({ eventType: "teaching_day_swap", label: swap.label, termName: draft.name, startsOn: fromIsoDate(swap.date), endsOn: fromIsoDate(swap.date), effectiveWeekday: swap.effectiveWeekday })),
    ];

    // A published version never changes: copy its rows into a successor, add
    // the new term there, and move the current pointer in this transaction.
    // Terms pinned to the earlier version keep reading the earlier rows.
    let copiedPeriods: VersionPeriodRow[] = [];
    let copiedEvents: VersionEventRow[] = [];
    if (fresh.currentVersionId) {
      [copiedPeriods, copiedEvents] = await Promise.all([
        tx.academicCalendarPeriod.findMany({
          where: { academicCalendarVersionId: fresh.currentVersionId },
          orderBy: [{ startsOn: "asc" }, { id: "asc" }],
        }),
        tx.academicCalendarEvent.findMany({
          where: { academicCalendarVersionId: fresh.currentVersionId },
          orderBy: [{ startsOn: "asc" }, { id: "asc" }],
        }),
      ]);
    }
    const current = fresh.currentVersionId
      ? await tx.academicCalendarVersion.findUniqueOrThrow({ where: { id: fresh.currentVersionId } })
      : null;
    const version = await publishCalendarVersion(tx, {
      calendar: { ...fresh, sourceUri: current?.sourceUri ?? null },
      name: current?.name,
      academicYear: current?.academicYear,
      sourceUri: current?.sourceUri ?? null,
      periods: [...copiedPeriods, ...newPeriods],
      events: [...copiedEvents, ...newEvents],
    });

    const created = (await loadInstitutionTerms(tx, { ...fresh, currentVersionId: version.id }, version.id))
      .find((term) => termKey(term.name) === termKey(name));
    if (!created) throw new DomainInvariantError("Institution term was not stored");
    return { term: created, created: true };
  });
}

/**
 * The saved source of a Term's dates: its named institution term as stored in
 * the calendar version the Term is pinned to. Null for saved-dates Terms.
 */
export async function loadTermCalendarSource(
  tx: RedesignTx,
  term: { academicCalendarId: string; academicCalendarVersionId?: string | null; institutionTermName?: string | null },
): Promise<InstitutionTermSummary | null> {
  if (!term.institutionTermName || !term.academicCalendarVersionId) return null;
  const calendar = await tx.academicCalendar.findUnique({ where: { id: term.academicCalendarId } });
  if (!calendar) return null;
  const terms = await loadInstitutionTerms(tx, calendar, term.academicCalendarVersionId);
  return terms.find((candidate) => termKey(candidate.name) === termKey(term.institutionTermName as string)) ?? null;
}
