import { Prisma } from "@prisma/client";
import { localDate } from "@/lib/term-revision-rules";
import { seedDemoEffort } from "./demo-effort";
import { ExemplarImportService } from "./exemplar-import-service";
import { demoMeetingPatterns, demoTimeZone, genericDemoExemplarSnapshot } from "./demo-exemplar-content";
import { applyMeetingPlacement, previewMeetingPlacement } from "./meeting-placement-service";
import { applyMilestoneDating, previewMilestoneDating } from "./milestone-dating-service";
import { createAcademicCalendarVersion, previewTermCalendar, applyTermCalendar } from "./academic-calendar-service";
import { createAcademicCalendar, createInstitution } from "./course-service";
import { batches } from "./db-batches";
import { ConcurrencyConflictError, DomainInvariantError, NotFoundError } from "./errors";
import { assertSameCourse } from "./invariants";
import { adoptLearningModulesForTerm } from "./offering-service";
import { getOwnedTermForInstructor, lockTermRow } from "./ownership-service";
import {
  applyTermActivityAdoption, createRevisionSnapshots, previewTermActivityAdoption, revisionInclude,
} from "./term-activity-service";
import type { RedesignDb, RedesignTx } from "./types";

const DEMO_KEY = "generic-demo-v2";

const DAY_MS = 86_400_000;


export type DemoSemester = {
  season: "Spring" | "Fall";
  year: number;
  name: string;
  code: string;
  academicYear: string;
  startDate: Date;
  endDate: Date;
  inProgress: boolean;
};

/** The first date on or after `from` that falls on `weekday` (0 = Sunday). */
function onOrAfter(from: Date, weekday: number) {
  return new Date(from.getTime() + ((weekday - from.getUTCDay() + 7) % 7) * DAY_MS);
}

// The Demo Institution is not a real one, so its dates come from weekday rules
// that resemble a common North American semester, not from any registrar.
// Spring classes begin on the Tuesday after the third Monday of January. Fall
// classes begin on the first Wednesday of September. Classes end on the Friday
// of the fifteenth calendar week.
function semesterDates(season: "Spring" | "Fall", year: number) {
  const startDate = season === "Spring"
    ? new Date(onOrAfter(new Date(Date.UTC(year, 0, 15)), 1).getTime() + DAY_MS)
    : onOrAfter(new Date(Date.UTC(year, 8, 1)), 3);
  const endDate = onOrAfter(new Date(startDate.getTime() + 14 * 7 * DAY_MS), 5);
  return { startDate, endDate };
}

/**
 * The demo's two Terms on `today`: the semester in progress, or the next one
 * to begin when none is, followed by the semester after it.
 */
export function demoSemesters(today: Date): [DemoSemester, DemoSemester] {
  const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const year = day.getUTCFullYear();
  const candidates = [
    { season: "Spring" as const, year },
    { season: "Fall" as const, year },
    { season: "Spring" as const, year: year + 1 },
    { season: "Fall" as const, year: year + 1 },
  ].map((candidate) => ({ ...candidate, ...semesterDates(candidate.season, candidate.year) }));
  const first = candidates.findIndex((candidate) => day <= candidate.endDate);
  const [current, next] = candidates.slice(first, first + 2).map((semester) => ({
    ...semester,
    name: `${semester.season} ${semester.year}`,
    code: `${semester.season === "Fall" ? "FA" : "SP"}${String(semester.year).slice(-2)}`,
    academicYear: semester.season === "Fall"
      ? `${semester.year}-${semester.year + 1}`
      : `${semester.year - 1}-${semester.year}`,
    inProgress: day >= semester.startDate,
  }));
  return [current, next];
}

export function demoCalendarEvents(academicYear: string) {
  const [fall, spring] = academicYear.split("-").map(Number);
  const holiday = (label: string, date: Date) => ({ eventType: "holiday" as const, label, startsOn: date, endsOn: date });
  const recess = (label: string, date: Date, days: number) => ({
    eventType: "break_day" as const, label, startsOn: date, endsOn: new Date(date.getTime() + (days - 1) * DAY_MS),
  });
  const novemberHoliday = onOrAfter(new Date(Date.UTC(fall, 10, 22)), 4);
  return [
    holiday("September Holiday", onOrAfter(new Date(Date.UTC(fall, 8, 1)), 1)),
    holiday("November Observance", new Date(Date.UTC(fall, 10, 11))),
    holiday("Late-November Holiday", novemberHoliday),
    recess("Fall Recess", new Date(novemberHoliday.getTime() + DAY_MS), 2),
    holiday("January Holiday", onOrAfter(new Date(Date.UTC(spring, 0, 15)), 1)),
    holiday("February Holiday", onOrAfter(new Date(Date.UTC(spring, 1, 15)), 1)),
    recess("Spring Recess", onOrAfter(new Date(Date.UTC(spring, 2, 8)), 1), 7),
  ];
}

