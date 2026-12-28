import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type {
  CalendarSlotDto, TermCalendarExceptionApplyRequest, TermCalendarExceptionApplyResponse,
  TermCalendarExceptionDto, TermCalendarExceptionOccurrence, TermCalendarExceptionPreviewRequest,
  TermCalendarExceptionPreviewResponse,
} from "@/lib/redesign-contract";
import {
  toCalendarSlotDto, toTermActivityDto, toTermActivityRevisionDto, toTermCalendarExceptionDto,
  toTermMeetingPatternDto,
} from "@/lib/redesign-serializers";
import { buildTermCalendarModel, type TermCalendarInput, type TermCalendarModel } from "@/lib/term-calendar";
import { applyCalendarExceptionToSlot, exceptionDates, exceptionScheduleProvenance, type ExceptionSlotFields } from "@/lib/term-calendar-exceptions";
import { localDate } from "@/lib/term-revision-rules";
import { hashPreview } from "./academic-calendar-service";
import { buildBaseCalendar, fromIsoDate, toIsoDate } from "./calendar-day-map";
import { ConcurrencyConflictError, DomainInvariantError, NotFoundError } from "./errors";
import { getOwnedTermForInstructor, lockTermRow } from "./ownership-service";
import { revisionInclude } from "./term-activity-service";
import { calendarChangeAffects } from "./term-affects-service";
import { loadTermTeachingDaySwaps } from "./term-swaps";
import type { RedesignDb, RedesignTx } from "./types";

type Term = Awaited<ReturnType<typeof getOwnedTermForInstructor>>;
type ExceptionRow = Parameters<typeof toTermCalendarExceptionDto>[0] & { createdAt: Date; updatedAt: Date };
type SlotRow = Parameters<typeof toCalendarSlotDto>[0];
type PatternRow = Parameters<typeof toTermMeetingPatternDto>[0];
type ActivityRow = Parameters<typeof toTermActivityDto>[0] & {
  plannedRevision: Parameters<typeof toTermActivityRevisionDto>[0] | null;
  deliveredRevision: Parameters<typeof toTermActivityRevisionDto>[0] | null;
};
type Input = TermCalendarExceptionPreviewRequest & { termId: string; instructorId: string; now?: () => Date };

const proposalId = "new-exception";

function slotFields(slot: ExceptionSlotFields): ExceptionSlotFields {
  return {
    academicCalendarEventId: slot.academicCalendarEventId,
    slotType: slot.slotType,
    label: slot.label,
    source: slot.source,
    instructionalCapacity: slot.instructionalCapacity,
    capacitySource: slot.capacitySource,
    capacityReason: slot.capacityReason,
  };
}

