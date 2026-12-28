import { createHash } from "node:crypto";
import { effectiveRevision } from "../../lib/term-revision-rules";
import { applyCalendarExceptionToSlot, exceptionDates, exceptionScheduleProvenance } from "@/lib/term-calendar-exceptions";
import { CalendarSlotRemovalError, ConcurrencyConflictError, DomainInvariantError, NotFoundError } from "./errors";
import { assertInstructorInstitution } from "./course-service";
import {
  loadNamedTermRows,
  lockAcademicCalendar,
  normalizeTermName,
  publishCalendarVersion,
  termKey,
  validateVersionNamedTerms,
} from "./institution-term-rules";
import { assertMeetingPatternTypeVersion, getOwnedCalendarSlotForInstructor, getOwnedTermForInstructor, lockTermRow } from "./ownership-service";
import {
  addDays,
  buildBaseCalendar,
  describeSwapEffects,
  type SwapCourseOverride,
  fromIsoDate,
  toIsoDate,
  type CalendarConflict,
  type CalendarSlotCandidate,
  type SwapScheduleEffect,
} from "./calendar-day-map";
import type { RedesignDb, RedesignTx } from "./types";

type AcademicCalendarVersionEventInput = {
  eventType: "term_start" | "term_end" | "holiday" | "break_day" | "reading_day" | "finals_start" | "finals_end" | "teaching_day_swap" | "other";
  startsOn: Date;
  endsOn: Date;
  label: string;
  termName?: string | null;
  effectiveWeekday?: number | null;
  sourceUri?: string | null;
};

type AcademicCalendarVersionPeriodInput = {
  kind: "instructional" | "no_instruction" | "special_schedule";
  label: string;
  termName?: string | null;
  startsOn: Date;
  endsOn: Date;
};

type CreateAcademicCalendarVersionInput = {
  instructorId: string;
  academicCalendarId: string;
  name: string;
  academicYear: string;
  sourceUri?: string | null;
  events?: AcademicCalendarVersionEventInput[];
  periods?: AcademicCalendarVersionPeriodInput[];
};

type UpsertTermMeetingPatternInput = {
  activityTypeVersionId: string;
  label?: string | null;
  daysOfWeek: string[];
  startTimeLocal: string;
  endTimeLocal?: string | null;
  timeZone: string;
  startsOn: string;
  endsOn: string;
};

type PreviewTermCalendarInput = {
  instructorId: string;
  termId: string;
  meetingPatterns: UpsertTermMeetingPatternInput[];
  // IDs of the saved patterns the editor loaded. When present, a preview of any other saved set is refused.
  expectedPatternIds?: string[];
};

type ApplyTermCalendarInput = PreviewTermCalendarInput & {
  previewToken: string;
  expectedCurrentCalendarSlotCount: number;
};

type TermCalendarExceptionInput = {
  instructorId: string;
  action: "cancel" | "add" | "replace" | "modify";
  activityTypeVersionId?: string | null;
  calendarSlotId?: string | null;
  targetDate?: Date | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
  label?: string | null;
  reason?: string | null;
  provenance?: unknown;
};

type UpdateTermCalendarExceptionInput = Partial<Omit<TermCalendarExceptionInput, "instructorId">>;

type PreviewResult = {
  kind: "preview";
  previewToken: string;
  expectedCurrentCalendarSlotCount: number;
  affectedMeetingCount: number;
  calendarSlotCandidates: CalendarSlotCandidate[];
  conflicts: CalendarConflict[];
  warnings: string[];
  scheduleEffects: SwapScheduleEffect[];
};

function normalizeMeetingPatterns(patterns: UpsertTermMeetingPatternInput[]) {
  return patterns
    .map((pattern) => ({
      ...pattern,
      label: pattern.label ?? "Meeting",
      daysOfWeek: [...new Set(pattern.daysOfWeek.map((day) => day.trim().toLowerCase()))].sort(),
    }))
    .sort((left, right) =>
      stableKey(left).localeCompare(stableKey(right)),
    );
}