async function readDemoPatterns(context: DemoTermContext) {
  const types: { activityTypeVersionId: string; activityTypeVersion: { label: string } }[] =
    await context.tx.courseActivityTypeVersion.findMany({
      where: { courseId: context.courseId, activityTypeVersion: { activityType: { behaviorFamily: "meeting" } } },
      select: { activityTypeVersionId: true, activityTypeVersion: { select: { label: true } } },
      orderBy: { activityTypeVersionId: "asc" },
    });
  // Earlier default seeds can still add missing Terms using their single meeting type.
  const legacy = types.find(type => type.activityTypeVersion.label === "Class Meeting");
  const full = demoMeetingPatterns.every(pattern => types.some(type => type.activityTypeVersion.label === pattern.label));
  if (!full && legacy) return {
    full, patterns: [{
      key: "lecture", activityTypeVersionId: legacy.activityTypeVersionId, label: "Class Meeting",
      days: ["monday", "wednesday", "friday"], start: "10:00", end: "10:50", timeZone: "UTC",
    }],
  };
  if (!full) throw new DomainInvariantError("Demo Course is missing a meeting Activity Type");
  return {
    full, patterns: demoMeetingPatterns.map(pattern => ({
      ...pattern, timeZone: demoTimeZone,
      activityTypeVersionId: types.find(type => type.activityTypeVersion.label === pattern.label)!.activityTypeVersionId,
    })),
  };
}

type DemoTermContext = {
  tx: RedesignTx;
  nestedDb: RedesignDb;
  instructorId: string;
  courseId: string;
  institutionId: string;
};

/**
 * Creates the Term for `semester` unless the Course already has a Term with
 * that code. Returns the new Term's id, or null when the Term exists.
 */
async function ensureDemoTerm(context: DemoTermContext, semester: DemoSemester, getSchedule: () => ReturnType<typeof readDemoPatterns>): Promise<string | null> {
  const { tx, nestedDb, instructorId, courseId, institutionId } = context;
  const existing = await tx.term.findUnique({
    where: { courseId_code: { courseId, code: semester.code } },
    select: { id: true },
  });
  if (existing) return null;
  const { full, patterns } = await getSchedule();

  // One Academic Calendar serves both semesters of an academic year.
  let calendar = await tx.academicCalendar.findFirst({
    where: { institutionId, academicYear: semester.academicYear },
    orderBy: { version: "desc" },
    select: { id: true, name: true },
  });
  let version = calendar && await tx.academicCalendarVersion.findFirst({
    where: { academicCalendarId: calendar.id },
    orderBy: { version: "desc" },
    select: { id: true },
  });
  if (!calendar) {
    calendar = await createAcademicCalendar(nestedDb, {
      instructorId,
      institutionId,
      name: `Demo Calendar ${semester.academicYear}`,
      academicYear: semester.academicYear,
    });
  }
  if (!version) {
    ({ version } = await createAcademicCalendarVersion(nestedDb, {
      instructorId,
      academicCalendarId: calendar.id,
      name: calendar.name,
      academicYear: semester.academicYear,
      events: full ? demoCalendarEvents(semester.academicYear) : [],
    }));
  }

  // The demo controls the Course, calendar and date rules. Create the row
  // first so the modern calendar service can materialize holiday-aware slots.
  const term = await tx.term.create({
    data: {
      courseId, institutionId, academicCalendarId: calendar.id, academicCalendarVersionId: version.id,
      code: semester.code, name: semester.name, startDate: semester.startDate, endDate: semester.endDate,
      status: semester.inProgress ? "active" : "planned",
      meetingPattern: { roles: patterns.map(({ key, label, days }) => ({
        roleKey: key, label, sessionType: key, days,
      })) },
    },
    select: { id: true },
  });

  const meetingPatterns = patterns.map(({ activityTypeVersionId, label, days, start, end, timeZone }) => ({
    activityTypeVersionId, label, daysOfWeek: days, startTimeLocal: start, endTimeLocal: end, timeZone,
    startsOn: semester.startDate.toISOString().slice(0, 10),
    endsOn: semester.endDate.toISOString().slice(0, 10),
  }));
  const calendarPreview = await previewTermCalendar(nestedDb, { instructorId, termId: term.id, meetingPatterns });
  // A recurring pattern still spans holidays and recess. Calendar apply keeps
  // those blocked slots, and the placement service skips them.
  if (calendarPreview.conflicts.some((conflict: { code: string }) => conflict.code !== "meeting_day_blocked")) {
    throw new DomainInvariantError("Demo Term calendar has conflicts");
  }
  await applyTermCalendar(nestedDb, {
    instructorId, termId: term.id, meetingPatterns,
    previewToken: calendarPreview.previewToken,
    expectedCurrentCalendarSlotCount: calendarPreview.expectedCurrentCalendarSlotCount,
  });
  return term.id;
}

