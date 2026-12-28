import type { TermStartingPlanOptions, TermStartingPlanPreview } from "@/lib/redesign-contract";
import { dateOnly } from "@/lib/term-revision-rules";
import { applyTermStartingPlan, assertReviewedStartingPlan, buildTermStartingPlan } from "./term-start-service";
import { isValidTimeZone } from "../../lib/time-zone";
import { assertTermCodeAvailable, rethrowTermWriteError, validateTermDates } from "./term-validation";
import { DomainInvariantError } from "./errors";
import {
  previewCalendarMaterialization,
  type CalendarMaterializationPreview,
} from "./calendar-materialization-service";
import {
  buildBaseCalendar,
  describeSwapEffects,
  DAY_INDEX,
  fromIsoDate,
  type DayMapPattern,
  type SwapScheduleEffect,
} from "./calendar-day-map";
import { loadInstitutionTerms, normalizeTermName, type InstitutionTermSummary } from "./institution-term-service";
import { assertInstructorInstitution } from "./course-service";
import { assertSameCourse } from "./invariants";
import { assertMeetingPatternTypeVersion, getOwnedCourseForInstructor, getOwnedTermForInstructor, lockTermRow } from "./ownership-service";
import type { RedesignDb, RedesignTx } from "./types";

export type SharedTermMeetingPatternInput = {
  activityTypeVersionId: string;
  label?: string | null;
  daysOfWeek: string[];
  startTimeLocal: string;
  endTimeLocal: string;
  timeZone?: string | null;
};

type BaseCreateTermInput = TermStartingPlanOptions & {
  instructorId: string;
  courseId: string;
  institutionId?: string;
  academicCalendarId: string;
  code: string;
  name: string;
  clonedFromId?: string | null;
};

// Existing callers: saved dates and a role-style meeting pattern.
export type SavedDatesTermInput = BaseCreateTermInput & {
  startDate: Date | string;
  endDate: Date | string;
  meetingPattern?: unknown;
  institutionTerm?: undefined;
  meetingPatterns?: undefined;
};

// Select a named institution term instead of typing dates. The calendar
// version is pinned on apply: the supplied version, else the current one.
export type InstitutionTermOfferingInput = BaseCreateTermInput & {
  institutionTerm: { name: string; academicCalendarVersionId?: string | null };
  meetingPatterns: SharedTermMeetingPatternInput[];
  startDate?: undefined;
  endDate?: undefined;
  meetingPattern?: undefined;
};

export type CreateTermInput = SavedDatesTermInput | InstitutionTermOfferingInput;

export type TermCalendarSourceSummary = InstitutionTermSummary;

export type TermCreationPreview = {
  kind: "preview";
  calendarSlotCandidates: CalendarMaterializationPreview["candidates"];
  conflicts: CalendarMaterializationPreview["conflicts"];
  warnings: string[];
  startingPlan?: TermStartingPlanPreview;
  // Present when the Term is created from an institution term.
  calendarSource?: TermCalendarSourceSummary;
  scheduleEffects?: SwapScheduleEffect[];
  skippedMeetings?: Array<{ date: string; reason: string }>;
};

type TermRecord = {
  id: string;
  courseId: string;
  institutionId: string;
  academicCalendarId: string;
  academicCalendarVersionId: string | null;
  institutionTermName?: string | null;
  code: string;
  name: string;
  startDate: Date;
  endDate: Date;
  meetingPattern: unknown;
  status: "planned" | "active" | "closed";
  closedAt: Date | null;
  clonedFromId: string | null;
  archivedAt: Date | null;
};

export type AppliedTermCreation = {
  kind: "applied";
  term: TermRecord;
  calendarSlotCount: number;
  warnings: string[];
};

export async function createTerm(db: RedesignDb, input: CreateTermInput) {
  const applied = await applyTermCreation(db, input);
  return applied.term;
}

export async function previewTermCreation(db: RedesignDb, input: CreateTermInput): Promise<TermCreationPreview> {
  if (input.institutionTerm) {
    return db.$transaction(async (tx) => {
      const shared = await materializeInstitutionTermOffering(tx, input);
      const plan = await buildTermStartingPlan(tx, input, { ...shared, swaps: shared.scheduleEffects });
      return {
        kind: "preview" as const,
        startingPlan: plan?.preview,
        calendarSlotCandidates: shared.candidates,
        conflicts: shared.conflicts,
        warnings: shared.warnings,
        calendarSource: shared.source,
        scheduleEffects: shared.scheduleEffects,
        skippedMeetings: shared.skippedMeetings,
      };
    });
  }
  return db.$transaction(async (tx) => {
    const dates = validateTermDates(input.startDate, input.endDate);
    const { course } = await loadAndValidateTermContext(tx, input);
    const preview = await previewCalendarMaterialization(tx, {
      instructorId: course.instructorId,
      academicCalendarId: input.academicCalendarId,
      ...dates,
      meetingPattern: input.meetingPattern ?? null,
    });

    const plan = await buildTermStartingPlan(tx, input, { ...dates, candidates: preview.candidates });
    return {
      kind: "preview",
      startingPlan: plan?.preview,
      calendarSlotCandidates: preview.candidates,
      conflicts: preview.conflicts,
      warnings: preview.warnings,
    };
  });
}