function stableKey(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableKey(entry)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableKey(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashPreview(payload: unknown) {
  return createHash("sha256").update(stableKey(payload)).digest("hex");
}

async function getOwnedAcademicCalendarForInstructor(
  tx: RedesignTx,
  instructorId: string,
  academicCalendarId: string,
) {
  const calendar = await tx.academicCalendar.findUnique({ where: { id: academicCalendarId } });
  if (!calendar) throw new NotFoundError("Academic Calendar not found");
  await assertInstructorInstitution(tx, instructorId, calendar.institutionId);
  return calendar;
}

async function assertActivityTypeVersionOwnedByInstructor(
  tx: RedesignTx,
  instructorId: string,
  activityTypeVersionId: string,
) {
  if (!tx.activityTypeVersion?.findUnique) {
    return { id: activityTypeVersionId };
  }
  const version = await tx.activityTypeVersion.findUnique({
    where: { id: activityTypeVersionId },
    include: { activityType: { select: { instructorId: true } } },
  });
  if (!version || version.activityType?.instructorId !== instructorId) {
    throw new NotFoundError("Activity Type version not found");
  }
  return version;
}

function sortCandidates(candidates: CalendarSlotCandidate[]) {
  return [...candidates].sort((left, right) =>
    left.date.localeCompare(right.date) ||
    left.slotType.localeCompare(right.slotType) ||
    (left.label ?? "").localeCompare(right.label ?? "") ||
    left.source.localeCompare(right.source),
  );
}

function sortConflicts(conflicts: CalendarConflict[]) {
  return [...conflicts].sort((left, right) =>
    (left.date ?? "").localeCompare(right.date ?? "") ||
    left.code.localeCompare(right.code) ||
    (left.meetingRoleKey ?? "").localeCompare(right.meetingRoleKey ?? "") ||
    left.message.localeCompare(right.message),
  );
}

function sortWarnings(warnings: string[]) {
  return [...warnings].sort((left, right) => left.localeCompare(right));
}

async function computeTermCalendarPreview(tx: RedesignTx, input: PreviewTermCalendarInput): Promise<PreviewResult> {
  const term = await getOwnedTermForInstructor(tx, input.instructorId, input.termId);
  const limitEnd = addDays(term.startDate, 399);
  const limited = term.endDate > limitEnd;
  const endDate = limited ? limitEnd : term.endDate;
  if (!term.academicCalendarVersionId) {
    throw new NotFoundError("Term adopted Academic Calendar version is missing");
  }

  const version = await tx.academicCalendarVersion.findUnique({
    where: { id_academicCalendarId: { id: term.academicCalendarVersionId, academicCalendarId: term.academicCalendarId } },
  });
  if (!version) {
    throw new NotFoundError("Academic Calendar version not found");
  }

  const storedPatterns = await tx.termMeetingPattern.findMany({ where: { termId: input.termId } });
  // Every write replaces patterns with new IDs, so the ID set identifies the windows the editor loaded.
  if (input.expectedPatternIds) {
    const expected = [...new Set(input.expectedPatternIds)].sort().join();
    const saved = storedPatterns.map((pattern: { id: string }) => pattern.id).sort().join();
    if (expected !== saved) throw new ConcurrencyConflictError("The saved meeting windows changed since they were loaded");
  }
  // The token covers the patterns as stored now, so an edit applied after this
  // preview invalidates every other preview of the same Term.
  const storedState = storedPatterns
    .map((pattern: UpsertTermMeetingPatternInput & { id?: string; startsOn: Date; endsOn: Date }) => ({
      id: pattern.id ?? null, activityTypeVersionId: pattern.activityTypeVersionId, label: pattern.label ?? null,
      daysOfWeek: [...pattern.daysOfWeek].sort(), startTimeLocal: pattern.startTimeLocal,
      endTimeLocal: pattern.endTimeLocal ?? null, timeZone: pattern.timeZone,
      startsOn: toIsoDate(pattern.startsOn), endsOn: toIsoDate(pattern.endsOn),
    }))
    .sort((left: unknown, right: unknown) => stableKey(left).localeCompare(stableKey(right)));
  const replacedTypes = new Set(input.meetingPatterns.map(pattern => pattern.activityTypeVersionId));
  const normalizedPatterns = normalizeMeetingPatterns([
    ...storedPatterns.filter((pattern: { activityTypeVersionId: string }) => !replacedTypes.has(pattern.activityTypeVersionId))
      .map((pattern: UpsertTermMeetingPatternInput & { startsOn: Date; endsOn: Date }) => ({
        activityTypeVersionId: pattern.activityTypeVersionId, label: pattern.label,
        daysOfWeek: pattern.daysOfWeek, startTimeLocal: pattern.startTimeLocal,
        endTimeLocal: pattern.endTimeLocal, timeZone: pattern.timeZone,
        startsOn: toIsoDate(pattern.startsOn), endsOn: toIsoDate(pattern.endsOn),
      })),
    ...input.meetingPatterns,
  ]);
  for (const pattern of normalizedPatterns) {
    await assertActivityTypeVersionOwnedByInstructor(tx, input.instructorId, pattern.activityTypeVersionId);
  }
  // Only patterns submitted now need an enabled meeting-family version; stored ones keep what they adopted.
  for (const typeVersionId of replacedTypes) {
    await assertMeetingPatternTypeVersion(tx, { instructorId: input.instructorId, courseId: term.courseId, activityTypeVersionId: typeVersionId });
  }

  const [events, periods, exceptions, existingSlots] = await Promise.all([
    tx.academicCalendarEvent.findMany({
      where: {
        academicCalendarId: term.academicCalendarId,
        academicCalendarVersionId: term.academicCalendarVersionId,
        startsOn: { lte: endDate },
        endsOn: { gte: term.startDate },
      },
      orderBy: [{ startsOn: "asc" }, { endsOn: "asc" }, { id: "asc" }],
    }),
    tx.academicCalendarPeriod.findMany({
      where: {
        academicCalendarVersionId: term.academicCalendarVersionId,
        startsOn: { lte: endDate },
        endsOn: { gte: term.startDate },
      },
      orderBy: [{ startsOn: "asc" }, { endsOn: "asc" }, { id: "asc" }],
    }),
    tx.termCalendarException.findMany({
      where: { termId: term.id },
      orderBy: [{ targetDate: "asc" }, { startsAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    }),
    tx.calendarSlot.findMany({
      where: { termId: term.id },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
  ]);

  const base = buildBaseCalendar({
    startDate: term.startDate,
    endDate,
    events,
    periods,
    patterns: normalizedPatterns,
  });
  const dayMap = base.dayMap;
  // A class meeting added or replaced on a swap date still follows the swapped
  // weekday, even when the base calendar had no class slot there.
  const swapEventIdFor = (date: string) => base.swaps.get(date)?.eventId ?? null;
  const conflicts: CalendarConflict[] = [...base.conflicts];
  const warnings: string[] = limited ? ["Term exceeds the 400-day calendar limit; only the first 400 days are included."] : [];
  const movedAway = new Map<string, { to: string; label: string }>();
  const courseOverrides = new Map<string, SwapCourseOverride["action"]>();
  const managedAddLabels = new Map<string, string>();
  const retainedMoves = new Set<string>();
  const slotIdByDate = new Map<string, string>();
  for (const slot of existingSlots) {
    slotIdByDate.set(toIsoDate(slot.date), slot.id);
  }

  for (const exception of exceptions) {
    const managed = exceptionScheduleProvenance(exception.provenance);
    if (managed) {
      const slotDate = [...slotIdByDate.entries()].find(([, slotId]) => slotId === exception.calendarSlotId)?.[0] ?? null;
      const { source, target } = exceptionDates({
        ...exception,
        targetDate: exception.targetDate ? toIsoDate(exception.targetDate) : null,
        startsAt: exception.startsAt?.toISOString() ?? null,
      }, slotDate, managed.timeZone);
      for (const date of new Set([source, target])) {
        if (!date || (limited && (date < toIsoDate(term.startDate) || date > toIsoDate(endDate)))) continue;
        const current = dayMap.get(date);
        const fields = applyCalendarExceptionToSlot(current ?? null, exception, { date, source, target, swapEventId: swapEventIdFor(date) });
        if (!fields) continue;
        dayMap.set(date, {
          date, meetingRoleKeys: [], meetingRoleLabels: [], provenance: [], ...current,
          ...fields, source: fields.source ?? "term_calendar_exception",
        });
      }
      if (source && exception.action === "cancel") {
        courseOverrides.delete(source);
        managedAddLabels.delete(source);
      }
      if (target && (exception.action === "add" || exception.action === "replace")) {
        courseOverrides.set(target, exception.action);
        if (exception.action === "add") managedAddLabels.set(target, exception.label ?? "Additional meeting");
        else managedAddLabels.delete(target);
      }
      if (source && target && source !== target && exception.action === "replace") {
        courseOverrides.delete(source);
        movedAway.set(source, { to: target, label: exception.label ?? "Replaced meeting" });
        retainedMoves.add(source);
      }
      if (source && exception.action === "modify" && exception.label && managedAddLabels.has(source)) {
        managedAddLabels.set(source, exception.label);
      }
      continue;
    }

    const targetKey = exception.targetDate
      ? toIsoDate(exception.targetDate)
      : exception.startsAt
        ? toIsoDate(exception.startsAt)
        : exception.calendarSlotId
          ? [...slotIdByDate.entries()].find(([, slotId]) => slotId === exception.calendarSlotId)?.[0] ?? null
          : null;
    if (!targetKey) {
      warnings.push(`Term calendar exception ${exception.id} has no resolvable target.`);
      continue;
    }

    if (limited && (targetKey < toIsoDate(term.startDate) || targetKey > toIsoDate(endDate))) continue;

    if (exception.action === "cancel") {
      courseOverrides.delete(targetKey);
      dayMap.set(targetKey, {
        ...(dayMap.get(targetKey) ?? {
          date: targetKey,
          academicCalendarEventId: null,
          meetingRoleKeys: [],
          meetingRoleLabels: [],
          instructionalCapacity: "normal" as const,
          capacitySource: "baseline" as const,
          capacityReason: null,
          provenance: [],
        }),
        date: targetKey,
        slotType: "break_day",
        label: exception.label ?? exception.reason ?? "Canceled",
        source: `term_calendar_exception:cancel:${exception.id}`,
      });
      continue;
    }

    if (exception.action === "add") {
      courseOverrides.set(targetKey, "add");
      dayMap.set(targetKey, {
        date: targetKey,
        slotType: "class_day",
        label: exception.label ?? "Added meeting",
        source: `term_calendar_exception:add:${exception.id}`,
        academicCalendarEventId: swapEventIdFor(targetKey),
        meetingRoleKeys: exception.activityTypeVersionId ? [exception.activityTypeVersionId] : [],
        meetingRoleLabels: [exception.label ?? "Added meeting"],
        instructionalCapacity: "normal",
        capacitySource: "baseline",
        capacityReason: null,
        provenance: [],
      });
      continue;
    }

    if (exception.action === "replace") {
      if (exception.calendarSlotId) {
        const priorDate = [...slotIdByDate.entries()].find(([, slotId]) => slotId === exception.calendarSlotId)?.[0] ?? null;
        if (priorDate && priorDate !== targetKey) {
          dayMap.delete(priorDate);
          courseOverrides.delete(priorDate);
          movedAway.set(priorDate, { to: targetKey, label: exception.label ?? "Replaced meeting" });
        }
      }
      courseOverrides.set(targetKey, "replace");
      dayMap.set(targetKey, {
        ...(dayMap.get(targetKey) ?? {
          date: targetKey,
          academicCalendarEventId: null,
          meetingRoleKeys: [],
          meetingRoleLabels: [],
          instructionalCapacity: "normal" as const,
          capacitySource: "baseline" as const,
          capacityReason: null,
          provenance: [],
        }),
        date: targetKey,
        slotType: "class_day",
        label: exception.label ?? "Replaced meeting",
        source: `term_calendar_exception:replace:${exception.id}`,
        academicCalendarEventId: swapEventIdFor(targetKey) ?? dayMap.get(targetKey)?.academicCalendarEventId ?? null,
      });
      continue;
    }

    if (exception.action === "modify") {
      const current = dayMap.get(targetKey);
      if (!current) {
        warnings.push(`Term calendar exception ${exception.id} could not modify a missing slot.`);
        continue;
      }
      dayMap.set(targetKey, {
        ...current,
        label: exception.label ?? current.label,
        source: `term_calendar_exception:modify:${exception.id}`,
      });
    }
  }

  // Swap effects follow the final day map, so a holiday, finals day, or course
  // cancellation on a swap date reads as no meetings and names its cause.
  const blockedDays = new Map<string, string>();
  for (const [date, slot] of dayMap) {
    if (slot.slotType === "class_day") continue;
    const label = slot.label ?? slot.slotType;
    blockedDays.set(date, slot.source.startsWith("term_calendar_exception:") ? `${label}, a course exception` : label);
  }
  // A course Add or Replace that survives to the final map is the day's outcome; a Replace
  // that moved a swap date's meeting elsewhere leaves that date empty.
  const overrides = new Map<string, SwapCourseOverride>();
  for (const [date, action] of courseOverrides) {
    const slot = dayMap.get(date);
    if (slot?.slotType === "class_day") overrides.set(date, { action, label: managedAddLabels.get(date) ?? slot.label ?? "", movedTo: null });
  }
  for (const [from, move] of movedAway) {
    if (!dayMap.has(from) || (retainedMoves.has(from) && dayMap.get(from)?.slotType === "break_day")) {
      overrides.set(from, { action: "replace", label: move.label, movedTo: move.to });
    }
  }
  const scheduleEffects = describeSwapEffects(base.swaps, normalizedPatterns, blockedDays, overrides);

  const calendarSlotCandidates = sortCandidates([...dayMap.values()]);
  const candidateDates = new Set(calendarSlotCandidates.map(candidate => candidate.date));
  const removedIds = existingSlots.filter((slot: { date: Date }) => !candidateDates.has(toIsoDate(slot.date)))
    .map((slot: { id: string }) => slot.id);
  type MeetingDetail = { calendarSlotId: string | null; status: string | null };
  type MeetingReference = { archivedAt: Date | null; plannedRevision: { meetingDetail: MeetingDetail | null } | null; deliveredRevision: { meetingDetail: MeetingDetail | null } | null };
  const [activities, sessions]: [MeetingReference[], { calendarSlotId: string | null }[]] = removedIds.length ? await Promise.all([
    tx.termActivity.findMany({
      where: { termId: input.termId, archivedAt: null },
      select: { id: true, archivedAt: true, plannedRevision: { select: { meetingDetail: true } }, deliveredRevision: { select: { meetingDetail: true } } },
    }),
    tx.session.findMany({ where: { calendarSlotId: { in: removedIds } }, select: { calendarSlotId: true } }),
  ]) : [[], []];
  const meetingSlots = activities.filter(activity => !activity.archivedAt).map(activity =>
    effectiveRevision({ planned: activity.plannedRevision, delivered: activity.deliveredRevision })?.meetingDetail,
  ).filter(detail => detail && detail.status !== "canceled" && detail.calendarSlotId && removedIds.includes(detail.calendarSlotId));
  const affectedMeetingCount = meetingSlots.length;
  for (const slot of existingSlots.filter((slot: { id: string }) => removedIds.includes(slot.id))) {
    const meetingCount = meetingSlots.filter(detail => detail?.calendarSlotId === slot.id).length;
    const exceptionCount = exceptions.filter((exception: { calendarSlotId: string | null }) => exception.calendarSlotId === slot.id).length;
    const sessionCount = sessions.filter(session => session.calendarSlotId === slot.id).length;
    if (meetingCount || exceptionCount || sessionCount) {
      const date = toIsoDate(slot.date);
      conflicts.push({
        code: "referenced_slots_removed", date, meetingRoleKey: null,
        message: `Cannot remove calendar date ${date}: ${meetingCount} affected meetings, ${exceptionCount} calendar exceptions, ${sessionCount} Sessions.`,
      });
    }
  }
  const sortedConflicts = sortConflicts(conflicts);
  const sortedWarnings = sortWarnings(warnings);
  return {
    kind: "preview",
    previewToken: hashPreview({
      termId: term.id,
      academicCalendarVersionId: term.academicCalendarVersionId,
      storedPatterns: storedState,
      meetingPatterns: normalizedPatterns,
      calendarSlotCandidates,
      affectedMeetingCount,
      conflicts: sortedConflicts,
      warnings: sortedWarnings,
      expectedCurrentCalendarSlotCount: existingSlots.length,
    }),
    expectedCurrentCalendarSlotCount: existingSlots.length,
    calendarSlotCandidates,
    affectedMeetingCount,
    conflicts: sortedConflicts,
    warnings: sortedWarnings,
    scheduleEffects,
  };
}

export async function createAcademicCalendarVersion(
  db: RedesignDb,
  input: CreateAcademicCalendarVersionInput,
) {
  return db.$transaction(async (tx) => {
    const found = await getOwnedAcademicCalendarForInstructor(tx, input.instructorId, input.academicCalendarId);
    // The lock find-or-create takes, so publication and term creation never interleave.
    await lockAcademicCalendar(tx, found.id);
    const calendar = await tx.academicCalendar.findUniqueOrThrow({ where: { id: found.id } });

    const events = [...(input.events ?? [])].map((event) => ({
      ...event,
      termName: event.termName ? normalizeTermName(event.termName) : null,
    })).sort((left, right) =>
      left.startsOn.getTime() - right.startsOn.getTime() ||
      left.endsOn.getTime() - right.endsOn.getTime() ||
      left.eventType.localeCompare(right.eventType) ||
      left.label.localeCompare(right.label),
    );
    const periods = [...(input.periods ?? [])].map((period) => ({
      ...period,
      termName: period.termName ? normalizeTermName(period.termName) : null,
    })).sort((left, right) =>
      left.startsOn.getTime() - right.startsOn.getTime() ||
      left.endsOn.getTime() - right.endsOn.getTime() ||
      left.kind.localeCompare(right.kind) ||
      left.label.localeCompare(right.label),
    );

    // Named terms the update omits stay in the calendar: carry them forward.
    const supplied = new Set<string>();
    for (const row of [...periods, ...events]) if (row.termName) supplied.add(termKey(row.termName));
    const carriedPeriods: typeof periods = [];
    const carriedEvents: typeof events = [];
    if (calendar.currentVersionId) {
      const prior = await loadNamedTermRows(tx, calendar.currentVersionId);
      for (const row of prior.periods) {
        if (row.termName && !supplied.has(termKey(row.termName))) carriedPeriods.push({ ...row, termName: row.termName });
      }
      for (const row of prior.events) {
        if (row.termName && !supplied.has(termKey(row.termName))) {
          carriedEvents.push({ ...row, eventType: row.eventType as AcademicCalendarVersionEventInput["eventType"], label: row.label, termName: row.termName });
        }
      }
    }
    const allPeriods = [...periods, ...carriedPeriods];
    const allEvents = [...events, ...carriedEvents];
    // Same rules as find-or-create: names, windows, finals, and the date cap.
    validateVersionNamedTerms(allPeriods, allEvents);

    const version = await publishCalendarVersion(tx, {
      calendar,
      name: input.name,
      academicYear: input.academicYear,
      sourceUri: input.sourceUri ?? null,
      periods: allPeriods,
      events: allEvents,
    });

    return {
      version,
      events: allEvents.map((event, index) => ({
        id: `created-event-${index}`,
        academicCalendarId: input.academicCalendarId,
        academicCalendarVersionId: version.id,
        ...event,
        sourceUri: event.sourceUri ?? null,
      })),
      periods: allPeriods.map((period, index) => ({
        id: `created-period-${index}`,
        academicCalendarVersionId: version.id,
        ...period,
      })),
    };
  });
}

export async function listAcademicCalendarVersionsForInstructor(
  db: RedesignDb,
  instructorId: string,
  academicCalendarId: string,
) {
  return db.$transaction(async (tx) => {
    await getOwnedAcademicCalendarForInstructor(tx, instructorId, academicCalendarId);
    return tx.academicCalendarVersion.findMany({
      where: { academicCalendarId },
      orderBy: [{ version: "asc" }, { createdAt: "asc" }],
    });
  });
}

export async function getAcademicCalendarVersionForInstructor(
  db: RedesignDb,
  instructorId: string,
  academicCalendarVersionId: string,
) {
  return db.$transaction(async (tx) => {
    const version = await tx.academicCalendarVersion.findUnique({
      where: { id: academicCalendarVersionId },
      include: { academicCalendar: true },
    });
    if (!version) throw new NotFoundError("Academic Calendar version not found");
    await assertInstructorInstitution(tx, instructorId, version.academicCalendar.institutionId);
    const [events, periods] = await Promise.all([
      tx.academicCalendarEvent.findMany({
        where: { academicCalendarVersionId },
        orderBy: [{ startsOn: "asc" }, { endsOn: "asc" }, { id: "asc" }],
      }),
      tx.academicCalendarPeriod.findMany({
        where: { academicCalendarVersionId },
        orderBy: [{ startsOn: "asc" }, { endsOn: "asc" }, { id: "asc" }],
      }),
    ]);
    return { version, events, periods };
  });
}

export async function listTermCalendarExceptions(db: RedesignDb, instructorId: string, termId: string) {
  return db.$transaction(async (tx) => {
    await getOwnedTermForInstructor(tx, instructorId, termId);
    return tx.termCalendarException.findMany({
      where: { termId },
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
      orderBy: [{ targetDate: "asc" }, { startsAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
  });
}

export async function createTermCalendarException(
  db: RedesignDb,
  termId: string,
  input: TermCalendarExceptionInput,
) {
  return db.$transaction(async (tx) => {
    await getOwnedTermForInstructor(tx, input.instructorId, termId);
    if (input.calendarSlotId) {
      const slot = await getOwnedCalendarSlotForInstructor(tx, input.instructorId, input.calendarSlotId);
      if (slot.termId !== termId) throw new NotFoundError("Calendar slot not found");
    }
    if (input.activityTypeVersionId) {
      await assertActivityTypeVersionOwnedByInstructor(tx, input.instructorId, input.activityTypeVersionId);
    }
    return tx.termCalendarException.create({
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
      data: {
        termId,
        action: input.action,
        activityTypeVersionId: input.activityTypeVersionId ?? null,
        calendarSlotId: input.calendarSlotId ?? null,
        targetDate: input.targetDate ?? null,
        startsAt: input.startsAt ?? null,
        endsAt: input.endsAt ?? null,
        label: input.label ?? null,
        reason: input.reason ?? null,
        provenance: input.provenance ?? null,
      },
    });
  });
}

async function lockLegacyCalendarException(tx: RedesignTx, instructorId: string, exceptionId: string) {
  const where = { id: exceptionId };
  const existing = await tx.termCalendarException.findUnique({
    where,
    include: { term: { include: { course: { select: { instructorId: true } } } } },
  });
  if (!existing || existing.term.course.instructorId !== instructorId) {
    throw new NotFoundError("Term calendar exception not found");
  }
  await lockTermRow(tx, existing.termId);
  // Apply could have adopted the rule while the legacy request waited.
  const current = await tx.termCalendarException.findUnique({ where });
  if (!current || exceptionScheduleProvenance(current.provenance)) {
    throw new ConcurrencyConflictError("Preview changes to this calendar exception before applying them.");
  }
  return current;
}

export async function updateTermCalendarException(
  db: RedesignDb,
  exceptionId: string,
  instructorId: string,
  input: UpdateTermCalendarExceptionInput,
) {
  return db.$transaction(async (tx) => {
    const existing = await lockLegacyCalendarException(tx, instructorId, exceptionId);
    if (input.calendarSlotId) {
      const slot = await getOwnedCalendarSlotForInstructor(tx, instructorId, input.calendarSlotId);
      if (slot.termId !== existing.termId) throw new NotFoundError("Calendar slot not found");
    }
    if (input.activityTypeVersionId) {
      await assertActivityTypeVersionOwnedByInstructor(tx, instructorId, input.activityTypeVersionId);
    }
    return tx.termCalendarException.update({
      where: { id: exceptionId },
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
      data: {
        action: input.action,
        activityTypeVersionId: input.activityTypeVersionId,
        calendarSlotId: input.calendarSlotId,
        targetDate: input.targetDate,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        label: input.label,
        reason: input.reason,
        provenance: input.provenance,
      },
    });
  });
}

export async function deleteTermCalendarException(
  db: RedesignDb,
  exceptionId: string,
  instructorId: string,
) {
  return db.$transaction(async (tx) => {
    await lockLegacyCalendarException(tx, instructorId, exceptionId);
    await tx.termCalendarException.delete({ where: { id: exceptionId } });
  });
}

export async function previewTermCalendar(
  db: RedesignDb,
  input: PreviewTermCalendarInput,
) {
  return db.$transaction((tx) => computeTermCalendarPreview(tx, input));
}

export async function applyTermCalendar(
  db: RedesignDb,
  input: ApplyTermCalendarInput,
) {
  return db.$transaction(async (tx) => {
    // Competing applies queue on the Term row; the loser re-reads the winner's patterns and fails the token check.
    await lockTermRow(tx, input.termId);
    const term = await getOwnedTermForInstructor(tx, input.instructorId, input.termId);
    if (term.status === "closed") throw new DomainInvariantError("Closed Terms are read-only");
    const preview = await computeTermCalendarPreview(tx, input);
    if (preview.previewToken !== input.previewToken) {
      throw new ConcurrencyConflictError("Preview token mismatch");
    }
    if (preview.expectedCurrentCalendarSlotCount !== input.expectedCurrentCalendarSlotCount) {
      throw new ConcurrencyConflictError("Calendar slot count changed during preview");
    }

    const referenceConflicts = preview.conflicts.filter(conflict => conflict.code === "referenced_slots_removed");
    if (referenceConflicts.length) throw new CalendarSlotRemovalError(referenceConflicts.map(conflict => conflict.message).join(" "));

    await tx.termMeetingPattern.deleteMany({ where: { termId: input.termId, activityTypeVersionId: { in: input.meetingPatterns.map(pattern => pattern.activityTypeVersionId) } } });
    if (input.meetingPatterns.length > 0) {
      await tx.termMeetingPattern.createMany({
        data: normalizeMeetingPatterns(input.meetingPatterns).map((pattern) => ({
          termId: input.termId,
          activityTypeVersionId: pattern.activityTypeVersionId,
          label: pattern.label ?? null,
          daysOfWeek: pattern.daysOfWeek,
          startTimeLocal: pattern.startTimeLocal,
          endTimeLocal: pattern.endTimeLocal ?? null,
          timeZone: pattern.timeZone,
          startsOn: fromIsoDate(pattern.startsOn),
          endsOn: fromIsoDate(pattern.endsOn),
        })),
      });
    }

    const existingSlots = await tx.calendarSlot.findMany({ where: { termId: input.termId } });
    const existingByDate = new Map<string, { id: string }>(existingSlots.map((slot: { id: string; date: Date }) => [toIsoDate(slot.date), slot]));
    await tx.calendarSlot.deleteMany({ where: {
      termId: input.termId,
      date: { notIn: preview.calendarSlotCandidates.map(candidate => fromIsoDate(candidate.date)) },
    } });
    const newSlots = [];
    for (const candidate of preview.calendarSlotCandidates) {
      const data = {
        termId: input.termId,
        academicCalendarEventId: candidate.academicCalendarEventId,
        date: fromIsoDate(candidate.date),
        slotType: candidate.slotType,
        label: candidate.label,
        source: candidate.source,
        instructionalCapacity: candidate.instructionalCapacity,
        capacitySource: candidate.capacitySource,
        capacityReason: candidate.capacityReason,
      };
      const retained = existingByDate.get(candidate.date);
      if (retained) await tx.calendarSlot.update({ where: { id: retained.id }, data });
      else newSlots.push(data);
    }
    if (newSlots.length) await tx.calendarSlot.createMany({ data: newSlots });

    return {
      kind: "applied" as const,
      calendarSlotCount: preview.calendarSlotCandidates.length,
      warnings: preview.warnings,
    };
  });
}
