// Real-database regressions for teaching-day swaps that no class slot carries,
// run through the authenticated placement routes. Needs a disposable local
// database whose name passes the seed guard; it is skipped otherwise:
//   SWAP_EXCEPTION_DB_TEST=1 npx vitest run scripts/swap-exception-placement-db.test.ts
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { assertSeedForceAllowed } from "../prisma/seed-guard";

const enabled = process.env.SWAP_EXCEPTION_DB_TEST === "1";
const session = vi.hoisted(() => ({ current: null as null | { id: string; email: string; name: string } }));
vi.mock("@/lib/redesign-auth", () => ({ getAuthenticatedInstructor: vi.fn(async () => session.current) }));

const iso = (value: Date) => value.toISOString().slice(0, 10);

describe.skipIf(!enabled)("swap dates without a class slot", () => {
  let db: PrismaClient;
  let owner: { id: string; email: string; name: string };
  let other: { id: string; email: string; name: string };
  let termId: string;
  let lectureType: string;
  let labType: string;
  let swapEventIds: { wednesday: string; mondayOnHoliday: string; mondayTuesday: string };
  const lectureIds: string[] = [];
  const labIds: string[] = [];
  const S = () => import("../src/services/redesign");

  beforeAll(async () => {
    assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
    db = new PrismaClient();
    const s = await S();
    const run = randomUUID().slice(0, 8);
    owner = { ...(await db.instructor.create({ data: { email: `swapx-${run}@example.test`, name: "Swap" } })) };
    other = { ...(await db.instructor.create({ data: { email: `swapy-${run}@example.test`, name: "Other" } })) };
    const institution = await s.createInstitution(db, { instructorId: owner.id, name: `State U ${run}` });
    const calendar = await s.createAcademicCalendar(db, { instructorId: owner.id, institutionId: institution.id, name: "Main", academicYear: "2026-27" });
    const meetingType = async (label: string) => {
      const type = await db.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "meeting" } });
      return (await db.activityTypeVersion.create({ data: { activityTypeId: type.id, revision: 1, label, createdByInstructorId: owner.id } })).id;
    };
    lectureType = await meetingType("Lecture");
    labType = await meetingType("Lab");
    const course = await s.createCourse(db, { instructorId: owner.id, title: "Swap Course", number: "200", institutionIds: [institution.id] });
    await db.courseActivityTypeVersion.createMany({ data: [lectureType, labType].map((activityTypeVersionId) => ({ courseId: course.id, activityTypeVersionId })) });
    // 02-16 Tue follows Monday (02-15 is a holiday). 03-02 Tue follows Wednesday: the Monday lecture
    // and Tuesday lab have no class day. 03-09 Tue follows Monday and is also a holiday.
    await s.findOrCreateInstitutionTerm(db, {
      instructorId: owner.id, academicCalendarId: calendar.id, name: "Spring 2027",
      instructionalStart: "2027-02-08", instructionalEnd: "2027-03-12",
      holidays: [{ label: "Presidents Day", startsOn: "2027-02-15", endsOn: "2027-02-15" }, { label: "Founders Day", startsOn: "2027-03-09", endsOn: "2027-03-09" }],
      swaps: [{ date: "2027-02-16", effectiveWeekday: 1 }, { date: "2027-03-02", effectiveWeekday: 3 }, { date: "2027-03-09", effectiveWeekday: 1 }],
    });
    const pattern = (activityTypeVersionId: string, label: string, day: string, start: string, end: string) => ({
      activityTypeVersionId, label, daysOfWeek: [day], startTimeLocal: start, endTimeLocal: end, timeZone: "America/New_York",
    });
    const created = await s.applyTermCreation(db, {
      instructorId: owner.id, courseId: course.id, institutionId: institution.id, academicCalendarId: calendar.id,
      code: "SP27", name: "SP27", institutionTerm: { name: "Spring 2027" },
      meetingPatterns: [pattern(lectureType, "Lecture", "monday", "09:00", "10:15"), pattern(labType, "Lab", "tuesday", "14:00", "15:50")],
    });
    termId = created.term.id;
    const swapEvent = async (date: string) => (await db.academicCalendarEvent.findFirstOrThrow({
      where: { academicCalendarId: calendar.id, eventType: "teaching_day_swap", startsOn: new Date(date) },
    })).id;
    swapEventIds = { mondayTuesday: await swapEvent("2027-02-16"), wednesday: await swapEvent("2027-03-02"), mondayOnHoliday: await swapEvent("2027-03-09") };

    const learningModule = await db.learningModule.create({ data: { courseId: course.id, stableCode: `m-${run}` } });
    const moduleVersion = await db.learningModuleVersion.create({ data: { learningModuleId: learningModule.id, revision: 1, title: "Module", createdByInstructorId: owner.id } });
    const termModule = await db.termLearningModule.create({ data: { termId, courseId: course.id, learningModuleId: learningModule.id, learningModuleVersionId: moduleVersion.id, sequence: 1 } });
    const undated = async (typeVersionId: string, label: string) => {
      const activity = await db.activity.create({ data: { courseId: course.id, stableCode: `a-${randomUUID()}` } });
      const version = await db.activityVersion.create({ data: { activityId: activity.id, revision: 1, title: label, activityTypeVersionId: typeVersionId, createdByInstructorId: owner.id, meetingDetail: { create: {} } } });
      const row = await db.termActivity.create({ data: { termId, courseId: course.id, activityId: activity.id, plannedActivityVersionId: version.id, activityTypeVersionId: typeVersionId, adoptedLabel: label, termLearningModuleId: termModule.id } });
      const revision = await db.termActivityRevision.create({ data: { termActivityId: row.id, revision: 1, baseActivityVersionId: version.id, title: label, meetingDetail: { create: { status: "scheduled" } } } });
      await db.termActivity.update({ where: { id: row.id }, data: { plannedRevisionId: revision.id } });
      return row.id;
    };
    for (let i = 0; i < 6; i += 1) lectureIds.push(await undated(lectureType, `Lecture ${i + 1}`));
    for (let i = 0; i < 4; i += 1) labIds.push(await undated(labType, `Lab ${i + 1}`));
  });

  afterAll(async () => { await db?.$disconnect(); });

  const slotRows = () => db.calendarSlot.findMany({ where: { termId }, include: { academicCalendarEvent: true }, orderBy: { date: "asc" } });
  const slotOn = async (date: string) => (await slotRows()).find((slot) => iso(slot.date) === date);
  const storedMeeting = async (id: string) => (await db.termActivity.findUniqueOrThrow({
    where: { id }, include: { plannedRevision: { include: { meetingDetail: true } } },
  })).plannedRevision!.meetingDetail!;

  it("lists a pinned swap that no slot carries, through the authenticated route", async () => {
    const { GET } = await import("../src/app/api/terms/[id]/calendar-slots/route");
    session.current = owner;
    const res = await GET(new NextRequest(`http://localhost/api/terms/${termId}/calendar-slots`), { params: Promise.resolve({ id: termId }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    const swaps = new Map<string, { effectiveWeekday: number }>(body.teachingDaySwaps.map((swap: { actualDate: string; effectiveWeekday: number }) => [swap.actualDate, swap]));
    expect([...swaps.keys()].sort()).toEqual(["2027-02-16", "2027-03-02", "2027-03-09"]);
    expect(swaps.get("2027-03-02")!.effectiveWeekday).toBe(3);
    expect(body.calendarSlots.find((slot: { date: string }) => slot.date.slice(0, 10) === "2027-03-02")).toBeUndefined();
    // The holiday slot on a swap date carries the holiday, not the swap; the list still names the swap.
    const holiday = body.calendarSlots.find((slot: { date: string }) => slot.date.slice(0, 10) === "2027-03-09");
    expect(holiday.slotType).toBe("holiday");
    expect(holiday.teachingDaySwap).toBeNull();
    session.current = other;
    const denied = await GET(new NextRequest(`http://localhost/api/terms/${termId}/calendar-slots`), { params: Promise.resolve({ id: termId }) });
    expect(denied.status).toBe(404);
  });

  it("keeps the swap on a slot that a course-level Add exception creates or replaces", async () => {
    const s = await S();
    expect(await slotOn("2027-03-02")).toBeUndefined();
    expect((await slotOn("2027-03-09"))?.slotType).toBe("holiday");
    for (const date of ["2027-03-02", "2027-03-09"]) {
      await s.createTermCalendarException(db, termId, { instructorId: owner.id, action: "add", activityTypeVersionId: lectureType, targetDate: new Date(date), label: "Added lecture" });
    }
    const preview = await s.previewTermCalendar(db, { instructorId: owner.id, termId, meetingPatterns: [] });
    await s.applyTermCalendar(db, { instructorId: owner.id, termId, meetingPatterns: [], previewToken: preview.previewToken, expectedCurrentCalendarSlotCount: preview.expectedCurrentCalendarSlotCount });
    // Reload: the new slot and the replaced holiday slot both still follow their swaps.
    const created = await slotOn("2027-03-02");
    expect(created?.slotType).toBe("class_day");
    expect(created?.academicCalendarEventId).toBe(swapEventIds.wednesday);
    const replaced = await slotOn("2027-03-09");
    expect(replaced?.slotType).toBe("class_day");
    expect(replaced?.academicCalendarEventId).toBe(swapEventIds.mondayOnHoliday);
    expect(created?.academicCalendarEvent?.effectiveWeekday).toBe(3);
    // A second apply is stable.
    const again = await s.previewTermCalendar(db, { instructorId: owner.id, termId, meetingPatterns: [] });
    expect(again.calendarSlotCandidates.find((c) => c.date === "2027-03-02")?.academicCalendarEventId).toBe(swapEventIds.wednesday);
  });

  it("previews and applies placement through the routes using each date's taught weekday", async () => {
    const preview = await import("../src/app/api/terms/[id]/placement-preview/route");
    const apply = await import("../src/app/api/terms/[id]/placement-apply/route");
    const call = (handler: typeof preview.POST, body: unknown) =>
      handler(new NextRequest("http://localhost/api", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: termId }) });
    session.current = null;
    expect((await call(preview.POST, { defaultMeetingTime: null })).status).toBe(401);
    session.current = other;
    expect((await call(preview.POST, { defaultMeetingTime: null })).status).toBe(404);
    session.current = owner;
    const res = await call(preview.POST, { defaultMeetingTime: null });
    expect(res.status).toBe(200);
    const planned = await res.json();
    const byKind = (ids: string[]) => planned.placements.filter((p: { termActivityId: string }) => ids.includes(p.termActivityId)).map((p: { date: string }) => p.date).sort();
    // Lectures follow Monday, including the swapped Tuesdays; the Wednesday-schedule day takes neither.
    expect(byKind(lectureIds)).toEqual(["2027-02-08", "2027-02-16", "2027-02-22", "2027-03-01", "2027-03-08", "2027-03-09"]);
    expect(byKind(labIds)).toEqual(["2027-02-09", "2027-02-23"]);
    for (const placement of planned.placements) {
      if (placement.date === "2027-03-09") expect(placement.startsAt).toBe("2027-03-09T14:00:00.000Z");
    }
    const applied = await call(apply.POST, { defaultMeetingTime: null, previewToken: planned.previewToken });
    expect(applied.status).toBe(200);
    expect((await applied.json()).placedCount).toBe(8);
    const swapLecture = planned.placements.find((p: { date: string }) => p.date === "2027-03-09");
    const stored = await storedMeeting(swapLecture.termActivityId);
    expect(stored.startsAt!.toISOString()).toBe("2027-03-09T14:00:00.000Z");
    expect(stored.calendarSlotId).toBe((await slotOn("2027-03-09"))!.id);
    // Reload: nothing left to place on the swapped dates.
    session.current = owner;
    const again = await (await call(preview.POST, { defaultMeetingTime: null })).json();
    expect(again.placements.map((p: { date: string }) => p.date)).toEqual([]);
  });

  it("resolves a timed move onto a swap date, and keeps the date the editor chose when two zones match", async () => {
    const s = await S();
    const { toCalendarSlotDto, toTermActivityDto, toTermActivityRevisionDto, toTermCalendarExceptionDto, toTermMeetingPatternDto } = await import("../src/lib/redesign-serializers");
    const { buildTermCalendarModel } = await import("../src/lib/term-calendar");
    // Two lecture zones: Auckland Wednesdays sort first (earlier start); New York Mondays follow.
    const preview = await s.previewTermCalendar(db, {
      instructorId: owner.id, termId,
      meetingPatterns: [
        { activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["wednesday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "Pacific/Auckland", startsOn: "2027-02-07", endsOn: "2027-03-12" },
        { activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York", startsOn: "2027-02-08", endsOn: "2027-03-12" },
      ],
    });
    await s.applyTermCalendar(db, {
      instructorId: owner.id, termId, previewToken: preview.previewToken, expectedCurrentCalendarSlotCount: preview.expectedCurrentCalendarSlotCount,
      meetingPatterns: [
        { activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["wednesday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "Pacific/Auckland", startsOn: "2027-02-07", endsOn: "2027-03-12" },
        { activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York", startsOn: "2027-02-08", endsOn: "2027-03-12" },
      ],
    });
    const tuesday = (await slotOn("2027-02-16"))!;
    const wednesday = (await slotOn("2027-02-17"))!;
    expect(tuesday.academicCalendarEventId).toBe(swapEventIds.mondayTuesday);
    // Tuesday 22:30 in New York is Wednesday 16:30 in Auckland.
    const startsAt = new Date("2027-02-17T03:30:00.000Z");
    const endsAt = new Date("2027-02-17T04:45:00.000Z");
    const move = async (id: string, calendarSlotId: string | null) => {
      const row = await db.termActivity.findUniqueOrThrow({ where: { id } });
      const input = {
        instructorId: owner.id, termActivityId: id, advancePointer: "planned" as const,
        draft: { title: "Lecture", detail: { behaviorFamily: "meeting" as const, calendarSlotId, startsAt, endsAt, status: "scheduled" } },
      };
      const proposed = await s.previewTermActivityRevision(db, input);
      const applied = await s.applyTermActivityRevision(db, { ...input, previewToken: proposed.previewToken, expectedCurrentRevisionId: row.plannedRevisionId });
      expect(applied).toBeTruthy();
      return storedMeeting(id);
    };
    // The editor chose the swapped Tuesday: it stays Tuesday after apply and reload.
    const chosenTuesday = await move(lectureIds[0]!, tuesday.id);
    expect(chosenTuesday.calendarSlotId).toBe(tuesday.id);
    // The editor chose Wednesday, or nothing: the first fitting pattern (Auckland) gives Wednesday.
    expect((await move(lectureIds[1]!, wednesday.id)).calendarSlotId).toBe(wednesday.id);
    expect((await move(lectureIds[2]!, null)).calendarSlotId).toBe(wednesday.id);
    // The calendar shows each meeting on the date of its persisted slot.
    const loaded = await s.listTermActivitiesForTermWithRevisions(db, owner.id, termId);
    const [slots, patterns, exceptions] = await Promise.all([slotRows(), db.termMeetingPattern.findMany({ where: { termId } }), db.termCalendarException.findMany({ where: { termId } })]);
    const model = buildTermCalendarModel({
      today: "2027-02-01", timeZone: "America/New_York", termStart: "2027-02-08", termEnd: "2027-03-12",
      calendarSlots: slots.map(toCalendarSlotDto), meetingPatterns: patterns.map(toTermMeetingPatternDto),
      exceptions: exceptions.map(toTermCalendarExceptionDto), termActivities: loaded.termActivities.map(toTermActivityDto),
      revisionsByTermActivityId: Object.fromEntries(Object.entries(loaded.revisionsByTermActivityId).map(([id, pair]) => [id, {
        planned: pair.planned ? toTermActivityRevisionDto(pair.planned) : null, delivered: pair.delivered ? toTermActivityRevisionDto(pair.delivered) : null,
      }])),
    });
    const dateOf = (id: string) => model.meetings.find((m) => m.activity.id === id)?.date;
    expect(dateOf(lectureIds[0]!)).toBe("2027-02-16");
    expect(dateOf(lectureIds[1]!)).toBe("2027-02-17");
    expect(dateOf(lectureIds[2]!)).toBe("2027-02-17");
  });
});