/**
 * Adopts the Course's Learning Modules, Activities, and undated template milestones into a new Term.
 * A new demo Course requires a current version on every module. An existing
 * Course can hold the instructor's own draft-only modules; those are skipped.
 */
async function adoptDemoCourseContent(context: DemoTermContext, termId: string, requireEveryModule: boolean) {
  const { tx, nestedDb, instructorId, courseId } = context;
  const modules: Array<{ id: string; currentVersionId: string | null }> = await tx.learningModule.findMany({
    where: { courseId },
    select: { id: true, currentVersionId: true },
    orderBy: { stableCode: "asc" },
  });
  const selections = modules.flatMap(learningModule => {
    if (!learningModule.currentVersionId) {
      if (requireEveryModule) throw new DomainInvariantError("Demo Learning Module has no current version");
      return [];
    }
    return [{ learningModuleId: learningModule.id, learningModuleVersionId: learningModule.currentVersionId }];
  }).map((selection, index) => ({ ...selection, sequence: index + 1 }));
  if (selections.length === 0) return;
  const offerings = await adoptLearningModulesForTerm(nestedDb, { instructorId, termId, selections });
  const learningModuleVersionSelections = offerings.map(offering => ({
    termLearningModuleId: offering.id, learningModuleVersionId: offering.learningModuleVersionId,
  }));
  const adoption = { instructorId, termId, learningModuleVersionSelections, crossCuttingSelections: [] };
  const adoptionPreview = await previewTermActivityAdoption(nestedDb, adoption);
  await applyTermActivityAdoption(nestedDb, {
    ...adoption,
    previewToken: adoptionPreview.previewToken,
    expectedCurrentActivityCount: adoptionPreview.expectedCurrentActivityCount,
  });
}

async function scheduleDemoActivities(context: DemoTermContext, semester: DemoSemester, termId: string, requireEveryModule: boolean) {
  const { nestedDb, instructorId } = context;
  const datingInput = { instructorId, termId };
  // Populate the whole plan even when the semester is already in progress.
  const placementInput = { ...datingInput, defaultMeetingTime: null, now: () => semester.startDate };
  const placement = await previewMeetingPlacement(nestedDb, placementInput);
  if (requireEveryModule && placement.unplacedMeetings.length) {
    throw new DomainInvariantError("Demo Term does not have enough class days for its meetings");
  }
  if (placement.placements.length) {
    await applyMeetingPlacement(nestedDb, { ...placementInput, previewToken: placement.previewToken });
  }
  const dating = await previewMilestoneDating(nestedDb, datingInput);
  if (dating.dates.length || dating.creates.length) {
    await applyMilestoneDating(nestedDb, { ...datingInput, previewToken: dating.previewToken });
  }
}

