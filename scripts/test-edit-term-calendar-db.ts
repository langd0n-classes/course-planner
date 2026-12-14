// Real-database check of Edit calendar for an existing offering pinned to an
// institution term with a teaching-day swap: preview, apply and reload; recorded
// delivery, exceptions, other patterns, other courses and saved-dates Terms stay
// intact; a stale preview and a conflicting edit are refused. Run it against a
// disposable local database whose name passes the seed guard:
//   npx tsx scripts/test-edit-term-calendar-db.ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import {
  applyTermCalendar,
  applyTermCreation,
  createAcademicCalendar,
  createCourse,
  createInstitution,
  createTerm,
  findOrCreateInstitutionTerm,
  previewTermCalendar,
} from "../src/services/redesign";
import { CalendarSlotRemovalError, ConcurrencyConflictError, NotFoundError } from "../src/services/redesign/errors";

const iso = (value: Date) => value.toISOString().slice(0, 10);

async function main() {
  assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
  const db = new PrismaClient();
  try {
    const run = randomUUID().slice(0, 8);
    const owner = await db.instructor.create({ data: { email: `edit-cal-${run}@example.test`, name: "Edit Calendar" } });
    const institution = await createInstitution(db, { instructorId: owner.id, name: `State U ${run}` });
    const calendar = await createAcademicCalendar(db, { instructorId: owner.id, institutionId: institution.id, name: "Main", academicYear: "2026-27" });
    const meetingType = async (label: string) => {
      const type = await db.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "meeting" } });
      return (await db.activityTypeVersion.create({ data: { activityTypeId: type.id, revision: 1, label, createdByInstructorId: owner.id } })).id;
    };
    const lectureType = await meetingType("Lecture");
    const labType = await meetingType("Lab");
    const enable = async (title: string, number: string) => {
      const course = await createCourse(db, { instructorId: owner.id, title, number, institutionIds: [institution.id] });
      await db.courseActivityTypeVersion.createMany({ data: [lectureType, labType].map((activityTypeVersionId) => ({ courseId: course.id, activityTypeVersionId })) });
      return course;
    };
    const courseA = await enable("Course A", "100");
    const courseB = await enable("Course B", "200");

    // Tuesday 2027-02-16 follows the Monday schedule; Monday 02-15 is a holiday.
    await findOrCreateInstitutionTerm(db, {
      instructorId: owner.id, academicCalendarId: calendar.id, name: "Spring 2027",
      instructionalStart: "2027-02-08", instructionalEnd: "2027-02-26",
      holidays: [{ label: "Presidents Day", startsOn: "2027-02-15", endsOn: "2027-02-15" }],
      swaps: [{ date: "2027-02-16", effectiveWeekday: 1 }],
    });
    const offering = async (courseId: string, code: string, patterns: Array<[string, string, string[], string, string]>) =>
      (await applyTermCreation(db, {
        instructorId: owner.id, courseId, institutionId: institution.id, academicCalendarId: calendar.id,
        code, name: code, institutionTerm: { name: "Spring 2027" },
        meetingPatterns: patterns.map(([activityTypeVersionId, label, daysOfWeek, startTimeLocal, endTimeLocal]) => ({
          activityTypeVersionId, label, daysOfWeek, startTimeLocal, endTimeLocal, timeZone: "America/New_York",
        })),
      })).term;
    const termA = await offering(courseA.id, "A27", [
      [lectureType, "Lecture", ["monday"], "09:00", "10:15"],
      [labType, "Lab", ["tuesday"], "14:00", "15:50"],
    ]);
    const termB = await offering(courseB.id, "B27", [[lectureType, "Lecture", ["tuesday"], "11:00", "12:15"]]);
    const legacy = await createTerm(db, {
      instructorId: owner.id, courseId: courseA.id, institutionId: institution.id, academicCalendarId: calendar.id,
      code: "LEG", name: "Legacy", startDate: "2027-09-01", endDate: "2027-12-10",
      meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["Mon", "Wed"] }] },
    });
    assert.equal(legacy.academicCalendarVersionId, null);

    const slotsOf = (termId: string) => db.calendarSlot.findMany({ where: { termId }, orderBy: { date: "asc" } });
    const classDates = async (termId: string) => (await slotsOf(termId)).filter((slot) => slot.slotType === "class_day").map((slot) => iso(slot.date));
    const patternsOf = async (termId: string) =>
      (await db.termMeetingPattern.findMany({ where: { termId }, orderBy: [{ label: "asc" }, { startsOn: "asc" }] }))
        .map((p) => [p.label, [...p.daysOfWeek].sort(), p.startTimeLocal, p.endTimeLocal, p.timeZone, iso(p.startsOn), iso(p.endsOn)]);

    // Before: the swapped Tuesday holds Monday's Lecture and skips Tuesday's Lab.
    assert.deepEqual(await classDates(termA.id), ["2027-02-08", "2027-02-09", "2027-02-16", "2027-02-22", "2027-02-23"]);
    assert.deepEqual(await classDates(termB.id), ["2027-02-09", "2027-02-23"], "the Tuesday-only course skips the swapped Tuesday");

    // Recorded delivery on the Lab of 2027-02-09, plus a course exception.
    const labSlot = (await slotsOf(termA.id)).find((slot) => iso(slot.date) === "2027-02-09")!;
    const lecture = await db.activity.create({ data: { courseId: courseA.id, stableCode: `a-${randomUUID()}` } });
    const lectureVersion = await db.activityVersion.create({
      data: { activityId: lecture.id, revision: 1, title: "Lab 1", activityTypeVersionId: labType, createdByInstructorId: owner.id, meetingDetail: { create: {} } },
    });
    const row = await db.termActivity.create({
      data: { termId: termA.id, courseId: courseA.id, activityId: lecture.id, plannedActivityVersionId: lectureVersion.id, activityTypeVersionId: labType, adoptedLabel: "Lab 1" },
    });
    const planned = await db.termActivityRevision.create({
      data: { termActivityId: row.id, revision: 1, baseActivityVersionId: lectureVersion.id, title: "Lab 1",
        meetingDetail: { create: { calendarSlotId: labSlot.id, startsAt: new Date("2027-02-09T19:00:00Z"), status: "scheduled" } } },
    });
    const delivered = await db.termActivityRevision.create({
      data: { termActivityId: row.id, revision: 2, baseActivityVersionId: lectureVersion.id, title: "Lab 1 as taught",
        meetingDetail: { create: { calendarSlotId: labSlot.id, startsAt: new Date("2027-02-09T19:05:00Z"), endsAt: new Date("2027-02-09T20:30:00Z"), status: "delivered" } } },
    });
    await db.termActivity.update({ where: { id: row.id }, data: { plannedRevisionId: planned.id, deliveredRevisionId: delivered.id } });
    const exception = await db.termCalendarException.create({
      data: { termId: termA.id, action: "modify", targetDate: new Date("2027-02-23"), label: "Guest lab" },
    });
    const deliveryState = async () => {
      const activity = await db.termActivity.findUniqueOrThrow({ where: { id: row.id }, include: { deliveredRevision: { include: { meetingDetail: true } } } });
      const d = activity.deliveredRevision!;
      return [activity.plannedRevisionId, activity.deliveredRevisionId, d.title, d.meetingDetail!.calendarSlotId, d.meetingDetail!.startsAt!.toISOString(), d.meetingDetail!.endsAt!.toISOString(), d.meetingDetail!.status];
    };
    const deliveryBefore = await deliveryState();
    const termFields = async (id: string) => {
      const t = await db.term.findUniqueOrThrow({ where: { id } });
      return [t.academicCalendarId, t.academicCalendarVersionId, t.institutionTermName, iso(t.startDate), iso(t.endDate), t.status, t.name];
    };
    const pinBefore = await termFields(termA.id);
    assert.equal(pinBefore[2], "Spring 2027");
    const termBBefore = { slots: await classDates(termB.id), patterns: await patternsOf(termB.id), pin: await termFields(termB.id) };
    const legacyBefore = { dates: await termFields(legacy.id), slots: (await slotsOf(legacy.id)).length };
    const otherPatternBefore = (await patternsOf(termA.id)).filter((p) => p[0] === "Lab");

    const edit = (patterns: Array<Record<string, unknown>>) => ({ instructorId: owner.id, termId: termA.id, meetingPatterns: patterns as never });
    const lecturePattern = (days: string[], overrides: Record<string, unknown> = {}) => ({
      activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: days, startTimeLocal: "09:00", endTimeLocal: "10:15",
      timeZone: "America/New_York", startsOn: "2027-02-08", endsOn: "2027-02-26", ...overrides,
    });

    // 1. Preview: Lecture also meets Wednesday. The swap gains Lecture and skips Lab; nothing blocks.
    const request = edit([lecturePattern(["monday", "wednesday"])]);
    const preview = await previewTermCalendar(db, request);
    assert.deepEqual(preview.scheduleEffects.map((e) => [e.date, e.actualWeekday, e.effectiveWeekday, e.gained, e.skipped, e.blockedBy]),
      [["2027-02-16", 2, 1, ["Lecture"], ["Lab"], null]]);
    assert.deepEqual(preview.conflicts.map((c) => [c.code, c.date]), [["meeting_day_blocked", "2027-02-15"]], "only the holiday-skipped Monday, which the editor reports without blocking");
    assert.equal(preview.affectedMeetingCount, 0);
    assert.deepEqual(preview.calendarSlotCandidates.filter((c) => c.slotType === "class_day").map((c) => c.date),
      ["2027-02-08", "2027-02-09", "2027-02-10", "2027-02-16", "2027-02-17", "2027-02-22", "2027-02-23", "2027-02-24"]);
    // Nothing is written by a preview.
    assert.deepEqual(await patternsOf(termA.id), [...otherPatternBefore, ["Lecture", ["monday"], "09:00", "10:15", "America/New_York", "2027-02-08", "2027-02-26"]]);

    // 2. A stale preview is refused: a course exception added after the preview changes the calendar.
    const early = await previewTermCalendar(db, edit([lecturePattern(["monday", "thursday"])]));
    const staleException = await db.termCalendarException.create({ data: { termId: termA.id, action: "add", targetDate: new Date("2027-02-12"), label: "Makeup" } });
    await assert.rejects(
      applyTermCalendar(db, { ...edit([lecturePattern(["monday", "thursday"])]), previewToken: early.previewToken, expectedCurrentCalendarSlotCount: early.expectedCurrentCalendarSlotCount }),
      ConcurrencyConflictError,
    );
    await db.termCalendarException.delete({ where: { id: staleException.id } });
    assert.deepEqual((await patternsOf(termA.id)).filter((p) => p[0] === "Lecture"), [["Lecture", ["monday"], "09:00", "10:15", "America/New_York", "2027-02-08", "2027-02-26"]]);

    // 3. A conflicting edit: moving Lab off Tuesday would remove the dated slot of the delivered Lab.
    const labPattern = { activityTypeVersionId: labType, label: "Lab", daysOfWeek: ["thursday"], startTimeLocal: "14:00", endTimeLocal: "15:50", timeZone: "America/New_York", startsOn: "2027-02-08", endsOn: "2027-02-26" };
    const conflicting = await previewTermCalendar(db, edit([labPattern]));
    assert.equal(conflicting.affectedMeetingCount, 1);
    assert.deepEqual(conflicting.conflicts.filter((c) => c.code === "referenced_slots_removed").map((c) => c.date), ["2027-02-09"]);
    await assert.rejects(
      applyTermCalendar(db, { ...edit([labPattern]), previewToken: conflicting.previewToken, expectedCurrentCalendarSlotCount: conflicting.expectedCurrentCalendarSlotCount }),
      CalendarSlotRemovalError,
    );
    assert.deepEqual((await patternsOf(termA.id)).filter((p) => p[0] === "Lab"), otherPatternBefore);
    assert.ok(await db.calendarSlot.findUnique({ where: { id: labSlot.id } }));
    assert.deepEqual(await deliveryState(), deliveryBefore);

    // 4. Apply the valid edit, then reload everything from the database.
    const applied = await applyTermCalendar(db, { ...request, previewToken: preview.previewToken, expectedCurrentCalendarSlotCount: preview.expectedCurrentCalendarSlotCount });
    assert.equal(applied.kind, "applied");
    assert.deepEqual(await patternsOf(termA.id), [
      ["Lab", ["tuesday"], "14:00", "15:50", "America/New_York", "2027-02-08", "2027-02-26"],
      ["Lecture", ["monday", "wednesday"], "09:00", "10:15", "America/New_York", "2027-02-08", "2027-02-26"],
    ]);
    assert.deepEqual(otherPatternBefore, (await patternsOf(termA.id)).filter((p) => p[0] === "Lab"), "the unedited Lab pattern is untouched");
    assert.deepEqual(await classDates(termA.id), ["2027-02-08", "2027-02-09", "2027-02-10", "2027-02-16", "2027-02-17", "2027-02-22", "2027-02-23", "2027-02-24"]);
    const swapSlot = (await db.calendarSlot.findMany({ where: { termId: termA.id }, include: { academicCalendarEvent: true } })).find((slot) => iso(slot.date) === "2027-02-16")!;
    assert.equal(swapSlot.academicCalendarEvent?.effectiveWeekday, 1, "the swap still backs its slot");
    // Re-previewing the same patterns after the apply shows nothing left to change.
    const settled = await previewTermCalendar(db, request);
    assert.equal(settled.calendarSlotCandidates.length, (await slotsOf(termA.id)).length);

    // 5. Preserved: pin, recorded delivery, exceptions, the other course and the saved-dates Term.
    assert.deepEqual(await termFields(termA.id), pinBefore);
    assert.deepEqual(await deliveryState(), deliveryBefore);
    assert.ok(await db.calendarSlot.findUnique({ where: { id: labSlot.id } }), "the delivered Lab keeps its slot");
    assert.equal((await db.termCalendarException.findUniqueOrThrow({ where: { id: exception.id } })).label, "Guest lab");
    assert.deepEqual({ slots: await classDates(termB.id), patterns: await patternsOf(termB.id), pin: await termFields(termB.id) }, termBBefore);
    assert.deepEqual({ dates: await termFields(legacy.id), slots: (await slotsOf(legacy.id)).length }, legacyBefore);
    assert.equal((await db.term.findUniqueOrThrow({ where: { id: legacy.id } })).academicCalendarVersionId, null);
    await assert.rejects(previewTermCalendar(db, { instructorId: owner.id, termId: legacy.id, meetingPatterns: [] }), NotFoundError);

    // 6. Two saved windows for one type and a second zone: edit one window, apply, reload.
    const window = (days: string[], startsOn: string, endsOn: string, timeZone: string, start = "09:00") => lecturePattern(days, { startsOn, endsOn, timeZone, startTimeLocal: start });
    const lectureWindows = (first = "09:00") => [
      window(["monday", "wednesday"], "2027-02-08", "2027-02-14", "America/New_York", first),
      window(["monday", "wednesday"], "2027-02-16", "2027-02-26", "America/Chicago"),
    ];
    const previewAndApply = async (patterns: Array<Record<string, unknown>>) => {
      const p = await previewTermCalendar(db, edit(patterns));
      return applyTermCalendar(db, { ...edit(patterns), previewToken: p.previewToken, expectedCurrentCalendarSlotCount: p.expectedCurrentCalendarSlotCount });
    };
    const datesBefore = await classDates(termA.id);
    await previewAndApply(lectureWindows());
    await previewAndApply([{ ...labPattern, daysOfWeek: ["tuesday"], timeZone: "America/Los_Angeles" }]);
    const mixed = (first: string) => [
      ["Lab", ["tuesday"], "14:00", "15:50", "America/Los_Angeles", "2027-02-08", "2027-02-26"],
      ["Lecture", ["monday", "wednesday"], "09:00", "10:15", "America/New_York", "2027-02-08", "2027-02-14"].map((v, i) => (i === 2 ? first : v)),
      ["Lecture", ["monday", "wednesday"], "09:00", "10:15", "America/Chicago", "2027-02-16", "2027-02-26"],
    ];
    assert.deepEqual(await patternsOf(termA.id), mixed("09:00"));
    assert.deepEqual(await classDates(termA.id), datesBefore, "same dates after the window split");
    // Edit only the first window's start time; the full Lecture set goes in, Lab is not sent.
    await previewAndApply(lectureWindows("09:30"));
    assert.deepEqual(await patternsOf(termA.id), mixed("09:30"), "other window, its zone and the Lab zone are untouched");
    assert.deepEqual(await deliveryState(), deliveryBefore);

    // 7. Two previews of the same type, same dates, different times: only the first apply wins.
    const early7 = await previewTermCalendar(db, edit(lectureWindows("10:00")));
    const late7 = await previewTermCalendar(db, edit(lectureWindows("11:00")));
    assert.deepEqual(early7.calendarSlotCandidates, late7.calendarSlotCandidates);
    const count = early7.expectedCurrentCalendarSlotCount;
    await applyTermCalendar(db, { ...edit(lectureWindows("11:00")), previewToken: late7.previewToken, expectedCurrentCalendarSlotCount: count });
    await assert.rejects(
      applyTermCalendar(db, { ...edit(lectureWindows("10:00")), previewToken: early7.previewToken, expectedCurrentCalendarSlotCount: count }),
      ConcurrencyConflictError,
    );
    assert.deepEqual(await patternsOf(termA.id), mixed("11:00"), "the stale preview did not overwrite the newer edit");

    // 8. Two applies racing from the same state: exactly one succeeds.
    const raceA = await previewTermCalendar(db, edit(lectureWindows("12:00")));
    const raceB = await previewTermCalendar(db, edit(lectureWindows("13:00")));
    const raced = await Promise.allSettled([
      applyTermCalendar(db, { ...edit(lectureWindows("12:00")), previewToken: raceA.previewToken, expectedCurrentCalendarSlotCount: count }),
      applyTermCalendar(db, { ...edit(lectureWindows("13:00")), previewToken: raceB.previewToken, expectedCurrentCalendarSlotCount: count }),
    ]);
    assert.deepEqual(raced.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    const loser = raced.find((r) => r.status === "rejected") as PromiseRejectedResult;
    assert.ok(loser.reason instanceof ConcurrencyConflictError);
    const winnerStart = raced[0].status === "fulfilled" ? "12:00" : "13:00";
    assert.deepEqual(await patternsOf(termA.id), mixed(winnerStart));

    // 9. A course cancellation on the swap date reads as no meetings in the preview.
    const cancel = await db.termCalendarException.create({ data: { termId: termA.id, action: "cancel", targetDate: new Date("2027-02-16"), label: "Instructor away" } });
    const withCancel = await previewTermCalendar(db, edit(lectureWindows("09:00")));
    assert.deepEqual(withCancel.scheduleEffects.map((e) => [e.date, e.blockedBy]), [["2027-02-16", "Instructor away, a course exception"]]);
    await db.termCalendarException.delete({ where: { id: cancel.id } });

    // 10. A course Add or Replace on the swap date is the date's final outcome, and a Replace that
    // moves the swap date's slot away says so.
    const added = await db.termCalendarException.create({ data: { termId: termA.id, action: "add", targetDate: new Date("2027-02-16"), label: "Makeup Lab" } });
    const withAdd = await previewTermCalendar(db, edit(lectureWindows("09:00")));
    assert.deepEqual(withAdd.scheduleEffects.map((e) => [e.blockedBy, e.courseOverride]), [[null, { action: "add", label: "Makeup Lab", movedTo: null }]]);
    await db.termCalendarException.delete({ where: { id: added.id } });
    const swapSlotId = (await slotsOf(termA.id)).find((slot) => iso(slot.date) === "2027-02-16")!.id;
    const moved = await db.termCalendarException.create({ data: { termId: termA.id, action: "replace", targetDate: new Date("2027-02-19"), calendarSlotId: swapSlotId, label: "Moved meeting" } });
    const withMove = await previewTermCalendar(db, edit(lectureWindows("09:00")));
    assert.deepEqual(withMove.scheduleEffects.map((e) => e.courseOverride), [{ action: "replace", label: "Moved meeting", movedTo: "2027-02-19" }]);
    await db.termCalendarException.delete({ where: { id: moved.id } });
    assert.equal((await previewTermCalendar(db, edit(lectureWindows("09:00")))).scheduleEffects[0].courseOverride, null);

    // 11. Two tabs load the two Lecture windows. Tab A edits the second window and applies. Tab B, still
    // holding the old IDs, requests a fresh preview of an edit to the first window: refused, nothing written.
    const savedIds = async () => (await db.termMeetingPattern.findMany({ where: { termId: termA.id } })).map((p) => p.id);
    const loadedByBoth = await savedIds();
    const tabA = lectureWindows(winnerStart);
    tabA[1] = { ...tabA[1], startTimeLocal: "09:45" };
    const previewA = await previewTermCalendar(db, { ...edit(tabA), expectedPatternIds: loadedByBoth });
    await applyTermCalendar(db, { ...edit(tabA), previewToken: previewA.previewToken, expectedCurrentCalendarSlotCount: previewA.expectedCurrentCalendarSlotCount });
    const afterA = await patternsOf(termA.id);
    await assert.rejects(
      previewTermCalendar(db, { ...edit(lectureWindows("08:00")), expectedPatternIds: loadedByBoth }),
      ConcurrencyConflictError,
    );
    assert.deepEqual(await patternsOf(termA.id), afterA, "tab A's change was not overwritten");
    // After a reload, the current IDs are accepted; omitting the list stays valid.
    await previewTermCalendar(db, { ...edit(lectureWindows("08:00")), expectedPatternIds: await savedIds() });
    await previewTermCalendar(db, edit(lectureWindows("08:00")));

    console.log("Postgres Edit calendar: pinned term with a teaching-day swap, preview, apply, reload, recorded delivery, exceptions, other course, saved-dates Term, stale preview and conflicting edit passed");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