function sortExceptions(exceptions: ExceptionRow[]) {
  return exceptions.sort((a, b) =>
    (a.targetDate?.getTime() ?? Infinity) - (b.targetDate?.getTime() ?? Infinity) ||
    (a.startsAt?.getTime() ?? Infinity) - (b.startsAt?.getTime() ?? Infinity) ||
    a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
}

function datesFor(exception: TermCalendarExceptionDto, slotsById: Map<string, CalendarSlotDto>, timeZone: string) {
  const slotDate = slotsById.get(exception.calendarSlotId ?? "")?.date ?? null;
  const zone = exceptionScheduleProvenance(exception.provenance)?.timeZone ?? timeZone;
  return { ...exceptionDates(exception, slotDate, zone), slotDate, zone };
}

async function getInstitutionSlots(tx: RedesignTx, term: Term, patterns: PatternRow[]) {
  if (!term.academicCalendarVersionId) return new Map<string, ExceptionSlotFields>();
  const where = {
    academicCalendarVersionId: term.academicCalendarVersionId,
    startsOn: { lte: term.endDate }, endsOn: { gte: term.startDate },
  };
  const [events, periods] = await Promise.all([
    tx.academicCalendarEvent.findMany({
      where: { ...where, academicCalendarId: term.academicCalendarId },
      orderBy: [{ startsOn: "asc" }, { endsOn: "asc" }, { id: "asc" }],
    }),
    tx.academicCalendarPeriod.findMany({ where, orderBy: [{ startsOn: "asc" }, { endsOn: "asc" }, { id: "asc" }] }),
  ]);
  return buildBaseCalendar({
    startDate: term.startDate, endDate: term.endDate, events, periods,
    patterns: patterns.map((pattern) => ({
      ...pattern, label: pattern.label ?? "Meeting", startsOn: toIsoDate(pattern.startsOn), endsOn: toIsoDate(pattern.endsOn),
    })),
  }).dayMap;
}

function classDayImpact(
  before: Array<CalendarSlotDto>,
  after: Array<CalendarSlotDto>,
  changedDates: string[],
): TermCalendarExceptionPreviewResponse["classDays"] {
  const beforeByDate = new Map(before.map((slot) => [slot.date, slot]));
  const afterByDate = new Map(after.map((slot) => [slot.date, slot]));
  return changedDates.flatMap((date) => {
    const prior = beforeByDate.get(date);
    const next = afterByDate.get(date);
    if (prior?.slotType === next?.slotType && prior?.label === next?.label) return [];
    return [{ date, before: prior?.slotType ?? null, after: next?.slotType ?? null, label: next?.label ?? prior?.label ?? null }];
  });
}

type MeetingOccurrence = TermCalendarExceptionOccurrence & { label: string; cancelled: boolean };

function meetingImpact(
  before: TermCalendarModel, after: TermCalendarModel,
  previous: TermCalendarExceptionDto | null, proposed: TermCalendarExceptionDto | null,
  slotsById: Map<string, CalendarSlotDto>, timeZone: string,
): TermCalendarExceptionPreviewResponse["meetings"] {
  function occurrences(model: TermCalendarModel, exception: TermCalendarExceptionDto | null) {
    const rows = new Map<string, MeetingOccurrence>(model.meetings.map((meeting) => [meeting.key, {
      date: meeting.date, startsAt: meeting.startsAt, endsAt: meeting.endsAt,
      label: meeting.title, cancelled: meeting.state === "cancelled",
    }]));
    // An additional expected meeting can be recorded before a Term Activity is assigned.
    if (exception?.action === "add") {
      const { target } = datesFor(exception, slotsById, timeZone);
      if (target) rows.set(`exception:${exception.id}`, {
        date: target, startsAt: exception.startsAt, endsAt: exception.endsAt,
        label: exception.label ?? "Added meeting", cancelled: false,
      });
    }
    for (const gap of model.gaps) {
      if (gap.key.startsWith("gap:exception:")) {
        if (exception?.action === "replace" && gap.key === `gap:exception:${exception.id}`) {
          rows.set(gap.key, {
            date: gap.date, startsAt: exception.startsAt, endsAt: exception.endsAt,
            label: gap.typeLabel, cancelled: false,
          });
        }
        continue;
      }
      if (exception?.action === "add" && !exceptionScheduleProvenance(exception.provenance) &&
          gap.date === datesFor(exception, slotsById, timeZone).target &&
          gap.typeKey === (exception.activityTypeId ?? exception.activityTypeVersionId)) continue;
      rows.set(gap.key, { date: gap.date, startsAt: null, endsAt: null, label: gap.typeLabel, cancelled: false });
    }
    for (const entries of model.entriesByDate.values()) {
      for (const entry of entries) {
        if (entry.kind !== "cancelled_occurrence") continue;
        rows.set(entry.key.replace(/^cancelled:/, "gap:"), {
          date: entry.date, startsAt: null, endsAt: null, label: entry.typeLabel, cancelled: true,
        });
      }
    }
    return rows;
  }

  const from = occurrences(before, previous);
  const to = occurrences(after, proposed);
  const rule = proposed ?? previous;
  if (rule?.action === "replace") {
    const { source } = datesFor(rule, slotsById, timeZone);
    const key = `gap:exception:${rule.id}`;
    // An unassigned occurrence keeps its identity as a replacement is edited.
    // Pair it with the original opening when a replacement is added or removed.
    const withoutReplacement = from.has(key) ? to : from;
    const originalModel = from.has(key) ? after : before;
    const original = originalModel.gaps.find((gap) =>
      !gap.key.startsWith("gap:exception:") && gap.date === source &&
      (!rule.activityTypeVersionId || gap.typeKey === (rule.activityTypeId ?? rule.activityTypeVersionId)),
    );
    const originalOccurrence = original && withoutReplacement.get(original.key);
    if (original && originalOccurrence && from.has(key) !== to.has(key)) {
      withoutReplacement.delete(original.key);
      withoutReplacement.set(key, originalOccurrence);
    }
  }
  return [...new Set([...from.keys(), ...to.keys()])].flatMap((id) => {
    const prior = from.get(id);
    const next = to.get(id);
    if (hashPreview(prior ?? null) === hashPreview(next ?? null)) return [];
    const occurrence = (row: MeetingOccurrence | undefined) => row
      ? { date: row.date, startsAt: row.startsAt, endsAt: row.endsAt }
      : null;
    const action = next?.cancelled && !prior?.cancelled ? "cancelled"
      : prior?.cancelled && next && !next.cancelled ? "restored"
        : !prior ? "added"
          : !next ? (proposed?.action === "cancel" ? "cancelled" : "removed")
            : prior.date !== next.date || prior.startsAt !== next.startsAt || prior.endsAt !== next.endsAt ? "moved"
              : "updated";
    return [{ label: next?.label ?? prior!.label, action, before: occurrence(prior), after: occurrence(next) }];
  });
}

function milestoneImpact(before: TermCalendarModel, after: TermCalendarModel, input: TermCalendarInput) {
  function rows(model: TermCalendarModel) {
    return new Map([...model.entriesByDate.values()].flatMap((entries) => entries.flatMap((entry) =>
      entry.kind === "milestone" ? [[entry.key, entry] as const] : [],
    )));
  }
  const from = rows(before);
  const to = rows(after);
  return [...new Set([...from.keys(), ...to.keys()])].flatMap((key) => {
    const prior = from.get(key);
    const next = to.get(key);
    if (prior?.occursAt === next?.occursAt) return [];
    const entry = (next ?? prior)!;
    const revisions = input.revisionsByTermActivityId[entry.activity.id];
    const revision = revisions.delivered ?? revisions.planned;
    return [{
      label: entry.label, activityTitle: revision?.title ?? entry.activity.adoptedLabel,
      before: prior?.occursAt ?? null, after: next?.occursAt ?? null,
      timeZone: revision?.milestones[entry.milestoneIndex]?.timeZone ?? input.timeZone,
    }];
  });
}

function buildSlotPlan(args: {
  dates: string[];
  baseline: Record<string, ExceptionSlotFields | null>;
  slots: CalendarSlotDto[];
  rules: TermCalendarExceptionDto[];
  timeZone: string;
  termId: string;
  references: Set<string>;
  swaps: TermCalendarInput["teachingDaySwaps"];
}) {
  const { dates, baseline, slots, rules, timeZone, termId, references, swaps } = args;
  const byId = new Map(slots.map((slot) => [slot.id, slot]));
  const byDate = new Map(slots.map((slot) => [slot.date, slot]));
  const writes = new Map<string, ExceptionSlotFields | null>();
  for (const date of dates) {
    const current = byDate.get(date);
    let next = baseline[date];
    const swap = swaps?.find((swap) => swap.actualDate === date);
    for (const rule of rules) {
      const { source, target } = datesFor(rule, byId, timeZone);
      next = applyCalendarExceptionToSlot(next, rule, { date, source, target, swapEventId: swap?.sourceEventId ?? null });
    }
    if (!next && current && references.has(current.id)) {
      // Removing the last exception on a date keeps a referenceable container
      // for historical revisions, while removing its instructional capacity.
      next = { ...slotFields(current), slotType: "break_day", label: "No scheduled class", source: "term_calendar_exception:retained" };
    }
    if (next && current?.capacitySource === "instructor_override") next = {
      ...next, capacitySource: current.capacitySource, instructionalCapacity: current.instructionalCapacity, capacityReason: current.capacityReason,
    };
    if (hashPreview(current ? slotFields(current) : null) === hashPreview(next)) continue;
    writes.set(date, next);
    if (!next) {
      byDate.delete(date);
      continue;
    }
    byDate.set(date, {
      ...next, termId, date, id: current?.id ?? `preview-slot:${date}`,
      effectiveWeekday: swap?.effectiveWeekday ?? fromIsoDate(date).getUTCDay(),
      teachingDaySwap: swap ?? null,
    });
  }
  return { writes, proposedSlots: [...byDate.values()] };
}

async function computePreview(tx: RedesignTx, input: Input, applying: boolean) {
  const { termId, instructorId, change } = input;
  const term = await getOwnedTermForInstructor(tx, instructorId, termId);
  if (term.status === "closed") {
    if (applying) throw new ConcurrencyConflictError("The Term closed after preview.");
    throw new DomainInvariantError("Closed Terms are read-only");
  }
  const [stored, slotRows, patternRows, activityRows, swaps]: [ExceptionRow[], SlotRow[], PatternRow[], ActivityRow[], Awaited<ReturnType<typeof loadTermTeachingDaySwaps>>] = await Promise.all([
    tx.termCalendarException.findMany({ where: { termId }, include: { activityTypeVersion: { select: { activityTypeId: true } } } }),
    tx.calendarSlot.findMany({
      where: { termId }, orderBy: [{ date: "asc" }, { id: "asc" }],
      include: { academicCalendarEvent: { select: { id: true, eventType: true, label: true, effectiveWeekday: true } } },
    }),
    tx.termMeetingPattern.findMany({
      where: { termId }, orderBy: [{ startsOn: "asc" }, { id: "asc" }],
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
    }),
    tx.termActivity.findMany({
      where: { termId, archivedAt: null }, orderBy: { id: "asc" },
      include: {
        activityTypeVersion: { select: { activityTypeId: true } },
        plannedRevision: { include: revisionInclude }, deliveredRevision: { include: revisionInclude },
      },
    }),
    loadTermTeachingDaySwaps(tx, term),
  ]);
  sortExceptions(stored);
  const slots = slotRows.map(toCalendarSlotDto);
  const slotsById = new Map(slots.map((slot) => [slot.id, slot]));
  const slotsByDate = new Map(slots.map((slot) => [slot.date, slot]));
  const institutionZone = !patternRows.length && term.institutionId
    ? await tx.institution.findUnique({ where: { id: term.institutionId }, select: { timeZone: true } })
    : null;
  const timeZone = patternRows[0]?.timeZone ?? institutionZone?.timeZone ?? "UTC";
  const now = (input.now ?? (() => new Date()))();
  const today = localDate(now, timeZone)!;
  const existing = change.operation === "create" ? null : stored.find((exception) => exception.id === change.exceptionId);
  if (change.operation !== "create" && !existing) {
    if (applying) throw new ConcurrencyConflictError("The calendar exception changed. Preview the change again.");
    throw new NotFoundError("Term calendar exception not found");
  }
  const previous = existing ? toTermCalendarExceptionDto(existing) : null;
  const storedProvenance = existing?.provenance;
  const customProvenance = storedProvenance && typeof storedProvenance === "object" && !Array.isArray(storedProvenance)
    ? Object.fromEntries(Object.entries(storedProvenance).filter(([key]) => key !== "termCalendarExceptionPreview"))
    : storedProvenance;
  let proposedRow: ExceptionRow | null = null;
  if (change.operation !== "delete") {
    const fields = change.fields;
    if (fields.calendarSlotId && !slotsById.has(fields.calendarSlotId)) {
      if (applying) throw new ConcurrencyConflictError("The calendar slot changed. Preview the change again.");
      throw new NotFoundError("Calendar slot not found");
    }
    const type = fields.activityTypeVersionId ? await tx.activityTypeVersion.findUnique({
      where: { id: fields.activityTypeVersionId },
      include: { activityType: { select: { instructorId: true, behaviorFamily: true } } },
    }) : null;
    if (fields.activityTypeVersionId && type?.activityType.instructorId !== instructorId) {
      throw new NotFoundError("Activity Type version not found");
    }
    if (fields.action === "add" && type?.activityType.behaviorFamily !== "meeting") {
      throw new DomainInvariantError("An added meeting needs a meeting Activity Type");
    }
    const startsAt = fields.startsAt ? new Date(fields.startsAt) : null;
    const endsAt = fields.endsAt ? new Date(fields.endsAt) : null;
    if (startsAt && endsAt && endsAt <= startsAt) throw new DomainInvariantError("The end must be after the start");
    proposedRow = {
      id: existing?.id ?? proposalId, termId, action: fields.action,
      createdAt: existing?.createdAt ?? new Date(Math.max(now.getTime(), ...stored.map((row) => row.createdAt.getTime() + 1))),
      updatedAt: now, calendarSlotId: fields.calendarSlotId ?? null,
      activityTypeVersionId: fields.activityTypeVersionId ?? null, activityTypeVersion: type,
      targetDate: fields.targetDate ? fromIsoDate(fields.targetDate) : null, startsAt, endsAt,
      label: fields.label ?? null, reason: fields.reason ?? null,
      provenance: fields.provenance ?? customProvenance ?? null,
    };
  }
  const affected = new Set<string>();
  const pastCandidates = new Set<string>();
  const noteDate = (date: string | null, zone: string) => {
    if (date && date < localDate(now, zone)!) pastCandidates.add(date);
  };
  for (const rule of [previous, proposedRow && toTermCalendarExceptionDto(proposedRow)]) {
    if (!rule) continue;
    const { source, target, slotDate, zone } = datesFor(rule, slotsById, timeZone);
    for (const date of [source, target]) if (date) affected.add(date);
    for (const date of [source, target, slotDate, localDate(rule.startsAt, zone), localDate(rule.endsAt, zone)]) noteDate(date, zone);
  }
  const dates = [...affected].sort();
  const institution = await getInstitutionSlots(tx, term, patternRows);
  const baseline = Object.fromEntries(dates.map((date) => {
    const slot = slotsByDate.get(date);
    if (slot && !slot.source?.startsWith("term_calendar_exception:")) return [date, slotFields(slot)];
    if (term.academicCalendarVersionId) {
      const base = institution.get(date);
      return [date, base ? slotFields(base) : null];
    }
    for (const row of stored) {
      const prior = exceptionScheduleProvenance(row.provenance)?.baseSlots;
      if (prior && date in prior) return [date, prior[date]];
    }
    return [date, null];
  }));
  if (proposedRow && change.operation !== "delete") {
    const details = datesFor(toTermCalendarExceptionDto(proposedRow), slotsById, timeZone);
    const baseSlots = Object.fromEntries([details.source, details.target].flatMap((date) =>
      date ? [[date, baseline[date]]] : [],
    ));
    const provenance = proposedRow.provenance;
    proposedRow.provenance = {
      ...(provenance && typeof provenance === "object" && !Array.isArray(provenance) ? provenance : { original: provenance }),
      termCalendarExceptionPreview: { version: 1, baseSlots, timeZone },
    };
  }
  const nextRows = sortExceptions([
    ...stored.filter((row) => row.id !== existing?.id),
    ...(proposedRow ? [proposedRow] : []),
  ]);
  const afterExceptions = nextRows.map(toTermCalendarExceptionDto);
  const teachingDaySwaps = [...swaps.values()].map((swap) => ({
    sourceEventId: swap.eventId, actualDate: swap.date, actualWeekday: swap.actualWeekday,
    effectiveWeekday: swap.effectiveWeekday, label: swap.label,
  }));
  const referencedSlotIds = dates.map((date) => slotsByDate.get(date)?.id).filter((id): id is string => Boolean(id));
  const [revisions, sessions]: [{ calendarSlotId: string }[], { calendarSlotId: string }[]] = referencedSlotIds.length
    ? await Promise.all([
      tx.termMeetingActivityRevision.findMany({ where: { calendarSlotId: { in: referencedSlotIds } }, select: { calendarSlotId: true }, distinct: ["calendarSlotId"] }),
      tx.session.findMany({ where: { calendarSlotId: { in: referencedSlotIds } }, select: { calendarSlotId: true }, distinct: ["calendarSlotId"] }),
    ])
    : [[], []];
  const references = new Set([...revisions, ...sessions].map((row) => row.calendarSlotId));
  for (const rule of afterExceptions) if (rule.calendarSlotId) references.add(rule.calendarSlotId);
  const { writes, proposedSlots } = buildSlotPlan({
    dates, baseline, slots,
    rules: afterExceptions.filter((rule) => exceptionScheduleProvenance(rule.provenance) ||
      slots.some((slot) => slot.source?.endsWith(`:${rule.id}`) && slot.source.startsWith("term_calendar_exception:"))),
    timeZone, termId, references, swaps: teachingDaySwaps,
  });
  const modelInput: TermCalendarInput = {
    today, timeZone, termStart: toIsoDate(term.startDate), termEnd: toIsoDate(term.endDate),
    calendarSlots: slots, exceptions: stored.map(toTermCalendarExceptionDto),
    termActivities: activityRows.map(toTermActivityDto), teachingDaySwaps,
    meetingPatterns: patternRows.map(toTermMeetingPatternDto),
    revisionsByTermActivityId: Object.fromEntries(activityRows.map((row) => [row.id, {
      planned: row.plannedRevision ? toTermActivityRevisionDto(row.plannedRevision) : null,
      delivered: row.deliveredRevision ? toTermActivityRevisionDto(row.deliveredRevision) : null,
    }])),
  };
  const before = buildTermCalendarModel(modelInput);
  const after = buildTermCalendarModel({ ...modelInput, calendarSlots: proposedSlots, exceptions: afterExceptions });
  const proposed = proposedRow && toTermCalendarExceptionDto(proposedRow);
  const meetings = meetingImpact(before, after, previous, proposed, slotsById, timeZone);
  const affectedMeetingRules = [previous, proposed].flatMap((rule) => {
    if (!rule || rule.action === "add") return [];
    const { source } = datesFor(rule, slotsById, timeZone);
    return [{ source, typeKey: rule.activityTypeId ?? rule.activityTypeVersionId }];
  });
  const deliveredMeetings = before.meetings.flatMap(({ state, date, typeKey, title, startsAt, endsAt }) => (
    state === "delivered" && affectedMeetingRules.some((rule) =>
      rule.source === date && (rule.typeKey === null || rule.typeKey === typeKey),
    ) ? [{ label: title, date, startsAt, endsAt }] : []
  ));
  const milestones = milestoneImpact(before, after, modelInput);
  const affects = await calendarChangeAffects(
    tx, term,
    { calendar: before, revisionsByTermActivityId: modelInput.revisionsByTermActivityId, calendarSlots: slots },
    { calendar: after, revisionsByTermActivityId: modelInput.revisionsByTermActivityId, calendarSlots: proposedSlots },
    modelInput,
  );
  const classDays = classDayImpact(slots, proposedSlots, dates);
  for (const { before, after } of meetings) {
    for (const occurrence of [before, after]) if (occurrence) {
      for (const date of [occurrence.date, localDate(occurrence.startsAt, timeZone), localDate(occurrence.endsAt, timeZone)]) noteDate(date, timeZone);
    }
  }
  for (const { before, after, timeZone: zone } of milestones) {
    for (const instant of [before, after]) noteDate(localDate(instant, zone), zone);
  }
  const expectedState = hashPreview({
    term: [term.id, term.status, term.startDate, term.endDate, term.academicCalendarVersionId],
    stored, slots, patternRows, teachingDaySwaps, baseline,
    activities: activityRows.map((row) => [row.id, row.plannedRevision?.id, row.deliveredRevision?.id]), references: [...references].sort(),
  });
  const pastDates = [...pastCandidates].sort();
  const preview: TermCalendarExceptionPreviewResponse = {
    expectedState, previewToken: hashPreview({ expectedState, change, timeZone, classDays, meetings, deliveredMeetings, milestones, pastDates, affects }),
    classDays, meetings, deliveredMeetings, affects, milestones, pastDates,
  };
  return { preview, writes, proposedRow };
}

export async function previewTermCalendarException(db: RedesignDb, input: Input) {
  return db.$transaction(async (tx) => (await computePreview(tx, input, false)).preview, { isolationLevel: "RepeatableRead" });
}

export async function applyTermCalendarException(
  db: RedesignDb, input: Input & TermCalendarExceptionApplyRequest,
): Promise<TermCalendarExceptionApplyResponse> {
  try {
    return await db.$transaction(async (tx) => {
      // Check ownership before locking, then rebuild the preview inside the write transaction.
      await getOwnedTermForInstructor(tx, input.instructorId, input.termId);
      await lockTermRow(tx, input.termId);
      const { preview, writes, proposedRow } = await computePreview(tx, input, true);
      if (preview.previewToken !== input.previewToken || preview.expectedState !== input.expectedState) {
        throw new ConcurrencyConflictError("The schedule changed. Preview the exception again.");
      }
      if (preview.pastDates.length && input.confirmPast !== true) {
        throw new DomainInvariantError("Confirm changes to past dates before applying");
      }
      const { change, termId } = input;
      const include = { activityTypeVersion: { select: { activityTypeId: true } } };
      let exception: ExceptionRow | null = null;
      if (change.operation === "delete") {
        await tx.termCalendarException.delete({ where: { id: change.exceptionId } });
      } else if (proposedRow) {
        const { action, calendarSlotId, activityTypeVersionId, targetDate, startsAt, endsAt, label, reason, provenance } = proposedRow;
        const data = { action, calendarSlotId, activityTypeVersionId, targetDate, startsAt, endsAt, label, reason, provenance: provenance as Prisma.InputJsonValue };
        exception = change.operation === "create"
          ? await tx.termCalendarException.create({ data: { ...data, id: randomUUID(), termId, createdAt: proposedRow.createdAt }, include })
          : await tx.termCalendarException.update({ where: { id: change.exceptionId }, data, include });
      }
      for (const [dateKey, fields] of writes) {
        const date = fromIsoDate(dateKey);
        if (!fields) {
          await tx.calendarSlot.deleteMany({ where: { termId, date } });
          continue;
        }
        const data = { ...fields, source: fields.source?.endsWith(`:${proposalId}`) && exception
          ? fields.source.replace(proposalId, exception.id) : fields.source };
        await tx.calendarSlot.upsert({ where: { termId_date: { termId, date } }, create: { ...data, termId, date }, update: data });
      }
      return { exception: exception ? toTermCalendarExceptionDto(exception) : null };
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "P2034") {
      throw new ConcurrencyConflictError("The schedule changed. Preview the exception again.");
    }
    throw error;
  }
}
