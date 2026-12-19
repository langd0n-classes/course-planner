import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient, type TermActivity } from "@prisma/client";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import { buildTermWorkspaceModel, meetingSeriesLabel, summarizeTermPlanning, todayOrNextMeetings } from "../src/lib/term-calendar";
import { localDate } from "../src/lib/term-revision-rules";
import {
  toCalendarSlotDto, toTermActivityDto, toTermActivityRevisionDto, toTermCalendarExceptionDto,
  toTermDto, toTermMeetingPatternDto,
} from "../src/lib/redesign-serializers";
import { loadDemoCourse } from "../src/services/redesign/demo-course-service";
import { loadInstructorOverview } from "../src/services/redesign/home-overview-service";
import { listTermActivitiesForTermWithRevisions } from "../src/services/redesign/term-activity-service";
import { loadTermTeachingDaySwaps } from "../src/services/redesign/term-swaps";

async function main() {
  assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
  const db = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  let queries = 0;
  db.$on("query", () => { queries++; });

  try {
    const now = new Date("2026-11-16T02:00:00Z");
    const owner = await db.instructor.create({ data: { email: `owner-${randomUUID()}@example.test`, name: "Owner" } });
    const other = await db.instructor.create({ data: { email: `other-${randomUUID()}@example.test`, name: "Other" } });
    assert.deepEqual(await loadInstructorOverview(db, owner.id, "UTC", now), { courses: [] });
    const demo = await loadDemoCourse(db, owner.id, undefined, now);
    const otherDemo = await loadDemoCourse(db, other.id, undefined, now);
    const course = await db.course.findUniqueOrThrow({
      where: { id: demo.courseId },
      include: { terms: { orderBy: { startDate: "asc" } } },
    });
    const [first, second] = course.terms;
    assert.ok(first && second);
    await db.term.update({ where: { id: first.id }, data: { status: "active" } });
    const hiddenCourse = await db.course.create({
      data: { instructorId: owner.id, shortId: `archived-${randomUUID()}`, title: "Archived", number: "ZZ 001", archivedAt: now },
    });
    const adoption = await db.termActivity.findFirstOrThrow({ where: { termId: first.id, archivedAt: null } });
    await db.termActivity.update({ where: { id: adoption.id }, data: { archivedAt: now } });

    const otherCourse = await db.course.findUniqueOrThrow({
      where: { id: otherDemo.courseId },
      include: { activities: true, terms: { include: { activities: true } } },
    });
    const otherIds = [
      otherCourse.id,
      ...otherCourse.activities.map(({ id }) => id),
      ...otherCourse.terms.flatMap(({ id, activities }) => [id, ...activities.map((activity) => activity.id)]),
    ];

    const read = async (callerTimeZone = "UTC") => {
      const before = queries;
      const result = await loadInstructorOverview(db, owner.id, callerTimeZone, now);
      assert.deepEqual(result.courses.map(({ id }) => id), [course.id]);
      const serialized = JSON.stringify(result);
      for (const id of [...otherIds, hiddenCourse.id]) {
        assert.ok(!serialized.includes(id), `Overview leaked id ${id}`);
      }
      return { terms: result.courses[0].terms, queryCount: queries - before };
    };

    await db.term.update({ where: { id: second.id }, data: { archivedAt: now } });
    const one = await read();
    assert.deepEqual(one.terms.map(({ id }) => id), [first.id]);
    const third = await db.term.create({
      data: {
        courseId: course.id, institutionId: first.institutionId, academicCalendarId: first.academicCalendarId,
        code: `extra-${randomUUID()}`, name: "Extra Term", startDate: first.startDate, endDate: first.endDate, status: "active",
      },
    });
    await db.term.update({ where: { id: second.id }, data: { archivedAt: null } });
    const three = await read();
    assert.equal(three.queryCount, one.queryCount);
    assert.equal(three.terms.length, 3);
    assert.equal(three.terms.filter(({ status }) => status === "active").length, 2);
    assert.equal(three.terms.find(({ id }) => id === third.id)?.details?.setup.activities, 0);

    async function assertCalendarParity(termId: string, callerTimeZone: string) {
      const { terms } = await read(callerTimeZone);
      const details = terms.find(({ id }) => id === termId)?.details;
      const saved = await db.term.findUniqueOrThrow({
        where: { id: termId },
        include: {
          meetingPatterns: { include: { activityTypeVersion: true }, orderBy: [{ startsOn: "asc" }, { id: "asc" }] },
          calendarSlots: { include: { academicCalendarEvent: true } },
          calendarExceptions: { include: { activityTypeVersion: true } },
          learningModules: true,
        },
      });
      const raw = await listTermActivitiesForTermWithRevisions(db, owner.id, termId);
      const calendarSlots = saved.calendarSlots.map(toCalendarSlotDto);
      const exceptions = saved.calendarExceptions.map(toTermCalendarExceptionDto);
      const timeZone = saved.meetingPatterns[0]?.timeZone ?? callerTimeZone;
      const swaps = await loadTermTeachingDaySwaps(db, saved);
      const termActivities = (raw.termActivities as TermActivity[]).filter((activity) => !activity.archivedAt).map(toTermActivityDto);
      const today = localDate(now, timeZone)!;
      const model = buildTermWorkspaceModel({
        term: { ...toTermDto(saved), meetingPatterns: saved.meetingPatterns.map(toTermMeetingPatternDto) },
        today, timeZone, calendarSlots, exceptions, termActivities,
        teachingDaySwaps: [...swaps.values()].map(({ eventId, date, ...swap }) => ({ sourceEventId: eventId, actualDate: date, ...swap })),
        revisionsByTermActivityId: Object.fromEntries(termActivities.map(({ id }) => {
          const { planned, delivered } = raw.revisionsByTermActivityId[id];
          return [id, { planned: planned && toTermActivityRevisionDto(planned), delivered: delivered && toTermActivityRevisionDto(delivered) }];
        })),
        learningModuleSequences: new Map(saved.learningModules.map(({ id, sequence }) => [id, sequence])),
      });
      const planning = summarizeTermPlanning(model, calendarSlots, exceptions);
      assert.ok(details);
      assert.equal(details.setup.activities, termActivities.length);
      assert.equal(details.attention.awaitingConfirmation.count, planning.awaitingConfirmation.length);
      assert.equal(details.attention.gaps.count, planning.gaps.length);
      assert.equal(details.attention.undatedMeetings.count, planning.undatedMeetings.length);
      assert.equal(details.attention.undatedMilestones.count, model.undatedMilestones.length);

      const placedMeetings = model.meetings.length - planning.cancelledMeetings.length;
      assert.equal(details.setup.placedMeetings, placedMeetings);
      assert.equal(details.setup.totalMeetings, placedMeetings + planning.undatedMeetings.length);

      const next = todayOrNextMeetings(model, today);
      assert.equal(details.isToday, next.isToday);
      assert.deepEqual(
        details.meetings.map(({ date, startsAt, seriesLabel, title }) => ({ date, startsAt, seriesLabel, title })),
        (next.isToday ? next.meetings : next.meetings.slice(0, 1)).map((meeting) => ({
          date: meeting.date, startsAt: meeting.startsAt, seriesLabel: meetingSeriesLabel(meeting), title: meeting.title,
        })),
      );
      return details;
    }

    // The upcoming-date edit needs a meeting whose planned revision is effective.
    const source = await db.termActivity.findFirstOrThrow({
      where: { termId: first.id, archivedAt: null, deliveredRevisionId: null, plannedRevision: { meetingDetail: { isNot: null } } },
      orderBy: { id: "asc" },
    });
    assert.ok(source.plannedRevisionId);
    await db.termMeetingActivityRevision.update({
      where: { termActivityRevisionId: source.plannedRevisionId },
      data: { startsAt: new Date("2026-11-17T05:30:00Z") },
    });
    const upcoming = await assertCalendarParity(first.id, "UTC");
    assert.equal(upcoming.isToday, false);
    assert.equal(upcoming.meetings[0]?.id, source.id);

    // An undated plan becomes a dated delivery on November 15 in New York.
    const meeting = await db.termActivity.create({
      data: {
        termId: third.id, courseId: source.courseId, activityId: source.activityId,
        plannedActivityVersionId: source.plannedActivityVersionId, activityTypeVersionId: source.activityTypeVersionId,
        adoptedLabel: source.adoptedLabel,
      },
    });
    const planned = await db.termActivityRevision.create({
      data: {
        termActivityId: meeting.id, revision: 1, baseActivityVersionId: source.plannedActivityVersionId,
        title: "Undated plan", meetingDetail: { create: { status: "scheduled" } },
      },
    });
    const delivered = await db.termActivityRevision.create({
      data: {
        termActivityId: meeting.id, revision: 2, baseActivityVersionId: source.plannedActivityVersionId,
        title: "Delivered meeting", meetingDetail: { create: { startsAt: new Date("2026-11-15T23:00:00Z") } },
      },
    });
    await db.termActivity.update({
      where: { id: meeting.id },
      data: { plannedRevisionId: planned.id, deliveredRevisionId: delivered.id },
    });

    const local = await assertCalendarParity(third.id, "America/New_York");
    assert.equal(local.isToday, true);
    assert.equal(local.meetings.length, 1);
    assert.equal(local.meetings[0].title, delivered.title);
    assert.equal(local.meetings[0].date, "2026-11-15");
    assert.equal(local.setup.placedMeetings, 1);
    assert.equal(local.attention.undatedMeetings.count, 0);
    const utc = await assertCalendarParity(third.id, "UTC");
    assert.equal(utc.isToday, false);
    assert.deepEqual(utc.meetings, []);

    await db.term.updateMany({ where: { courseId: course.id, status: "active" }, data: { status: "closed" } });
    assert.equal((await read()).terms.filter(({ status }) => status === "active").length, 0);
    await db.term.updateMany({ where: { courseId: course.id }, data: { archivedAt: now } });
    assert.deepEqual((await read()).terms, []);
    console.log(`Home overview passed: ${one.queryCount} SQL statements for one Term and ${three.queryCount} for three Terms.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
