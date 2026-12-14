// Postgres check for shared institution terms. Run against a disposable
// local database only (the database name must pass the seed guard):
//   npx tsx scripts/test-institution-term-db.ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import {
  applyTermCreation,
  createAcademicCalendar,
  createAcademicCalendarVersion,
  createCourse,
  createInstitution,
  createTerm,
  findOrCreateInstitutionTerm,
  getAcademicCalendarVersionForInstructor,
  listInstitutionTerms,
  previewTermCalendar,
  previewTermCreation,
  previewTermClone,
  updateTerm,
} from "../src/services/redesign";

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const iso = (value: Date) => value.toISOString().slice(0, 10);

async function main() {
  assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
  const db = new PrismaClient();
  try {
    const run = randomUUID().slice(0, 8);
    const instructor = (name: string) =>
      db.instructor.create({ data: { email: `${name}-${run}@example.test`, name } });
    const [alice, bob, mallory] = await Promise.all([instructor("alice"), instructor("bob"), instructor("mallory")]);

    // Alice creates the Institution; Bob joins it by name; Mallory belongs elsewhere.
    const institution = await createInstitution(db, { instructorId: alice.id, name: `State U ${run}` });
    await createInstitution(db, { instructorId: bob.id, name: `State U ${run}` });
    await createInstitution(db, { instructorId: mallory.id, name: `Elsewhere ${run}` });
    const calendar = await createAcademicCalendar(db, {
      instructorId: alice.id, institutionId: institution.id, name: "Main", academicYear: "2026-27",
    });

    const meetingType = async (owner: { id: string }, label: string) => {
      const type = await db.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "meeting" } });
      const version = await db.activityTypeVersion.create({
        data: { activityTypeId: type.id, revision: 1, label, createdByInstructorId: owner.id },
      });
      return version.id;
    };
    const aliceLecture = await meetingType(alice, "Lecture");
    const bobLecture = await meetingType(bob, "Lecture");

    const aliceCourse = await createCourse(db, { instructorId: alice.id, title: "Monday Course", number: "100", institutionIds: [institution.id] });
    const bobCourse = await createCourse(db, { instructorId: bob.id, title: "Tuesday Course", number: "200", institutionIds: [institution.id] });

    // A Course offers only the Activity Type versions it has enabled.
    await db.courseActivityTypeVersion.createMany({
      data: [
        { courseId: aliceCourse.id, activityTypeVersionId: aliceLecture },
        { courseId: bobCourse.id, activityTypeVersionId: bobLecture },
      ],
    });

    // 1. Create the named term once. 2027-02-15 (Monday) is a holiday and
    //    Tuesday 2027-02-16 follows the Monday schedule.
    const termRequest = {
      name: "Spring 2027",
      instructionalStart: "2027-02-08",
      instructionalEnd: "2027-02-26",
      finals: { startsOn: "2027-03-01", endsOn: "2027-03-02" },
      holidays: [{ label: "Presidents Day", startsOn: "2027-02-15", endsOn: "2027-02-15" }],
      swaps: [{ date: "2027-02-16", effectiveWeekday: 1 }],
    };
    const first = await findOrCreateInstitutionTerm(db, { instructorId: alice.id, academicCalendarId: calendar.id, ...termRequest });
    assert.equal(first.created, true);
    assert.equal(first.term.version, 1);

    // 2. Bob selects the same term: it is found, not asked for again, and not duplicated.
    const second = await findOrCreateInstitutionTerm(db, {
      instructorId: bob.id, academicCalendarId: calendar.id, ...termRequest, name: " spring  2027 ", instructionalStart: "2030-01-01", instructionalEnd: "2030-05-01",
    });
    assert.equal(second.created, false);
    assert.equal(second.term.instructionalStart, "2027-02-08");
    assert.equal((await listInstitutionTerms(db, bob.id, calendar.id)).length, 1);
    assert.equal(await db.academicCalendarPeriod.count({ where: { academicCalendarVersionId: first.term.academicCalendarVersionId, kind: "instructional" } }), 1);

    // 3. Ownership: a member of another Institution cannot read or add terms, and
    //    membership at the Institution gives no access to another instructor's Course.
    await assert.rejects(listInstitutionTerms(db, mallory.id, calendar.id), /valid for the Instructor/);
    await assert.rejects(
      findOrCreateInstitutionTerm(db, { instructorId: mallory.id, academicCalendarId: calendar.id, ...termRequest, name: "Intruder" }),
      /valid for the Instructor/,
    );
    const offering = (course: string, code: string, type: string, day: string) => ({
      courseId: course,
      institutionId: institution.id,
      academicCalendarId: calendar.id,
      code,
      name: code,
      institutionTerm: { name: "Spring 2027" },
      meetingPatterns: [{ activityTypeVersionId: type, label: "Lecture", daysOfWeek: [day], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York" }],
    });
    await assert.rejects(
      applyTermCreation(db, { instructorId: bob.id, ...offering(aliceCourse.id, "SP27", bobLecture, "monday") }),
      /not found|Course/i,
    );
    await assert.rejects(
      previewTermCreation(db, { instructorId: bob.id, ...offering(bobCourse.id, "SP27", aliceLecture, "tuesday") }),
      /Activity Type version not found/,
    );

    // 3b. Enabled-version rule, in preview and apply: a revision the course has not enabled is
    //     refused, and a pinned older revision it has enabled is accepted.
    const aliceType = await db.activityTypeVersion.findUniqueOrThrow({ where: { id: aliceLecture } });
    const aliceLectureV2 = (await db.activityTypeVersion.create({
      data: { activityTypeId: aliceType.activityTypeId, revision: 2, label: "Lecture v2", createdByInstructorId: alice.id },
    })).id;
    await assert.rejects(
      previewTermCreation(db, { instructorId: alice.id, ...offering(aliceCourse.id, "SP27X", aliceLectureV2, "monday") }),
      /not enabled for the Term's Course/,
    );
    await assert.rejects(
      applyTermCreation(db, { instructorId: alice.id, ...offering(aliceCourse.id, "SP27X", aliceLectureV2, "monday") }),
      /not enabled for the Term's Course/,
    );
    assert.equal(await db.term.count({ where: { courseId: aliceCourse.id, code: "SP27X" } }), 0);
    // Revision 1 is the one this course enabled (a pinned older version); it is accepted although revision 2 exists.
    await previewTermCreation(db, { instructorId: alice.id, ...offering(aliceCourse.id, "SP27X", aliceLecture, "monday") });

    // 4. Two courses, one Monday pattern and one Tuesday pattern.
    const alicePreview = await previewTermCreation(db, { instructorId: alice.id, ...offering(aliceCourse.id, "SP27", aliceLecture, "monday") });
    const bobPreview = await previewTermCreation(db, { instructorId: bob.id, ...offering(bobCourse.id, "SP27", bobLecture, "tuesday") });
    assert.equal(alicePreview.calendarSource?.academicCalendarVersionId, first.term.academicCalendarVersionId);
    assert.deepEqual(alicePreview.scheduleEffects?.map((e) => [e.date, e.gained, e.skipped]), [["2027-02-16", ["Lecture"], []]]);
    assert.deepEqual(bobPreview.scheduleEffects?.map((e) => [e.date, e.gained, e.skipped]), [["2027-02-16", [], ["Lecture"]]]);
    assert.deepEqual(alicePreview.skippedMeetings?.map((m) => m.date), ["2027-02-15"]);

    const aliceTerm = (await applyTermCreation(db, { instructorId: alice.id, ...offering(aliceCourse.id, "SP27", aliceLecture, "monday") })).term;
    const bobTerm = (await applyTermCreation(db, { instructorId: bob.id, ...offering(bobCourse.id, "SP27", bobLecture, "tuesday") })).term;

    for (const term of [aliceTerm, bobTerm]) {
      assert.equal(term.academicCalendarVersionId, first.term.academicCalendarVersionId);
      assert.equal(iso(term.startDate), "2027-02-08");
      assert.equal(iso(term.endDate), "2027-03-02");
    }
    // A Term pinned to the institution term keeps its source-owned fields; a name edit and a legacy Term's dates still work.
    await assert.rejects(updateTerm(db, aliceTerm.id, { instructorId: alice.id, startDate: "2027-02-09" }), /pinned to institution term/);
    await assert.rejects(updateTerm(db, aliceTerm.id, { instructorId: alice.id, endDate: "2027-03-05" }), /pinned to institution term/);
    await assert.rejects(updateTerm(db, aliceTerm.id, { instructorId: alice.id, academicCalendarId: randomUUID() }), /pinned to institution term/);
    assert.equal((await updateTerm(db, aliceTerm.id, { instructorId: alice.id, name: "Renamed SP27", startDate: "2027-02-08", endDate: "2027-03-02" })).name, "Renamed SP27");
    const classDays = async (termId: string) =>
      (await db.calendarSlot.findMany({ where: { termId, slotType: "class_day" }, orderBy: { date: "asc" } })).map((slot) => iso(slot.date));
    assert.deepEqual(await classDays(aliceTerm.id), ["2027-02-08", "2027-02-16", "2027-02-22"]);
    assert.deepEqual(await classDays(bobTerm.id), ["2027-02-09", "2027-02-23"]);
    const swapSlot = await db.calendarSlot.findFirstOrThrow({ where: { termId: aliceTerm.id, date: day("2027-02-16") } });
    assert.ok(swapSlot.academicCalendarEventId, "the slot reuses the versioned swap event");
    assert.equal(await db.academicCalendarEvent.count({ where: { id: swapSlot.academicCalendarEventId! } }), 1);
    assert.deepEqual(
      (await db.calendarSlot.findMany({ where: { termId: bobTerm.id, slotType: { not: "class_day" } }, orderBy: { date: "asc" } })).map((s) => `${iso(s.date)}:${s.slotType}`),
      ["2027-02-15:holiday", "2027-03-01:finals", "2027-03-02:finals"],
    );
    const patterns = await db.termMeetingPattern.findMany({ where: { termId: bobTerm.id } });
    assert.deepEqual(patterns.map((p) => [p.daysOfWeek, p.startTimeLocal, p.endTimeLocal, p.timeZone]), [[["tuesday"], "09:00", "10:15", "America/New_York"]]);
    assert.equal(await db.academicCalendarEvent.count({ where: { academicCalendarVersionId: first.term.academicCalendarVersionId } }), 2);

    // 5. Calendar modification keeps the same matching rules: re-previewing the
    //    stored patterns reproduces the stored slots.
    for (const [term, owner] of [[aliceTerm, alice], [bobTerm, bob]] as const) {
      const again = await previewTermCalendar(db, { instructorId: owner.id, termId: term.id, meetingPatterns: [] });
      const stored = await db.calendarSlot.findMany({ where: { termId: term.id }, orderBy: { date: "asc" } });
      assert.deepEqual(again.calendarSlotCandidates.map((c) => `${c.date}:${c.slotType}`), stored.map((s) => `${iso(s.date)}:${s.slotType}`));
      assert.equal(again.conflicts.filter((c) => c.code !== "meeting_day_blocked").length, 0);
    }
    // Changing one course's pattern leaves the institution calendar and the other course alone.
    const eventsBefore = await db.academicCalendarEvent.count({ where: { academicCalendarId: calendar.id } });
    const bobSlotsBefore = await classDays(bobTerm.id);
    await previewTermCalendar(db, {
      instructorId: alice.id, termId: aliceTerm.id,
      meetingPatterns: [{ activityTypeVersionId: aliceLecture, label: "Lecture", daysOfWeek: ["wednesday"], startTimeLocal: "09:00", endTimeLocal: "10:00", timeZone: "UTC", startsOn: "2027-02-08", endsOn: "2027-02-26" }],
    });
    assert.equal(await db.academicCalendarEvent.count({ where: { academicCalendarId: calendar.id } }), eventsBefore);
    assert.deepEqual(await classDays(bobTerm.id), bobSlotsBefore);

    // 6. Version pinning. A later calendar version drops the swap; existing Terms
    //    and an explicit pin keep reading the original version.
    const v2 = await createAcademicCalendarVersion(db, {
      instructorId: alice.id, academicCalendarId: calendar.id, name: "Main", academicYear: "2026-27",
      periods: [
        { kind: "instructional", label: "Spring 2027", termName: "Spring 2027", startsOn: day("2027-02-08"), endsOn: day("2027-02-26") },
      ],
      events: [],
    });
    const pinned = await previewTermCreation(db, {
      instructorId: alice.id,
      ...offering(aliceCourse.id, "SP27B", aliceLecture, "monday"),
      institutionTerm: { name: "Spring 2027", academicCalendarVersionId: first.term.academicCalendarVersionId },
    });
    assert.equal(pinned.calendarSource?.academicCalendarVersionId, first.term.academicCalendarVersionId);
    assert.equal(pinned.scheduleEffects?.length, 1);
    const latest = await previewTermCreation(db, { instructorId: alice.id, ...offering(aliceCourse.id, "SP27B", aliceLecture, "monday") });
    assert.equal(latest.calendarSource?.academicCalendarVersionId, v2.version.id);
    assert.equal(latest.scheduleEffects?.length, 0);
    const pinnedTerm = (await applyTermCreation(db, {
      instructorId: alice.id,
      ...offering(aliceCourse.id, "SP27B", aliceLecture, "monday"),
      institutionTerm: { name: "Spring 2027", academicCalendarVersionId: first.term.academicCalendarVersionId },
    })).term;
    assert.equal(pinnedTerm.academicCalendarVersionId, first.term.academicCalendarVersionId);
    assert.equal((await db.term.findUniqueOrThrow({ where: { id: aliceTerm.id } })).academicCalendarVersionId, first.term.academicCalendarVersionId);
    assert.deepEqual(await classDays(aliceTerm.id), ["2027-02-08", "2027-02-16", "2027-02-22"]);
    const historical = await getAcademicCalendarVersionForInstructor(db, alice.id, first.term.academicCalendarVersionId);
    assert.deepEqual(historical.events.map((e: { eventType: string }) => e.eventType).sort(), ["holiday", "teaching_day_swap"]);
    assert.equal(historical.events.find((e: { eventType: string }) => e.eventType === "teaching_day_swap")?.effectiveWeekday, 1);
    // A version that does not belong to the calendar cannot be pinned.
    await assert.rejects(
      previewTermCreation(db, { instructorId: alice.id, ...offering(aliceCourse.id, "SP27C", aliceLecture, "monday"), institutionTerm: { name: "Spring 2027", academicCalendarVersionId: randomUUID() } }),
      /version not found/i,
    );

    // 7. Existing callers that supply saved dates still work and stay unpinned.
    const legacy = await createTerm(db, {
      instructorId: alice.id, courseId: aliceCourse.id, institutionId: institution.id, academicCalendarId: calendar.id,
      code: "LEGACY", name: "Legacy", startDate: "2027-09-01", endDate: "2027-12-10",
      meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["Mon", "Wed"] }] },
    });
    assert.equal(legacy.academicCalendarVersionId, null);
    assert.equal(iso((await updateTerm(db, legacy.id, { instructorId: alice.id, startDate: "2027-09-02" })).startDate), "2027-09-02");
    assert.ok(iso(legacy.startDate) === "2027-09-01");

    // 8. Cloning a Term created from an institution term.
    const clone = await previewTermClone(db, {
      instructorId: alice.id, sourceTermId: aliceTerm.id, code: "FA27", name: "Fall 2027",
      startDate: "2027-09-01", endDate: "2027-12-10", institutionId: institution.id, academicCalendarId: calendar.id,
      meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["Mon"] }] },
    });
    assert.ok(clone);

    // 9. Overlapping institution terms are rejected.
    await assert.rejects(
      findOrCreateInstitutionTerm(db, { instructorId: bob.id, academicCalendarId: calendar.id, name: "Overlap", instructionalStart: "2027-02-20", instructionalEnd: "2027-04-01" }),
      /overlap/i,
    );
    // 10. Adding a named term to a published calendar publishes an immutable successor.
    const calB = await createAcademicCalendar(db, {
      instructorId: alice.id, institutionId: institution.id, name: "Second", academicYear: "2027-28",
    });
    const fall = await findOrCreateInstitutionTerm(db, {
      instructorId: alice.id, academicCalendarId: calB.id, name: "Fall 2027",
      instructionalStart: "2027-09-06", instructionalEnd: "2027-10-29",
      holidays: [{ label: "Columbus Day", startsOn: "2027-10-11", endsOn: "2027-10-11" }],
    });
    const fallVersionId = fall.term.academicCalendarVersionId;
    const lectureMonday = (type: string) => [{ activityTypeVersionId: type, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:00", timeZone: "America/New_York" }];
    const fallTerm = (await applyTermCreation(db, {
      instructorId: alice.id, courseId: aliceCourse.id, institutionId: institution.id, academicCalendarId: calB.id,
      code: "FA27B", name: "Fall B", institutionTerm: { name: "Fall 2027" }, meetingPatterns: lectureMonday(aliceLecture),
    })).term;
    assert.equal(fallTerm.academicCalendarVersionId, fallVersionId);
    const rowCount = (versionId: string) => Promise.all([
      db.academicCalendarPeriod.count({ where: { academicCalendarVersionId: versionId } }),
      db.academicCalendarEvent.count({ where: { academicCalendarVersionId: versionId } }),
    ]);
    const v1Rows = await rowCount(fallVersionId);
    const winter = await findOrCreateInstitutionTerm(db, {
      instructorId: bob.id, academicCalendarId: calB.id, name: "Winter 2028",
      instructionalStart: "2028-01-10", instructionalEnd: "2028-02-25",
    });
    assert.equal(winter.created, true);
    assert.notEqual(winter.term.academicCalendarVersionId, fallVersionId, "a successor version is published");
    assert.equal(winter.term.version, 2);
    assert.deepEqual(await rowCount(fallVersionId), v1Rows, "the pinned version keeps exactly its rows");
    const calBNow = await db.academicCalendar.findUniqueOrThrow({ where: { id: calB.id } });
    assert.equal(calBNow.currentVersionId, winter.term.academicCalendarVersionId);
    assert.deepEqual((await listInstitutionTerms(db, alice.id, calB.id)).map((t) => t.name).sort(), ["Fall 2027", "Winter 2028"]);
    assert.deepEqual((await listInstitutionTerms(db, alice.id, calB.id, fallVersionId)).map((t) => t.name), ["Fall 2027"]);
    assert.equal((await db.term.findUniqueOrThrow({ where: { id: fallTerm.id } })).academicCalendarVersionId, fallVersionId);
    assert.equal(await db.calendarSlot.count({ where: { termId: fallTerm.id, slotType: "holiday" } }), 1);

    // 11. A version update that omits named terms carries them forward; the
    //     same rules as find-or-create apply to what it supplies.
    const countVersions = () => db.academicCalendarVersion.count({ where: { academicCalendarId: calB.id } });
    const publish = (periods: Array<{ name: string; kind: "instructional" | "special_schedule"; from: string; to: string }>) =>
      createAcademicCalendarVersion(db, {
        instructorId: alice.id, academicCalendarId: calB.id, name: "Second", academicYear: "2027-28",
        periods: periods.map((p) => ({ kind: p.kind, label: p.name, termName: p.name, startsOn: day(p.from), endsOn: day(p.to) })),
        events: [],
      });
    const versionsBefore = await countVersions();
    await assert.rejects(publish([{ name: "Overlap", kind: "instructional", from: "2028-02-01", to: "2028-04-01" }]), /overlap/i);
    await assert.rejects(
      publish([
        { name: "Dup", kind: "instructional", from: "2028-06-01", to: "2028-07-01" },
        { name: "  dup ", kind: "instructional", from: "2028-08-01", to: "2028-09-01" },
      ]),
      /exactly one instructional period|twice/i,
    );
    await assert.rejects(publish([{ name: "  ", kind: "instructional", from: "2029-01-01", to: "2029-02-01" }]), /name is required/);
    await assert.rejects(
      publish([
        { name: "Finals Early", kind: "instructional", from: "2028-06-01", to: "2028-07-01" },
        { name: "Finals Early", kind: "special_schedule", from: "2028-06-15", to: "2028-07-10" },
      ]),
      /Finals must start after/,
    );
    await assert.rejects(publish([{ name: "Too Long", kind: "instructional", from: "2031-01-01", to: "2032-02-05" }]), /400 days/);
    await publish([{ name: "Edge", kind: "instructional", from: "2031-01-01", to: "2032-02-04" }]); // 400 days inclusive
    assert.equal(await countVersions(), versionsBefore + 1, "rejected updates publish nothing");
    const carried = await publish([{ name: "Fall 2027", kind: "instructional", from: "2027-09-06", to: "2027-10-22" }]);
    const carriedTerms = await listInstitutionTerms(db, alice.id, calB.id, carried.version.id);
    assert.deepEqual(carriedTerms.map((t) => t.name).sort(), ["Edge", "Fall 2027", "Winter 2028"], "omitted terms are carried forward");
    assert.equal(carriedTerms.find((t) => t.name === "Fall 2027")?.instructionalEnd, "2027-10-22");
    assert.equal(carriedTerms.find((t) => t.name === "Fall 2027")?.holidays.length, 0, "a supplied term replaces the old one");

    // 12. Calendar materialization reads exactly one version. A manual caller
    //     with no pin reads the current one, so the removed holiday of the old
    //     version does not block a new offering; an explicit pin reads the old one.
    const manual = await createTerm(db, {
      instructorId: alice.id, courseId: aliceCourse.id, institutionId: institution.id, academicCalendarId: calB.id,
      code: "MANUAL", name: "Manual", startDate: "2027-09-06", endDate: "2027-10-22",
      meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["Mon"] }] },
    });
    const manualSlots = await db.calendarSlot.findMany({ where: { termId: manual.id, date: day("2027-10-11") } });
    assert.deepEqual(manualSlots.map((slot) => slot.slotType), ["class_day"], "the old version's holiday does not block");
    const pinnedOld = await previewTermCreation(db, {
      instructorId: alice.id, courseId: aliceCourse.id, institutionId: institution.id, academicCalendarId: calB.id,
      code: "FA27D", name: "Fall D", institutionTerm: { name: "Fall 2027", academicCalendarVersionId: fallVersionId },
      meetingPatterns: lectureMonday(aliceLecture),
    });
    assert.deepEqual(pinnedOld.skippedMeetings?.map((m) => m.date), ["2027-10-11"], "an explicit pin reads the old version");
    const cloned = await previewTermClone(db, {
      instructorId: alice.id, sourceTermId: manual.id, code: "FA27E", name: "Fall E",
      startDate: "2027-09-06", endDate: "2027-10-22", institutionId: institution.id, academicCalendarId: calB.id,
      meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["Mon"] }] },
    });
    assert.ok(cloned);

    // 13. Publication racing named-term creation: every writer takes the same
    //     per-calendar lock, so no term is lost and no version number repeats.
    const racers: Array<Promise<unknown>> = [];
    for (let i = 0; i < 6; i += 1) {
      const year = 2040 + i * 2;
      racers.push(findOrCreateInstitutionTerm(db, {
        instructorId: i % 2 ? alice.id : bob.id, academicCalendarId: calB.id, name: `Race ${i}`,
        instructionalStart: `${year}-01-10`, instructionalEnd: `${year}-03-10`,
      }));
      racers.push(createAcademicCalendarVersion(db, {
        instructorId: alice.id, academicCalendarId: calB.id, name: "Second", academicYear: "2027-28", events: [], periods: [],
      }));
    }
    await Promise.all(racers);
    const finalTerms = (await listInstitutionTerms(db, alice.id, calB.id)).map((t) => t.name).sort();
    assert.deepEqual(finalTerms, ["Edge", "Fall 2027", "Race 0", "Race 1", "Race 2", "Race 3", "Race 4", "Race 5", "Winter 2028"]);
    const numbers = (await db.academicCalendarVersion.findMany({ where: { academicCalendarId: calB.id }, orderBy: { version: "asc" } })).map((v) => v.version);
    assert.deepEqual(numbers, numbers.map((_, index) => index + 1), "version numbers are contiguous and unique");
    assert.equal(
      (await db.academicCalendar.findUniqueOrThrow({ where: { id: calB.id } })).currentVersionId,
      (await db.academicCalendarVersion.findFirstOrThrow({ where: { academicCalendarId: calB.id }, orderBy: { version: "desc" } })).id,
    );

    console.log("Postgres institution terms: find-or-create, ownership, Monday/Tuesday swap, version pinning, successor publication, carry-forward, one-version materialization, publish/create race, legacy callers, calendar re-preview, and clone passed");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