export async function applyTermCreation(
  db: RedesignDb,
  input: CreateTermInput,
): Promise<AppliedTermCreation> {
  if (input.institutionTerm) return applyInstitutionTermCreation(db, input);
  return db.$transaction(async (tx) => {
    const dates = validateTermDates(input.startDate, input.endDate);
    const { course, institutionId } = await loadAndValidateTermContext(tx, input);
    const preview = await previewCalendarMaterialization(tx, {
      instructorId: course.instructorId,
      academicCalendarId: input.academicCalendarId,
      ...dates,
      meetingPattern: input.meetingPattern ?? null,
    });
    if (preview.conflicts.length > 0) {
      throw new DomainInvariantError("Term creation preview contains materialization conflicts; resolve them before apply");
    }

    const plan = await buildTermStartingPlan(tx, input, { ...dates, candidates: preview.candidates });
    assertReviewedStartingPlan(plan, input.startingPlanToken);
    const term = await tx.term.create({
      data: {
        courseId: input.courseId,
        institutionId,
        academicCalendarId: input.academicCalendarId,
        code: input.code,
        name: input.name,
        ...dates,
        meetingPattern: input.meetingPattern,
        clonedFromId: plan?.preview.sourceTerm?.id ?? input.clonedFromId ?? null,
      },
    });

    const slots = new Map<string, string>();
    for (const candidate of preview.candidates) {
      const slot = await tx.calendarSlot.create({
        data: {
          termId: term.id,
          academicCalendarEventId: candidate.academicCalendarEventId,
          date: candidate.date,
          slotType: candidate.slotType,
          label: candidate.label,
          source: candidate.source,
          instructionalCapacity: candidate.instructionalCapacity,
          capacitySource: candidate.capacitySource,
          capacityReason: candidate.capacityReason,
        },
      });
      if (plan?.activities.length) slots.set(dateOnly(candidate.date), slot.id);
    }
    await applyTermStartingPlan(tx, term, input.instructorId, plan, slots);

    return {
      kind: "applied",
      term,
      calendarSlotCount: preview.candidates.length,
      warnings: preview.warnings,
    } as const;
  }, input.startFrom ? { timeout: 60_000 } : undefined).catch((error: unknown) => rethrowTermWriteError(error, input.code));
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizeSharedMeetingPatterns(
  patterns: SharedTermMeetingPatternInput[] | undefined,
  range: { startsOn: string; endsOn: string },
  defaultTimeZone: string | null,
) {
  if (!patterns || patterns.length === 0) {
    throw new DomainInvariantError("Term creation requires one or more meeting patterns");
  }
  return patterns.map((pattern) => {
    const days = [...new Set(pattern.daysOfWeek.map((day) => day.trim().toLowerCase()))];
    if (days.length === 0 || days.some((day) => DAY_INDEX[day] === undefined)) {
      throw new DomainInvariantError("Each meeting pattern needs one or more valid weekdays");
    }
    if (!TIME_PATTERN.test(pattern.startTimeLocal) || !TIME_PATTERN.test(pattern.endTimeLocal)) {
      throw new DomainInvariantError("Each meeting pattern needs a start and end time as HH:MM");
    }
    if (pattern.endTimeLocal <= pattern.startTimeLocal) {
      throw new DomainInvariantError("A meeting must end after it starts");
    }
    const timeZone = pattern.timeZone?.trim() || defaultTimeZone;
    if (!timeZone) throw new DomainInvariantError("Each meeting pattern needs a time zone");
    if (!isValidTimeZone(timeZone)) {
      throw new DomainInvariantError(`"${timeZone}" is not a valid IANA time zone`);
    }
    return {
      activityTypeVersionId: pattern.activityTypeVersionId,
      label: pattern.label?.trim() || null,
      daysOfWeek: days.sort((left, right) => DAY_INDEX[left]! - DAY_INDEX[right]!),
      startTimeLocal: pattern.startTimeLocal,
      endTimeLocal: pattern.endTimeLocal,
      timeZone,
      startsOn: range.startsOn,
      endsOn: range.endsOn,
    };
  });
}

// Role-style JSON that older Term consumers (cloning, legacy calendar pages) read.
function legacyMeetingPattern(patterns: Array<{ label: string | null; daysOfWeek: string[] }>) {
  const used = new Set<string>();
  return {
    roles: patterns.map((pattern, index) => {
      const label = pattern.label ?? "Meeting";
      const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || `meeting_${index + 1}`;
      let roleKey = base;
      for (let n = 2; used.has(roleKey); n += 1) roleKey = `${base}_${n}`;
      used.add(roleKey);
      return {
        roleKey,
        label,
        sessionType: /\blab\b/i.test(label) ? "lab" : "lecture",
        days: pattern.daysOfWeek,
      };
    }),
  };
}

// One computation for preview and apply, so what the instructor sees is what is written.
async function materializeInstitutionTermOffering(tx: RedesignTx, input: InstitutionTermOfferingInput) {
  const request = input.institutionTerm;
  const { course, institutionId } = await loadAndValidateTermContext(tx, input);
  const calendar = await tx.academicCalendar.findUniqueOrThrow({ where: { id: input.academicCalendarId } });
  const versionId = request.academicCalendarVersionId ?? calendar.currentVersionId;
  if (!versionId) {
    throw new DomainInvariantError("The selected Academic Calendar has no published version");
  }
  const terms = await loadInstitutionTerms(tx, calendar, versionId);
  const wanted = normalizeTermName(request.name).toLowerCase();
  const source = terms.find((term) => term.name.toLowerCase() === wanted);
  if (!source) {
    throw new DomainInvariantError(`Institution term "${request.name}" is not in the selected calendar version`);
  }

  const startsOn = source.instructionalStart;
  const endsOn = source.instructionalEnd;
  const institution = await tx.institution.findUnique({ where: { id: institutionId } });
  const patterns = normalizeSharedMeetingPatterns(input.meetingPatterns, { startsOn, endsOn }, institution?.timeZone ?? null);
  for (const pattern of patterns) {
    await assertMeetingPatternTypeVersion(tx, { instructorId: course.instructorId, courseId: course.id, activityTypeVersionId: pattern.activityTypeVersionId });
  }

  const startDate = fromIsoDate(source.instructionalStart);
  const endDate = fromIsoDate(source.finalsEnd ?? source.instructionalEnd);
  const [events, periods] = await Promise.all([
    tx.academicCalendarEvent.findMany({
      where: { academicCalendarVersionId: versionId, startsOn: { lte: endDate }, endsOn: { gte: startDate } },
      orderBy: [{ startsOn: "asc" }, { endsOn: "asc" }, { id: "asc" }],
    }),
    tx.academicCalendarPeriod.findMany({
      where: { academicCalendarVersionId: versionId, startsOn: { lte: endDate }, endsOn: { gte: startDate } },
      orderBy: [{ startsOn: "asc" }, { endsOn: "asc" }, { id: "asc" }],
    }),
  ]);
  const patternTypes: { id: string; activityTypeId: string }[] = input.startFrom && patterns.length
    ? await tx.activityTypeVersion.findMany({
        where: { id: { in: patterns.map(pattern => pattern.activityTypeVersionId) } },
        select: { id: true, activityTypeId: true },
      }) : [];
  const typeIds = new Map(patternTypes.map(type => [type.id, type.activityTypeId]));
  const dayPatterns: DayMapPattern[] = patterns.map((pattern) => ({
    activityTypeVersionId: pattern.activityTypeVersionId,
    label: pattern.label,
    daysOfWeek: pattern.daysOfWeek,
    startsOn,
    endsOn,
  }));
  const base = buildBaseCalendar({ startDate, endDate, events, periods, patterns: dayPatterns });

  // A holiday or finals day on a usual meeting date is shown, not treated as an error.
  const skippedMeetings = base.conflicts
    .filter((conflict) => conflict.code === "meeting_day_blocked" && conflict.date)
    .map((conflict) => ({ date: conflict.date as string, reason: conflict.message }));
  const conflicts = base.conflicts.filter((conflict) => conflict.code !== "meeting_day_blocked");
  const blocked = new Map<string, string>();
  for (const [date, slot] of base.dayMap) if (slot.slotType !== "class_day") blocked.set(date, slot.label ?? slot.slotType);

  const candidates = [...base.dayMap.values()]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((candidate) => ({ ...candidate, date: fromIsoDate(candidate.date) }));

  return {
    course,
    institutionId,
    versionId,
    source,
    patterns: patterns.map(pattern => ({ ...pattern, activityTypeId: typeIds.get(pattern.activityTypeVersionId) })),
    startDate,
    endDate,
    candidates,
    conflicts,
    warnings: [] as string[],
    skippedMeetings,
    scheduleEffects: describeSwapEffects(base.swaps, dayPatterns, blocked),
  };
}

async function applyInstitutionTermCreation(db: RedesignDb, input: InstitutionTermOfferingInput): Promise<AppliedTermCreation> {
  return db.$transaction(async (tx) => {
    const shared = await materializeInstitutionTermOffering(tx, input);
    if (shared.conflicts.length > 0) {
      throw new DomainInvariantError("Term creation preview contains calendar conflicts; resolve them before apply");
    }
    const plan = await buildTermStartingPlan(tx, input, { ...shared, swaps: shared.scheduleEffects });
    assertReviewedStartingPlan(plan, input.startingPlanToken);
    const term = await tx.term.create({
      data: {
        courseId: input.courseId,
        institutionId: shared.institutionId,
        academicCalendarId: input.academicCalendarId,
        academicCalendarVersionId: shared.versionId,
        institutionTermName: shared.source.name,
        code: input.code,
        name: input.name,
        startDate: shared.startDate,
        endDate: shared.endDate,
        meetingPattern: legacyMeetingPattern(shared.patterns),
        clonedFromId: plan?.preview.sourceTerm?.id ?? input.clonedFromId ?? null,
      },
    });
    await tx.termMeetingPattern.createMany({
      data: shared.patterns.map((pattern) => ({
        termId: term.id,
        activityTypeVersionId: pattern.activityTypeVersionId,
        label: pattern.label,
        daysOfWeek: pattern.daysOfWeek,
        startTimeLocal: pattern.startTimeLocal,
        endTimeLocal: pattern.endTimeLocal,
        timeZone: pattern.timeZone,
        startsOn: fromIsoDate(pattern.startsOn),
        endsOn: fromIsoDate(pattern.endsOn),
      })),
    });
    await tx.calendarSlot.createMany({
      data: shared.candidates.map((candidate) => ({
        termId: term.id,
        academicCalendarEventId: candidate.academicCalendarEventId,
        date: candidate.date,
        slotType: candidate.slotType,
        label: candidate.label,
        source: candidate.source,
        instructionalCapacity: candidate.instructionalCapacity,
        capacitySource: candidate.capacitySource,
        capacityReason: candidate.capacityReason,
      })),
    });
    const persistedSlots: { id: string; date: Date }[] = plan?.activities.length
      ? await tx.calendarSlot.findMany({ where: { termId: term.id }, select: { id: true, date: true } }) : [];
    await applyTermStartingPlan(tx, term, input.instructorId, plan,
      new Map(persistedSlots.map(slot => [dateOnly(slot.date), slot.id])));
    return {
      kind: "applied" as const,
      term,
      calendarSlotCount: shared.candidates.length,
      warnings: shared.warnings,
    };
  }, input.startFrom ? { timeout: 60_000 } : undefined).catch((error: unknown) => rethrowTermWriteError(error, input.code));
}

async function loadAndValidateTermContext(tx: RedesignTx, input: CreateTermInput) {
  const course = await getOwnedCourseForInstructor(tx, input.instructorId, input.courseId);
  await assertTermCodeAvailable(tx, course.id, input.code);
  const institutions = await tx.courseInstitution.findMany({ where: { courseId: course.id } });

  const institutionId = await resolveTermInstitution(
    tx,
    { id: course.id, institutions },
    input.institutionId,
  );
  await assertInstructorInstitution(tx, course.instructorId, institutionId);
  await assertCourseInstitution(tx, input.courseId, institutionId);
  await assertCalendarInstitution(tx, input.academicCalendarId, institutionId);

  if (input.clonedFromId) {
    const source = await getOwnedTermForInstructor(tx, input.instructorId, input.clonedFromId);
    assertSameCourse(input.courseId, source.courseId, "Term cloning");
  }

  return { course, institutionId };
}

async function resolveTermInstitution(
  tx: RedesignTx,
  course: { id: string; institutions: Array<{ institutionId: string }> },
  requestedInstitutionId?: string,
) {
  if (requestedInstitutionId) return requestedInstitutionId;

  const links =
    course.institutions ??
    (await tx.courseInstitution.findMany({ where: { courseId: course.id } }));
  if (links.length === 1) return links[0].institutionId;

  throw new DomainInvariantError("Term creation requires an explicit Institution for multi-Institution Courses");
}

async function assertCourseInstitution(
  tx: RedesignTx,
  courseId: string,
  institutionId: string,
) {
  const link = await tx.courseInstitution.findUnique({
    where: { courseId_institutionId: { courseId, institutionId } },
  });
  if (!link) {
    throw new DomainInvariantError("Term Institution must be valid for the Course");
  }
}

async function assertCalendarInstitution(
  tx: RedesignTx,
  academicCalendarId: string,
  institutionId: string,
) {
  const calendar = await tx.academicCalendar.findUnique({
    where: { id_institutionId: { id: academicCalendarId, institutionId } },
  });
  if (!calendar) {
    throw new DomainInvariantError("Term Academic Calendar must belong to the selected Institution");
  }
}

export type UpdateTermInput = {
  instructorId: string;
  academicCalendarId?: string;
  code?: string;
  name?: string;
  startDate?: Date | string;
  endDate?: Date | string;
  meetingPattern?: unknown;
};

export async function updateTerm(db: RedesignDb, termId: string, input: UpdateTermInput) {
  let code = input.code ?? "";
  return db.$transaction(async (tx) => {
    const term = await getOwnedTermForInstructor(tx, input.instructorId, termId);
    if (term.status === "closed") {
      throw new DomainInvariantError("Closed Terms are read-only");
    }

    const dates = input.startDate !== undefined || input.endDate !== undefined
      ? validateTermDates(input.startDate ?? term.startDate, input.endDate ?? term.endDate)
      : undefined;
    // A Term pinned to a named institution term inherits its calendar identity
    // and dates from that source. Changing them here would detach the Term
    // from the source it shows, so it needs an explicit rebind (not built yet).
    // Legacy saved-date Terms keep editing their dates directly.
    if (term.institutionTermName) {
      const sameDay = (left: Date | string, right: Date | string) => new Date(left).getTime() === new Date(right).getTime();
      const changed = [
        input.academicCalendarId !== undefined && input.academicCalendarId !== term.academicCalendarId ? "academicCalendarId" : null,
        input.startDate !== undefined && !sameDay(dates!.startDate, term.startDate) ? "startDate" : null,
        input.endDate !== undefined && !sameDay(dates!.endDate, term.endDate) ? "endDate" : null,
      ].filter(Boolean);
      if (changed.length > 0) {
        throw new DomainInvariantError(
          `This Term is pinned to institution term "${term.institutionTermName}". ${changed.join(", ")} ${changed.length === 1 ? "is" : "are"} owned by that source and cannot be changed without rebinding the Term.`,
        );
      }
    }
    code = input.code ?? term.code;
    await assertTermCodeAvailable(tx, term.courseId, code, term.id);

    if (input.academicCalendarId) {
      await assertCalendarInstitution(tx, input.academicCalendarId, term.institutionId);
    }

    return tx.term.update({
      where: { id: termId },
      data: {
        academicCalendarId: input.academicCalendarId,
        code: input.code,
        name: input.name,
        startDate: input.startDate === undefined ? undefined : dates!.startDate,
        endDate: input.endDate === undefined ? undefined : dates!.endDate,
        meetingPattern: input.meetingPattern,
      },
    });
  }).catch((error: unknown) => rethrowTermWriteError(error, code));
}

// Term deletion is the ordinary archive lifecycle action (design §2 "Archive
// versus hard removal"): the frozen contract exposes no separate guarded
// hard-removal command for Term, so DELETE sets archivedAt rather than
// physically removing rows that historical Sessions/Coverage may reference.
export async function archiveTerm(db: RedesignDb, instructorId: string, termId: string) {
  return db.$transaction(async (tx) => {
    await lockTermRow(tx, termId);
    const term = await getOwnedTermForInstructor(tx, instructorId, termId);
    if (term.status !== "planned") throw new DomainInvariantError("Only planned Terms can be deleted");
    const [deliveredActivity, deliveredModule] = await Promise.all([
      tx.termActivity.findFirst({ where: { termId, deliveredRevisionId: { not: null } }, select: { id: true } }),
      tx.termLearningModule.findFirst({ where: { termId, deliveredLearningModuleVersionId: { not: null } }, select: { id: true } }),
    ]);
    if (deliveredActivity || deliveredModule) throw new DomainInvariantError("Terms with delivered history cannot be deleted");
    if (term.archivedAt) return term;
    return tx.term.update({ where: { id: termId }, data: { archivedAt: new Date() } });
  });
}