/** Records example history in a newly populated demo Term, inside the load transaction. */
export async function recordDemoMeetingDelivery(
  tx: RedesignTx,
  { instructorId, termId, today }: { instructorId: string; termId: string; today: Date },
) {
  const pattern = await tx.termMeetingPattern.findFirst({
    where: { termId },
    orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    select: { timeZone: true },
  });
  const timeZone = pattern?.timeZone;
  const loadDay = localDate(today, timeZone)!;
  const include = {
    activity: { select: { stableCode: true } },
    activityTypeVersion: { select: { activityType: { select: { behaviorFamily: true } } } },
    revisions: { orderBy: { revision: "desc" }, take: 1, select: { revision: true } },
    plannedRevision: { include: {
      meetingDetail: { select: {
        calendarSlotId: true, startsAt: true, endsAt: true, status: true,
        modality: true, overrideReason: true, overrideEvidence: true,
        calendarSlot: { select: { termId: true } },
      } },
      topicActions: {
        orderBy: revisionInclude.topicActions.orderBy,
        include: { topicVersion: { select: { topic: { select: {
          stableCode: true, courseId: true, course: { select: { instructorId: true } },
        } } } } },
      },
      milestones: revisionInclude.milestones,
    } },
  } satisfies Prisma.TermActivityInclude;
  const activities: Prisma.TermActivityGetPayload<{ include: typeof include }>[] = await tx.termActivity.findMany({
    where: {
      termId, archivedAt: null, deliveredRevisionId: null,
      plannedRevision: { meetingDetail: { calendarSlotId: { not: null }, startsAt: { not: null } } },
    },
    include,
  });

  const eligible = activities.filter(activity => {
    const meeting = activity.plannedRevision!.meetingDetail!;
    return meeting.status !== "canceled" && localDate(meeting.startsAt, timeZone)! < loadDay;
  });
  if (!eligible.length) return;

  await lockTermRow(tx, termId);
  const term = await getOwnedTermForInstructor(tx, instructorId, termId);
  if (term.status !== "active") {
    throw new DomainInvariantError("Delivered revisions may only be created for active Terms");
  }

  const snapshots = eligible.map(activity => {
    const planned = activity.plannedRevision!;
    const { calendarSlot, ...meeting } = planned.meetingDetail!;
    if (activity.activityTypeVersion.activityType.behaviorFamily !== "meeting") {
      throw new DomainInvariantError("Revision detail family must match the Activity family");
    }
    if (calendarSlot?.termId !== term.id) throw new NotFoundError("Calendar slot not found");

    // The module's synthesis still practices Execution State before its check.
    const skippedPractice = activity.activity.stableCode === "ACT-LAB-01"
      ? planned.topicActions.find(action => action.action === "practiced" && action.topicVersion.topic.stableCode === "TOPIC-01-03")
      : undefined;
    const topicActions = planned.topicActions.filter(action => action.id !== skippedPractice?.id);
    for (const { topicVersion: { topic } } of topicActions) {
      if (topic.course?.instructorId !== instructorId) throw new NotFoundError("Topic version not found");
      assertSameCourse(term.courseId, topic.courseId, "Term Activity topic action");
    }
    return {
      termActivityId: activity.id,
      baseActivityVersionId: activity.plannedActivityVersionId,
      revision: (activity.revisions[0]?.revision ?? 0) + 1,
      title: planned.title,
      summary: planned.summary,
      createdByInstructorId: instructorId,
      detail: { behaviorFamily: "meeting" as const, ...meeting },
      changeReason: skippedPractice
        ? "Notebook setup took longer than expected, so the Execution State practice did not fit."
        : null,
      topicActions,
      milestones: planned.milestones,
      inheritedMilestones: planned.milestones,
    };
  });

  const conflictMessage = "The Term Activity changed while this edit was in progress";
  try {
    const revisions = await createRevisionSnapshots(tx, snapshots);
    const updates = revisions.map((revision, index) => Prisma.sql`(
      ${revision.termActivityId}::uuid, ${eligible[index].plannedRevisionId}::uuid,
      ${revision.baseActivityVersionId}::uuid, ${revision.id}::uuid, ${snapshots[index].detail.status}::text
    )`);
    for (const batch of batches(updates)) {
      const count = await tx.$executeRaw(Prisma.sql`
        UPDATE term_activities AS target
        SET delivered_revision_id = source.revision_id, lifecycle_state = source.lifecycle_state,
            updated_at = ${new Date().toISOString()}::timestamptz AT TIME ZONE 'UTC'
        FROM (VALUES ${Prisma.join(batch)}) AS source(id, expected_plan, base_version_id, revision_id, lifecycle_state)
        WHERE target.id = source.id AND target.term_id = ${term.id}::uuid
          AND target.planned_revision_id = source.expected_plan
          AND target.planned_activity_version_id = source.base_version_id
          AND target.delivered_revision_id IS NULL AND target.archived_at IS NULL
      `);
      if (count !== batch.length) throw new ConcurrencyConflictError(conflictMessage);
    }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConcurrencyConflictError(conflictMessage);
    }
    throw error;
  }
}

/**
 * Gives a demo Course the Terms that are current and next on `today`. A Term
 * that the Course already has, matched by code, is left as it is. Runs inside
 * the caller's transaction.
 */
