// Real-database check of swap-aware meeting placement and the revision move
// resolver. A Tuesday follows the Monday schedule: automatic placement must use
// Monday's eligibility and time on it, store Tuesday as the date, and leave the
// calendar with no gap on that day. Run it against a disposable local
// database whose name passes the seed guard:
//   npx tsx scripts/test-swap-placement-db.ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import {
  applyMeetingPlacement,
  applyTermCreation,
  createAcademicCalendar,
  createCourse,
  createInstitution,
  findOrCreateInstitutionTerm,
  listTermActivitiesForTermWithRevisions,
  previewMeetingPlacement,
  previewTermActivityRevision,
} from "../src/services/redesign";
import {
  toCalendarSlotDto,
  toTermActivityDto,
  toTermActivityRevisionDto,
  toTermCalendarExceptionDto,
  toTermMeetingPatternDto,
} from "../src/lib/redesign-serializers";
import { buildTermCalendarModel, effectiveWeekdayMap } from "../src/lib/term-calendar";
import { resolveMeetingZone } from "../src/lib/meeting-zone";

const iso = (value: Date) => value.toISOString().slice(0, 10);

async function main() {
  assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
  const db = new PrismaClient();
  try {
    const run = randomUUID().slice(0, 8);
    const owner = await db.instructor.create({ data: { email: `swap-${run}@example.test`, name: "Swap" } });
    const institution = await createInstitution(db, { instructorId: owner.id, name: `State U ${run}` });
    const calendar = await createAcademicCalendar(db, {
      instructorId: owner.id, institutionId: institution.id, name: "Main", academicYear: "2026-27",
    });
    const meetingType = async (label: string) => {
      const type = await db.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "meeting" } });
      const version = await db.activityTypeVersion.create({
        data: { activityTypeId: type.id, revision: 1, label, createdByInstructorId: owner.id },
      });
      return version.id;
    };
    const lectureType = await meetingType("Lecture");
    const labType = await meetingType("Lab");
    const course = await createCourse(db, { instructorId: owner.id, title: "Swap Course", number: "100", institutionIds: [institution.id] });
    await db.courseActivityTypeVersion.createMany({
      data: [lectureType, labType].map((activityTypeVersionId) => ({ courseId: course.id, activityTypeVersionId })),
    });

    // Tuesday 2027-02-16 follows the Monday schedule (Monday 02-15 is a holiday).
    await findOrCreateInstitutionTerm(db, {
      instructorId: owner.id, academicCalendarId: calendar.id, name: "Spring 2027",
      instructionalStart: "2027-02-08", instructionalEnd: "2027-02-26",
      holidays: [{ label: "Presidents Day", startsOn: "2027-02-15", endsOn: "2027-02-15" }],
      swaps: [{ date: "2027-02-16", effectiveWeekday: 1 }],
    });
    const { term } = await applyTermCreation(db, {
      instructorId: owner.id, courseId: course.id, institutionId: institution.id, academicCalendarId: calendar.id,
      code: "SP27", name: "SP27", institutionTerm: { name: "Spring 2027" },
      meetingPatterns: [
        { activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York" },
        { activityTypeVersionId: labType, label: "Lab", daysOfWeek: ["tuesday"], startTimeLocal: "14:00", endTimeLocal: "15:50", timeZone: "America/New_York" },
      ],
    });
    const slots = () => db.calendarSlot.findMany({ where: { termId: term.id }, include: { academicCalendarEvent: true }, orderBy: { date: "asc" } });
    const swapSlot = (await slots()).find((slot) => iso(slot.date) === "2027-02-16")!;
    assert.equal(swapSlot.slotType, "class_day");
    assert.equal(swapSlot.academicCalendarEvent?.effectiveWeekday, 1);

    // An undated Monday lecture and an undated Tuesday lab, both in one Learning Module.
    const learningModule = await db.learningModule.create({ data: { courseId: course.id, stableCode: `m-${run}` } });
    const moduleVersion = await db.learningModuleVersion.create({
      data: { learningModuleId: learningModule.id, revision: 1, title: "Module", createdByInstructorId: owner.id },
    });
    const termModule = await db.termLearningModule.create({
      data: { termId: term.id, courseId: course.id, learningModuleId: learningModule.id, learningModuleVersionId: moduleVersion.id, sequence: 1 },
    });
    const undated = async (typeVersionId: string, label: string) => {
      const activity = await db.activity.create({ data: { courseId: course.id, stableCode: `a-${randomUUID()}` } });
      const version = await db.activityVersion.create({
        data: { activityId: activity.id, revision: 1, title: label, activityTypeVersionId: typeVersionId, createdByInstructorId: owner.id, meetingDetail: { create: {} } },
      });
      const row = await db.termActivity.create({
        data: {
          termId: term.id, courseId: course.id, activityId: activity.id, plannedActivityVersionId: version.id,
          activityTypeVersionId: typeVersionId, adoptedLabel: label, termLearningModuleId: termModule.id,
        },
      });
      const revision = await db.termActivityRevision.create({
        data: { termActivityId: row.id, revision: 1, baseActivityVersionId: version.id, title: label, meetingDetail: { create: { status: "scheduled" } } },
      });
      await db.termActivity.update({ where: { id: row.id }, data: { plannedRevisionId: revision.id } });
      return row.id;
    };
    const lectureId = await undated(lectureType, "Lecture");
    const labId = await undated(labType, "Lab");

    const calendarModel = async (today: string) => {
      const loaded = await listTermActivitiesForTermWithRevisions(db, owner.id, term.id);
      const [slotRows, patterns, exceptions] = await Promise.all([
        slots(),
        db.termMeetingPattern.findMany({ where: { termId: term.id } }),
        db.termCalendarException.findMany({ where: { termId: term.id } }),
      ]);
      return buildTermCalendarModel({
        today, timeZone: "America/New_York", termStart: "2027-02-08", termEnd: "2027-03-02",
        calendarSlots: slotRows.map(toCalendarSlotDto),
        meetingPatterns: patterns.map(toTermMeetingPatternDto),
        exceptions: exceptions.map(toTermCalendarExceptionDto),
        termActivities: loaded.termActivities.map(toTermActivityDto),
        revisionsByTermActivityId: Object.fromEntries(
          Object.entries(loaded.revisionsByTermActivityId).map(([id, pair]) => [id, {
            planned: pair.planned ? toTermActivityRevisionDto(pair.planned) : null,
            delivered: pair.delivered ? toTermActivityRevisionDto(pair.delivered) : null,
          }]),
        ),
      });
    };
    const gapKeys = (model: Awaited<ReturnType<typeof calendarModel>>) =>
      model.gaps.map((gap) => `${gap.date}:${gap.typeLabel}`).sort();

    // Before placement the calendar has a Lecture gap on the swapped Tuesday and no Lab gap there.
    const before = await calendarModel("2027-02-10");
    assert.deepEqual(gapKeys(before), ["2027-02-08:Lecture", "2027-02-09:Lab", "2027-02-16:Lecture", "2027-02-22:Lecture", "2027-02-23:Lab"]);

    // 1. Preview on 2027-02-10: the lecture takes the swapped Tuesday at Monday's time; the lab skips it.
    const now = () => new Date("2027-02-10T12:00:00Z");
    const input = { instructorId: owner.id, termId: term.id, defaultMeetingTime: null, now };
    const preview = await previewMeetingPlacement(db, input);
    const summary = preview.placements.map((p) => [p.termActivityId === lectureId ? "lecture" : "lab", p.date, p.startsAt.toISOString(), p.endsAt?.toISOString()]);
    assert.deepEqual(summary, [
      ["lecture", "2027-02-16", "2027-02-16T14:00:00.000Z", "2027-02-16T15:15:00.000Z"],
      ["lab", "2027-02-23", "2027-02-23T19:00:00.000Z", "2027-02-23T20:50:00.000Z"],
    ]);
    assert.equal(preview.placements.find((p) => p.date === "2027-02-16")!.calendarSlotId, swapSlot.id);
    assert.equal(preview.placements.filter((p) => p.date === "2027-02-16").length, 1);

    // 2. Apply stores Tuesday as the actual date and the swap slot, with Monday's 09:00 Eastern.
    const applied = await applyMeetingPlacement(db, { ...input, previewToken: preview.previewToken });
    assert.equal(applied.placedCount, 2);
    const stored = async (id: string) => {
      const row = await db.termActivity.findUniqueOrThrow({ where: { id }, include: { plannedRevision: { include: { meetingDetail: true } } } });
      return row.plannedRevision!.meetingDetail!;
    };
    const lecture = await stored(lectureId);
    assert.equal(lecture.startsAt!.toISOString(), "2027-02-16T14:00:00.000Z");
    assert.equal(lecture.calendarSlotId, swapSlot.id);
    assert.equal(new Date(lecture.startsAt!).getUTCDay(), 2, "the stored date is the actual Tuesday");
    const lab = await stored(labId);
    assert.equal(lab.startsAt!.toISOString(), "2027-02-23T19:00:00.000Z");
    assert.notEqual(lab.calendarSlotId, swapSlot.id, "the lab is not placed on the swapped Tuesday");

    // 3. The calendar reconciles on reload: the swapped Tuesday holds the lecture and has no gap.
    const after = await calendarModel("2027-02-10");
    assert.deepEqual(gapKeys(after), ["2027-02-08:Lecture", "2027-02-09:Lab", "2027-02-22:Lecture"]);
    assert.deepEqual(
      (after.entriesByDate.get("2027-02-16") ?? []).filter((e) => e.kind === "meeting").map((e) => e.kind === "meeting" && e.typeLabel),
      ["Lecture"],
    );
    assert.equal((after.entriesByDate.get("2027-02-16") ?? []).some((e) => e.kind === "gap"), false);
    // Placing again finds nothing left for the placed meetings (the preview is stable across the reload).
    const again = await previewMeetingPlacement(db, input);
    assert.equal(again.placements.length, 0);
    assert.equal(again.emptySlots.some((slot) => slot.date === "2027-02-16"), false);

    // 4. A default meeting time on a Tuesday swap stores the taught weekday, not the actual one.
    const defaultsCourse = await createCourse(db, { instructorId: owner.id, title: "Default Course", number: "101", institutionIds: [institution.id] });
    await db.courseActivityTypeVersion.create({ data: { courseId: defaultsCourse.id, activityTypeVersionId: lectureType } });
    const defaultsTerm = (await applyTermCreation(db, {
      instructorId: owner.id, courseId: defaultsCourse.id, institutionId: institution.id, academicCalendarId: calendar.id,
      code: "SP27D", name: "SP27D", institutionTerm: { name: "Spring 2027" },
      meetingPatterns: [{ activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York" }],
    })).term;
    await db.termMeetingPattern.deleteMany({ where: { termId: defaultsTerm.id } });
    const defaultModule = await db.learningModule.create({ data: { courseId: defaultsCourse.id, stableCode: `d-${run}` } });
    const defaultModuleVersion = await db.learningModuleVersion.create({
      data: { learningModuleId: defaultModule.id, revision: 1, title: "Module", createdByInstructorId: owner.id },
    });
    const defaultTermModule = await db.termLearningModule.create({
      data: { termId: defaultsTerm.id, courseId: defaultsCourse.id, learningModuleId: defaultModule.id, learningModuleVersionId: defaultModuleVersion.id, sequence: 1 },
    });
    const dActivity = await db.activity.create({ data: { courseId: defaultsCourse.id, stableCode: `da-${randomUUID()}` } });
    const dVersion = await db.activityVersion.create({
      data: { activityId: dActivity.id, revision: 1, title: "Lecture", activityTypeVersionId: lectureType, createdByInstructorId: owner.id, meetingDetail: { create: {} } },
    });
    const dRow = await db.termActivity.create({
      data: { termId: defaultsTerm.id, courseId: defaultsCourse.id, activityId: dActivity.id, plannedActivityVersionId: dVersion.id, activityTypeVersionId: lectureType, adoptedLabel: "Lecture", termLearningModuleId: defaultTermModule.id },
    });
    const dRevision = await db.termActivityRevision.create({
      data: { termActivityId: dRow.id, revision: 1, baseActivityVersionId: dVersion.id, title: "Lecture", meetingDetail: { create: { status: "scheduled" } } },
    });
    await db.termActivity.update({ where: { id: dRow.id }, data: { plannedRevisionId: dRevision.id } });
    const defaultInput = {
      instructorId: owner.id, termId: defaultsTerm.id, now,
      defaultMeetingTime: { startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York" },
    };
    const defaultPreview = await previewMeetingPlacement(db, defaultInput);
    assert.deepEqual(defaultPreview.placements.map((p) => p.date), ["2027-02-16"]);
    await applyMeetingPlacement(db, { ...defaultInput, previewToken: defaultPreview.previewToken });
    const defaultPatterns = await db.termMeetingPattern.findMany({ where: { termId: defaultsTerm.id } });
    assert.deepEqual(defaultPatterns.map((p) => p.daysOfWeek), [["monday"]], "the stored pattern keeps the taught Monday, not the swap's Tuesday");

    // 5. The revision server resolves a move with every swap weekday loaded. The type has two
    //    patterns in different zones. 2027-02-17T03:30Z is Wednesday 16:30 in Auckland and
    //    Tuesday 22:30 in New York; only the New York date is a swap date that follows Monday.
    await db.termMeetingPattern.deleteMany({ where: { termId: term.id, activityTypeVersionId: lectureType } });
    await db.termMeetingPattern.createMany({
      data: [
        { termId: term.id, activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "Pacific/Auckland", startsOn: new Date("2027-02-08"), endsOn: new Date("2027-02-26") },
        { termId: term.id, activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York", startsOn: new Date("2027-02-09"), endsOn: new Date("2027-02-26") },
      ],
    });
    const movedAt = "2027-02-17T03:30:00.000Z";
    const moved = await previewTermActivityRevision(db, {
      instructorId: owner.id, termActivityId: lectureId, advancePointer: "planned",
      draft: { title: "Lecture", detail: { behaviorFamily: "meeting", startsAt: new Date(movedAt), endsAt: new Date("2027-02-17T04:45:00.000Z"), status: "scheduled" } },
    });
    // The calendar's own resolver, on the same inputs, names the same date and slot.
    const slotDtos = (await slots()).map(toCalendarSlotDto);
    const typeId = (await db.activityTypeVersion.findUniqueOrThrow({ where: { id: lectureType } })).activityTypeId;
    const patternRows = await db.termMeetingPattern.findMany({ where: { termId: term.id } });
    const calendarDate = resolveMeetingZone({
      typeKey: typeId,
      patterns: patternRows.map((p) => ({ id: p.id, typeKey: typeId, daysOfWeek: p.daysOfWeek, startsOn: iso(p.startsOn), endsOn: iso(p.endsOn), timeZone: p.timeZone })),
      termTimeZone: patternRows[0]!.timeZone,
      startsAt: movedAt,
      effectiveWeekdays: effectiveWeekdayMap(slotDtos),
    }).date;
    assert.equal(calendarDate, "2027-02-16");
    assert.equal(moved.proposedRevision.meetingDetail?.calendarSlotId, swapSlot.id);
    // Without the swap weekdays the same instant lands on a day with no slot.
    assert.equal(slotDtos.find((slot) => slot.date === "2027-02-17"), undefined);

    // 6. A Term in Auckland with no Lab pattern, and an instructor whose preset is New York. The
    //    existing Lab (2027-03-17T03:30Z) is Wednesday in Auckland and Tuesday in New York. Apply
    //    saves the New York Lab pattern, so preview must treat Tuesday as taken: the next Lab goes to
    //    Wednesday, and after Apply and a reload the two Labs sit on different dates.
    await findOrCreateInstitutionTerm(db, {
      instructorId: owner.id, academicCalendarId: calendar.id, name: "Auckland 2027",
      instructionalStart: "2027-03-15", instructionalEnd: "2027-03-26",
      holidays: [{ label: "Monday off", startsOn: "2027-03-15", endsOn: "2027-03-15" }],
    });
    const zoneCourse = await createCourse(db, { instructorId: owner.id, title: "Zone Course", number: "102", institutionIds: [institution.id] });
    await db.courseActivityTypeVersion.createMany({
      data: [lectureType, labType].map((activityTypeVersionId) => ({ courseId: zoneCourse.id, activityTypeVersionId })),
    });
    const zoneTerm = (await applyTermCreation(db, {
      instructorId: owner.id, courseId: zoneCourse.id, institutionId: institution.id, academicCalendarId: calendar.id,
      code: "AK27", name: "AK27", institutionTerm: { name: "Auckland 2027" },
      meetingPatterns: [{ activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["tuesday", "wednesday"], startTimeLocal: "16:30", endTimeLocal: "17:30", timeZone: "Pacific/Auckland" }],
    })).term;
    const zoneSlots = await db.calendarSlot.findMany({ where: { termId: zoneTerm.id, slotType: "class_day" }, orderBy: { date: "asc" } });
    const zoneSlotByDate = new Map(zoneSlots.map((slot) => [iso(slot.date), slot.id]));
    assert.ok(zoneSlotByDate.has("2027-03-16") && zoneSlotByDate.has("2027-03-17"));
    const zoneLearningModule = await db.learningModule.create({ data: { courseId: zoneCourse.id, stableCode: `z-${run}` } });
    const zoneModuleVersion = await db.learningModuleVersion.create({
      data: { learningModuleId: zoneLearningModule.id, revision: 1, title: "Module", createdByInstructorId: owner.id },
    });
    const zoneTermModule = await db.termLearningModule.create({
      data: { termId: zoneTerm.id, courseId: zoneCourse.id, learningModuleId: zoneLearningModule.id, learningModuleVersionId: zoneModuleVersion.id, sequence: 1 },
    });
    const zoneLab = async (label: string, ordinal: number, dated: { slotId: string; startsAt: Date } | null) => {
      const activity = await db.activity.create({ data: { courseId: zoneCourse.id, stableCode: `za-${randomUUID()}` } });
      const version = await db.activityVersion.create({
        data: { activityId: activity.id, revision: 1, title: label, activityTypeVersionId: labType, createdByInstructorId: owner.id, meetingDetail: { create: {} } },
      });
      const row = await db.termActivity.create({
        data: {
          termId: zoneTerm.id, courseId: zoneCourse.id, activityId: activity.id, plannedActivityVersionId: version.id,
          activityTypeVersionId: labType, adoptedLabel: label, termLearningModuleId: zoneTermModule.id, ordinal,
        },
      });
      const revision = await db.termActivityRevision.create({
        data: {
          termActivityId: row.id, revision: 1, baseActivityVersionId: version.id, title: label,
          meetingDetail: { create: { status: "scheduled", ...(dated ? { calendarSlotId: dated.slotId, startsAt: dated.startsAt } : {}) } },
        },
      });
      await db.termActivity.update({ where: { id: row.id }, data: { plannedRevisionId: revision.id } });
      return row.id;
    };
    const heldLabId = await zoneLab("Lab 1", 1, { slotId: zoneSlotByDate.get("2027-03-16")!, startsAt: new Date("2027-03-17T03:30:00Z") });
    const nextLabId = await zoneLab("Lab 2", 2, null);
    const zoneInput = {
      instructorId: owner.id, termId: zoneTerm.id, now,
      defaultMeetingTime: { startTimeLocal: "22:30", endTimeLocal: null, timeZone: "America/New_York" },
    };
    const zonePreview = await previewMeetingPlacement(db, zoneInput);
    assert.deepEqual(zonePreview.placements.map((p) => [p.termActivityId, p.date]), [[nextLabId, "2027-03-17"]]);
    await applyMeetingPlacement(db, { ...zoneInput, previewToken: zonePreview.previewToken });
    const zoneLabPattern = await db.termMeetingPattern.findFirstOrThrow({ where: { termId: zoneTerm.id, activityTypeVersionId: labType } });
    assert.equal(zoneLabPattern.timeZone, "America/New_York");
    const labTypeId = (await db.activityTypeVersion.findUniqueOrThrow({ where: { id: labType } })).activityTypeId;
    const zonePatternRows = await db.termMeetingPattern.findMany({ where: { termId: zoneTerm.id } });
    const zoneSlotDtos = (await db.calendarSlot.findMany({ where: { termId: zoneTerm.id }, include: { academicCalendarEvent: true } })).map(toCalendarSlotDto);
    const reloadedDates: string[] = [];
    for (const id of [heldLabId, nextLabId]) {
      const row = await db.termActivity.findUniqueOrThrow({ where: { id }, include: { plannedRevision: { include: { meetingDetail: true } } } });
      const detail = row.plannedRevision!.meetingDetail!;
      const slotDate = zoneSlots.concat(await db.calendarSlot.findMany({ where: { id: detail.calendarSlotId ?? "" } })).find((slot) => slot.id === detail.calendarSlotId);
      reloadedDates.push(resolveMeetingZone({
        typeKey: labTypeId,
        patterns: zonePatternRows.map((p) => ({ id: p.id, typeKey: p.activityTypeVersionId === labType ? labTypeId : "other", daysOfWeek: p.daysOfWeek, startsOn: iso(p.startsOn), endsOn: iso(p.endsOn), timeZone: p.timeZone })),
        termTimeZone: "Pacific/Auckland",
        startsAt: detail.startsAt!.toISOString(),
        effectiveWeekdays: effectiveWeekdayMap(zoneSlotDtos),
        preferDate: slotDate ? iso(slotDate.date) : null,
      }).date!);
    }
    assert.deepEqual(reloadedDates, ["2027-03-16", "2027-03-17"], "the two Labs land on different dates after reload");
    const zoneAgain = await previewMeetingPlacement(db, zoneInput);
    assert.equal(zoneAgain.placements.length, 0);

    console.log("Postgres swap placement: Monday eligibility and time on a swapped Tuesday, Tuesday stored, calendar gap reconciled on reload, taught weekday on stored patterns, and a near-midnight cross-zone move onto a swapped day, and a preset zone that differs from the Term zone passed");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