export async function ensureDemoTerms(
  tx: RedesignTx,
  input: {
    instructorId: string; courseId: string; institutionId: string; today: Date;
    requireEveryModule: boolean; recordMeetingDelivery?: boolean;
  },
): Promise<void> {
  const nestedDb: RedesignDb = { $transaction: async (fn) => fn(tx) };
  const context: DemoTermContext = {
    tx, nestedDb, instructorId: input.instructorId, courseId: input.courseId, institutionId: input.institutionId,
  };
  const [current, next] = demoSemesters(input.today);
  // The current Term is populated so pacing views have content. The next Term
  // has its calendar only, so adoption is still there for the instructor to do.
  let schedule: ReturnType<typeof readDemoPatterns> | undefined;
  const getSchedule = () => schedule ??= readDemoPatterns(context);
  const currentTermId = await ensureDemoTerm(context, current, getSchedule);
  if (currentTermId) {
    await adoptDemoCourseContent(context, currentTermId, input.requireEveryModule);
    if ((await getSchedule()).full) {
      await scheduleDemoActivities(context, current, currentTermId, input.requireEveryModule);
      if (input.recordMeetingDelivery) {
        await recordDemoMeetingDelivery(tx, { instructorId: input.instructorId, termId: currentTermId, today: input.today });
      }
    }
  }
  await ensureDemoTerm(context, next, getSchedule);
}

export async function loadDemoCourse(
  db: RedesignDb,
  instructorId: string,
  importer: Pick<ExemplarImportService, "apply"> = new ExemplarImportService(),
  today: Date = new Date(),
): Promise<{ courseId: string; created: boolean }> {
  return db.$transaction(async (tx: RedesignTx) => {
    // Serialize demo loads for this Instructor. The transaction also rolls back
    // the new Course if its exemplar import fails.
    await tx.$queryRaw`SELECT id FROM instructors WHERE id = ${instructorId}::uuid FOR UPDATE`;
    const nestedDb: RedesignDb = { $transaction: async (fn) => fn(tx) };
    const institutionName = `Demo Institution v2 (${instructorId})`;
    const existing = await tx.course.findUnique({
      where: { instructorId_demoKey: { instructorId, demoKey: DEMO_KEY } },
      select: { id: true },
    });

    let courseId: string;
    let institutionId: string;
    if (existing) {
      // A repeat load adds the current and next Term when time has moved past
      // the Terms of the first load. It changes nothing else in the Course.
      const link = await tx.courseInstitution.findFirst({
        // Find the Institution by this Instructor's membership; another
        // Instructor may now hold an Institution with the same name.
        where: {
          courseId: existing.id,
          institution: { name: institutionName, instructors: { some: { instructorId, status: "active" } } },
        },
        select: { institutionId: true },
      });
      if (!link) return { courseId: existing.id, created: false };
      courseId = existing.id;
      institutionId = link.institutionId;
    } else {
      const instructor = await tx.instructor.update({
        where: { id: instructorId },
        data: { nextCourseSerial: { increment: 1 } },
        select: { nextCourseSerial: true },
      });
      const course = await tx.course.create({
        data: {
          instructorId,
          demoKey: DEMO_KEY,
          shortId: (instructor.nextCourseSerial - 1).toString().padStart(3, "0"),
          title: genericDemoExemplarSnapshot.course.title,
          number: genericDemoExemplarSnapshot.course.number,
          description: genericDemoExemplarSnapshot.course.description,
        },
      });
      const imported = await importer.apply(
        nestedDb,
        {
          instructorId,
          courseId: course.id,
          snapshot: genericDemoExemplarSnapshot,
        },
      );
      if (imported.ambiguities.length > 0) {
        throw new DomainInvariantError("Demo Course import contains ambiguities");
      }

      await seedDemoEffort(tx, course.id);

      // A dedicated demo Institution keeps calendar and membership writes scoped
      // to this Instructor even when their ordinary Institution is shared.
      const institution = await createInstitution(nestedDb, { instructorId, name: institutionName });
      await tx.courseInstitution.create({ data: { courseId: course.id, institutionId: institution.id } });
      courseId = course.id;
      institutionId = institution.id;
    }

    await ensureDemoTerms(tx, {
      instructorId, courseId, institutionId, today, requireEveryModule: !existing, recordMeetingDelivery: true,
    });
    return { courseId, created: !existing };
  }, { timeout: 300_000, maxWait: 30_000 });
}
