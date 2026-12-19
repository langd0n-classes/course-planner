import { effectiveEffort } from "../src/lib/effort";
import { previewTermCalendar, applyTermCalendar, createAcademicCalendarVersion } from "../src/services/redesign/academic-calendar-service";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import { localDate } from "../src/lib/term-revision-rules";
import { previewMilestoneDating, applyMilestoneDating } from "../src/services/redesign/milestone-dating-service";
import { advancePlannedRevisions, createRevisionSnapshots, revisionInclude } from "../src/services/redesign/term-activity-service";
import { assignTermMeetingNumbers } from "../src/services/redesign/meeting-series-service";
import { demoSemesters, loadDemoCourse, recordDemoMeetingDelivery } from "../src/services/redesign/demo-course-service";
import { NotFoundError } from "../src/services/redesign/errors";

async function checkSchedule(db: Prisma.TransactionClient, termId: string, expectedGaps: string[], loadDay: string) {
  const rows = await db.termActivity.findMany({
    where: { termId },
    include: {
      activity: true,
      plannedRevision: { include: revisionInclude },
      deliveredRevision: { include: revisionInclude },
    },
  });
  const slots = await db.calendarSlot.findMany({ where: { termId } });
  const classDays = new Set(slots.filter(slot => slot.slotType === "class_day").map(slot => slot.date.toISOString().slice(0, 10)));
  assert.ok(slots.some(slot => slot.slotType === "holiday"));
  assert.ok(slots.some(slot => slot.slotType === "break_day"));
  const occupied = new Set<string>();
  const events = [];
  let differences = 0;
  let firstLabDay: string | undefined;
  for (const row of rows) {
    const revision = row.plannedRevision!;
    const meeting = revision.meetingDetail;
    let time = meeting?.startsAt;
    if (meeting) {
      assert.ok(meeting.startsAt && meeting.endsAt && meeting.calendarSlotId);
      const day = localDate(meeting.startsAt, "America/New_York")!;
      if (row.activity.stableCode === "ACT-LAB-01") firstLabDay = day;
      const delivered = row.deliveredRevision;
      assert.equal(Boolean(delivered), day < loadDay, `Delivery on ${day} with load day ${loadDay}`);
      if (delivered) {
        const meetingContent = ({ calendarSlotId, startsAt, endsAt, status, modality, overrideReason, overrideEvidence }: typeof meeting) =>
          ({ calendarSlotId, startsAt, endsAt, status, modality, overrideReason, overrideEvidence });
        const actions = (entry: typeof revision) => entry.topicActions.map(({ topicVersionId, action, notes, provenance }) =>
          ({ topicVersionId, action, notes, provenance }));
        const milestones = (entry: typeof revision) => entry.milestones.map(({
          sourceTemplateId, role, label, linkedTermActivityId, occursAt, timeZone, anchorPolicy, notes, provenance,
        }) => ({ sourceTemplateId, role, label, linkedTermActivityId, occursAt, timeZone, anchorPolicy, notes, provenance }));
        assert.notEqual(delivered.id, revision.id);
        assert.equal(delivered.baseActivityVersionId, revision.baseActivityVersionId);
        assert.equal(delivered.title, revision.title);
        assert.equal(delivered.summary, revision.summary);
        assert.deepEqual(meetingContent(delivered.meetingDetail!), meetingContent(meeting));
        assert.deepEqual(milestones(delivered), milestones(revision));
        assert.equal(row.lifecycleState, meeting.status);
        if (row.activity.stableCode === "ACT-LAB-01") {
          assert.ok(delivered.changeReason);
          assert.equal(actions(delivered).length, actions(revision).length - 1);
          assert.ok(actions(delivered).every(action => actions(revision).some(planned =>
            planned.topicVersionId === action.topicVersionId && planned.action === action.action)));
          differences++;
        } else {
          assert.deepEqual(actions(delivered), actions(revision));
        }
      }
      assert.ok(classDays.has(day));
      occupied.add(day);
      const isLecture = row.activity.stableCode.startsWith("ACT-LEC-");
      assert.ok((isLecture ? [2, 4] : [5]).includes(new Date(day).getUTCDay()));
      assert.equal(meeting.endsAt.getTime() - meeting.startsAt.getTime(), (isLecture ? 75 : 50) * 60_000);
    } else {
      assert.equal(row.deliveredRevisionId, null);
      const milestones = revision.milestones;
      const due = milestones.find(milestone => milestone.role === "due")?.occursAt;
      const releases = milestones.filter(milestone => milestone.role === "release" || milestone.role === "phase_release");
      for (const milestone of milestones) {
        assert.ok(milestone.occursAt && milestone.linkedTermActivityId && milestone.sourceTemplateId);
        assert.equal(milestone.timeZone, "America/New_York");
        assert.equal(milestone.anchorPolicy, "follow_activity");
      }
      if (due) {
        assert.ok(releases.every(milestone => milestone.occursAt! < due));
        const dueDay = localDate(due, "America/New_York")!;
        const nextDay = new Date(new Date(dueDay).getTime() + 86_400_000).toISOString().slice(0, 10);
        assert.ok(classDays.has(dueDay) || classDays.has(nextDay));
      }
      time = due ?? releases[0]?.occursAt;
    }
    for (const action of (row.deliveredRevision ?? revision).topicActions) {
      if (time) events.push({ action, time });
    }
  }
  assert.equal(rows.filter(row => row.activity.stableCode.startsWith("ACT-LEC-")).length, 27);
  assert.equal(rows.filter(row => row.activity.stableCode.startsWith("ACT-LAB-")).length, 13);
  assert.equal(occupied.size, 40);
  assert.ok(firstLabDay);
  assert.equal(differences, Number(firstLabDay < loadDay));
  assert.deepEqual([...classDays].filter(day => !occupied.has(day)).sort(), expectedGaps);
  const introduced = new Set<string>();
  const practiced = new Set<string>();
  for (const { action, time } of events.sort((a, b) => a.time.getTime() - b.time.getTime())) {
    if (action.action === "introduced") introduced.add(action.topicVersionId);
    if (action.action === "practiced") {
      assert.ok(introduced.has(action.topicVersionId), `Practice before introduction at ${time.toISOString()}`);
      practiced.add(action.topicVersionId);
    }
    if (action.action === "assessed") {
      assert.ok(introduced.has(action.topicVersionId) && practiced.has(action.topicVersionId),
        `Assessment before introduction or practice at ${time.toISOString()}`);
    }
  }
}

async function checkBatchRevisions(db: PrismaClient, termId: string) {
  const rollback = new Error("batch regression complete");
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'America/New_York'`;
      const activity = await tx.termActivity.findFirstOrThrow({
        where: { termId, activity: { stableCode: "ACT-CHECK-01" } },
        include: { plannedRevision: { include: revisionInclude }, revisions: { select: { revision: true } } },
      });
      const original = activity.plannedRevision!;
      const anchor = original.milestones[0];
      const labels = ["Draft", "Review", "Revise", "Submit", "Reflect"];
      let plannedRevisionId = original.id;
      for (const [index, expectedOrder] of [labels, [...labels].reverse()].entries()) {
        const [saved] = await createRevisionSnapshots(tx, [{
          termActivityId: activity.id.toUpperCase(),
          baseActivityVersionId: original.baseActivityVersionId,
          revision: Math.max(...activity.revisions.map(row => row.revision)) + index + 1,
          title: original.title,
          summary: original.summary,
          createdByInstructorId: null,
          detail: { behaviorFamily: "assessment" },
          topicActions: [],
          milestones: expectedOrder.map(label => ({
            role: anchor.role, label, anchorPolicy: anchor.anchorPolicy,
            sourceTemplateId: anchor.sourceTemplateId!.toUpperCase(),
            linkedTermActivityId: anchor.linkedTermActivityId!.toUpperCase(),
            occursAt: anchor.occursAt,
          })),
        }]);
        const started = Date.now();
        await advancePlannedRevisions(tx, [{
          termActivityId: activity.id, expectedPlannedRevisionId: plannedRevisionId, plannedRevisionId: saved.id,
        }]);
        plannedRevisionId = saved.id;
        const read = await tx.termActivity.findUniqueOrThrow({
          where: { id: activity.id }, include: { plannedRevision: { include: revisionInclude } },
        });
        assert.deepEqual(read.plannedRevision!.milestones.map(row => row.label), expectedOrder);
        const timestamps = read.plannedRevision!.milestones.map(row => row.createdAt.getTime());
        assert.deepEqual(timestamps.map(time => time - timestamps[0]), [0, 1, 2, 3, 4]);
        assert.ok(read.updatedAt.getTime() >= started && read.updatedAt.getTime() <= Date.now());
      }

      const meeting = await tx.termActivity.findFirstOrThrow({ where: { termId, seriesNumber: { not: null } } });
      await tx.termActivity.update({ where: { id: meeting.id }, data: { seriesNumber: null } });
      const started = Date.now();
      assert.equal((await assignTermMeetingNumbers(tx, termId)).assigned, 1);
      const read = await tx.termActivity.findUniqueOrThrow({ where: { id: meeting.id } });
      assert.ok(read.seriesNumber !== null);
      assert.ok(read.updatedAt.getTime() >= started && read.updatedAt.getTime() <= Date.now());
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
  console.log("Postgres batch regressions: two ordered revisions, uppercase UUIDs, and UTC timestamps passed");
}

async function main() {
  assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
  const db = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  let queryCount = 0;
  db.$on("query", () => { queryCount += 1; });
  try {
    const runId = randomUUID();
    // It is still September 8 in New York. That day's lecture remains planned.
    const today = new Date("2026-09-09T02:00:00Z");
    const other = await db.instructor.create({ data: { email: `other-${runId}@example.test`, name: "Other" } });
    const owner = await db.instructor.create({ data: { email: `owner-${runId}@example.test`, name: "Owner" } });
    queryCount = 0;
    const started = performance.now();
    const spring = await loadDemoCourse(db, other.id, undefined, new Date("2027-01-15"));
    console.log(`First demo load: ${(performance.now() - started).toFixed(1)} ms, ${queryCount} database queries`);
    assert.ok(queryCount < 400, `First demo load used ${queryCount} database statements (expected fewer than 400)`);
    const springTerm = await db.term.findFirstOrThrow({ where: { courseId: spring.courseId, code: "SP27" } });
    await checkSchedule(db, springTerm.id, ["2027-04-29", "2027-04-30"], "2027-01-14");
    const priorInstitution = await db.institution.create({ data: { name: `Demo Institution (${owner.id})` } });
    const priorCourse = await db.course.create({ data: {
      instructorId: owner.id, shortId: "000", number: "EX 100", title: "Earlier Demo", demoKey: "generic-demo-v1",
      institutions: { create: { institutionId: priorInstitution.id } },
    } });
    const lateDay = new Date("2026-12-01T17:00:00Z");
    const lateInstructor = await db.instructor.create({ data: { email: `late-${runId}@example.test`, name: "Late" } });
    queryCount = 0;
    const lateStarted = performance.now();
    const late = await loadDemoCourse(db, lateInstructor.id, undefined, lateDay);
    console.log(`Late demo load: ${(performance.now() - lateStarted).toFixed(1)} ms, ${queryCount} database queries`);
    assert.ok(queryCount < 600, `Late demo load used ${queryCount} database statements (expected fewer than 600)`);
    const [lateSemester] = demoSemesters(lateDay);
    const lateTerm = await db.term.findUniqueOrThrow({
      where: { courseId_code: { courseId: late.courseId, code: lateSemester.code } },
    });
    await checkSchedule(db, lateTerm.id, ["2026-12-10", "2026-12-11"], "2026-12-01");
    assert.ok(await db.termActivity.count({ where: { termId: lateTerm.id, deliveredRevisionId: { not: null } } }) > 20);
    const readOtherInstructor = () => db.instructor.findUniqueOrThrow({
      where: { id: other.id },
      include: {
        courses: {
          orderBy: { id: "asc" },
          include: {
            terms: {
              orderBy: { id: "asc" },
              include: {
                activities: { orderBy: { id: "asc" } },
                calendarSlots: { orderBy: { id: "asc" } },
                learningModules: { orderBy: { id: "asc" } },
              },
            },
            activities: { orderBy: { id: "asc" } },
            learningModules: { orderBy: { id: "asc" } },
          },
        },
      },
    });
    const otherBefore = await readOtherInstructor();
    const otherTypesBefore = await db.activityType.count({ where: { instructorId: other.id } });

    const first = await loadDemoCourse(db, owner.id, undefined, today);
    assert.deepEqual(await db.course.findUnique({ where: { id: priorCourse.id } }), priorCourse);
    assert.equal(first.created, true);
    const course = await db.course.findUniqueOrThrow({
      where: { id: first.courseId },
      include: { terms: { include: { activities: true, calendarSlots: true, meetingPatterns: true, learningModules: true } }, activities: true, learningModules: true },
    });
    const sizes = await db.courseEffortSize.findMany({ where: { courseId: course.id }, orderBy: { sequence: "asc" } });
    assert.deepEqual(sizes.map(({ label, scale, minMinutes, maxMinutes }) => ({ label, scale, minMinutes, maxMinutes })), [
      { label: "Small", scale: "student", minMinutes: 30, maxMinutes: 45 },
      { label: "Medium", scale: "student", minMinutes: 60, maxMinutes: 120 },
      { label: "Large", scale: "student", minMinutes: 180, maxMinutes: 300 },
    ]);
    assert.equal(await db.courseEffortPartKind.count({ where: { courseId: course.id } }), 2);
    const readVersions = () => db.activityVersion.findMany({
      where: { activity: { courseId: course.id } },
      orderBy: { id: "asc" },
      include: {
        activity: { select: { stableCode: true } },
        meetingDetail: true, courseworkDetail: true, assessmentDetail: true, effortParts: { orderBy: { sequence: "asc" } },
      },
    });
    const versions = await readVersions();
    let partsFound = false;
    for (const version of versions) {
      const detail = version.courseworkDetail ?? version.assessmentDetail;
      if (!detail) continue;
      if (version.activity.stableCode === "ACT-OPEN-PRACTICE") {
        assert.equal(effectiveEffort(detail, null), null);
        assert.equal(version.effortParts.length, 0);
        continue;
      }
      assert.ok(detail.effortMinMinutes && detail.effortMaxMinutes);
      assert.ok(detail.effortMaxMinutes >= detail.effortMinMinutes);
      if (version.effortParts.length) {
        partsFound = true;
        assert.equal(detail.effortMinMinutes, version.effortParts.reduce((sum, part) => sum + part.minMinutes, 0));
        assert.equal(detail.effortMaxMinutes, version.effortParts.reduce((sum, part) => sum + part.maxMinutes, 0));
      }
    }
    assert.ok(partsFound);
    const effortBefore = { sizes, versions };
    assert.equal(course.terms.length, 2);
    const [current, next] = demoSemesters(today);
    const termFor = (code: string) => {
      const term = course.terms.find((candidate) => candidate.code === code);
      assert.ok(term, `Term ${code} is missing`);
      return term;
    };
    for (const semester of [current, next]) {
      const term = termFor(semester.code);
      assert.equal(term.name, semester.name);
      assert.equal(term.startDate.toISOString().slice(0, 10), semester.startDate.toISOString().slice(0, 10));
      assert.equal(term.endDate.toISOString().slice(0, 10), semester.endDate.toISOString().slice(0, 10));
      assert.equal(term.status, semester.inProgress ? "active" : "planned");
      assert.ok(term.calendarSlots.length > 20);
      assert.equal(term.meetingPatterns.length, 2);
    }
    // The current Term is populated. The next Term has its calendar only.
    const currentTerm = termFor(current.code);
    assert.equal(currentTerm.learningModules.length, course.learningModules.length);
    assert.equal(currentTerm.activities.length, course.activities.length);
    assert.ok(currentTerm.activities.length > 0);
    assert.notEqual(currentTerm.institutionId, priorInstitution.id);
    await checkSchedule(db, currentTerm.id, ["2026-12-10", "2026-12-11"], "2026-09-08");
    await checkBatchRevisions(db, currentTerm.id);
    const afterTermDelivery = {
      instructorId: owner.id, termId: currentTerm.id, today: new Date("2026-12-12T12:00:00Z"),
    };
    const deliveryState = () => db.termActivity.findMany({
      where: { termId: currentTerm.id }, orderBy: { id: "asc" },
      include: { revisions: { orderBy: { revision: "asc" } } },
    });
    const beforeDelivery = await deliveryState();
    await assert.rejects(db.$transaction(tx => recordDemoMeetingDelivery(tx, {
      ...afterTermDelivery, instructorId: other.id,
    })), NotFoundError);
    await assert.rejects(db.$transaction(async tx => {
      await tx.term.update({ where: { id: currentTerm.id }, data: { status: "closed" } });
      await recordDemoMeetingDelivery(tx, afterTermDelivery);
    }), { name: "DomainInvariantError", message: "Delivered revisions may only be created for active Terms" });
    const pendingMeetings = await db.termActivity.findMany({
      where: {
        termId: currentTerm.id, deliveredRevisionId: null,
        plannedRevision: { meetingDetail: { calendarSlotId: { not: null } } },
      },
    });
    assert.ok(pendingMeetings.length > 1);
    const [racingMeeting] = pendingMeetings;
    for (const pointerChange of [
      { plannedRevisionId: null },
      { deliveredRevisionId: racingMeeting.plannedRevisionId },
    ]) {
      let changedPointers: number | undefined;
      await assert.rejects(db.$transaction(tx => recordDemoMeetingDelivery(new Proxy(tx, {
        get(target, key, receiver) {
          if (key !== "$executeRaw") return Reflect.get(target, key, receiver);
          return async (query: Prisma.Sql) => {
            await tx.termActivity.update({ where: { id: racingMeeting.id }, data: pointerChange });
            changedPointers = await tx.$executeRaw(query);
            return changedPointers;
          };
        },
      }), afterTermDelivery)), { name: "ConcurrencyConflictError" });
      assert.equal(changedPointers, pendingMeetings.length - 1);
    }
    assert.deepEqual(await deliveryState(), beforeDelivery);
    console.log("Postgres demo delivery: ownership, closed Term, and atomic rollback on stale planned or delivered pointers passed");
    const deliveryTimestampChecked = new Error("delivery timestamp checked");
    await assert.rejects(db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'America/New_York'`;
      const timestampBefore = await tx.termActivity.findUniqueOrThrow({
        where: { id: racingMeeting.id }, select: { updatedAt: true },
      });
      await tx.termActivityMilestone.create({ data: {
        termActivityRevisionId: racingMeeting.plannedRevisionId!,
        role: "due", label: "Meeting checkpoint",
        anchorPolicy: "fixed_instant", occursAt: new Date("2026-12-04T19:00:00Z"),
      } });
      await recordDemoMeetingDelivery(tx, afterTermDelivery);
      const timestampAfter = await tx.termActivity.findUniqueOrThrow({
        where: { id: racingMeeting.id }, select: { updatedAt: true },
      });
      const expectedUpdatedAt = await tx.$queryRaw<Array<{ timestamp: Date }>>`
        SELECT (now() AT TIME ZONE 'UTC') AS timestamp
      `;
      assert.ok(timestampAfter.updatedAt > timestampBefore.updatedAt);
      assert.ok(Math.abs(timestampAfter.updatedAt.getTime() - expectedUpdatedAt[0].timestamp.getTime()) < 1_000);
      await checkSchedule(tx, currentTerm.id, ["2026-12-10", "2026-12-11"], "2026-12-12");
      throw deliveryTimestampChecked;
    }, { timeout: 30_000 }), error => error === deliveryTimestampChecked);
    console.log("Postgres demo delivery: New York session timestamp and before, inside, and after the Term passed");
    const workExamples = await db.termActivity.findMany({
      where: { termId: currentTerm.id, activity: { stableCode: { in: [
        "ACT-TEAM-PROJECT", "ACT-FINAL-PROJECT", "ACT-CHECK-01", "ACT-OPEN-PRACTICE", "ACT-PREP-07",
      ] } } },
      include: { activity: true, plannedRevision: { include: { milestones: true } } },
    });
    const workMilestones = (code: string) => workExamples.find(row => row.activity.stableCode === code)!.plannedRevision!.milestones;
    const windowFor = (code: string) => {
      const dates = new Map(workMilestones(code).map(row => [row.role, row.occursAt!.getTime()]));
      return { release: dates.get("release")!, phase: dates.get("phase_release"), due: dates.get("due")! };
    };
    const team = windowFor("ACT-TEAM-PROJECT");
    const final = windowFor("ACT-FINAL-PROJECT");
    const prep = windowFor("ACT-PREP-07");
    assert.ok(team.due - team.release >= 7 * 86_400_000);
    assert.ok(team.release < team.phase! && team.phase! < team.due);
    assert.ok(final.release < final.phase! && final.phase! < final.due);
    assert.ok(team.release < prep.due && prep.release < team.due);
    assert.deepEqual(workMilestones("ACT-CHECK-01").map(row => [row.role, row.occursAt?.toISOString()]),
      [["due", "2026-09-08T21:00:00.000Z"]]);
    assert.deepEqual(workMilestones("ACT-OPEN-PRACTICE").map(row => row.role), ["release"]);
    const datingInput = { instructorId: owner.id, termId: currentTerm.id };
    const placedActivityId = currentTerm.activities.find(activity =>
      versions.some(version => version.id === activity.plannedActivityVersionId && version.meetingDetail))!.id;
    const readPlaced = () => db.termActivity.findUniqueOrThrow({
      where: { id: placedActivityId },
      include: { plannedRevision: { include: { meetingDetail: true } } },
    });
    const placedBeforeCalendar = await readPlaced();
    const patternsBefore = await db.termMeetingPattern.findMany({ where: { termId: currentTerm.id } });
    const courseworkType = versions.find(version => version.courseworkDetail)!.activityTypeVersionId;
    const storedOutsideInput = await db.termMeetingPattern.create({ data: {
      termId: currentTerm.id, activityTypeVersionId: courseworkType,
      daysOfWeek: ["monday"], startTimeLocal: "12:00", timeZone: "UTC",
      startsOn: currentTerm.startDate, endsOn: currentTerm.endDate,
    } });
    const calendarInput = { ...datingInput, meetingPatterns: patternsBefore.map(pattern => ({
      activityTypeVersionId: pattern.activityTypeVersionId, label: pattern.label,
      daysOfWeek: pattern.daysOfWeek, startTimeLocal: pattern.startTimeLocal,
      endTimeLocal: pattern.endTimeLocal, timeZone: pattern.timeZone,
      startsOn: pattern.startsOn.toISOString().slice(0, 10),
      endsOn: pattern.endsOn.toISOString().slice(0, 10),
    })) };
    const calendar = await previewTermCalendar(db, calendarInput);
    await applyTermCalendar(db, { ...calendarInput, previewToken: calendar.previewToken,
      expectedCurrentCalendarSlotCount: calendar.expectedCurrentCalendarSlotCount });
    const placedAfterCalendar = await readPlaced();
    assert.equal(placedAfterCalendar.plannedRevision?.meetingDetail?.calendarSlotId,
      placedBeforeCalendar.plannedRevision?.meetingDetail?.calendarSlotId);
    assert.ok(placedAfterCalendar.plannedRevision?.meetingDetail?.calendarSlotId);
    assert.ok(await db.termMeetingPattern.findUnique({ where: { id: storedOutsideInput.id } }));
    console.log("Postgres calendar apply: retained meeting slot pointer and unrelated stored pattern passed");
    // Roll back this isolated regression fixture after checking real FK behavior.
    const calendarRegressionDone = new Error("calendar regression complete");
    try {
      await db.$transaction(async tx => {
        const testTerm = await tx.term.create({ data: {
          courseId: currentTerm.courseId, institutionId: currentTerm.institutionId,
          academicCalendarId: currentTerm.academicCalendarId,
          academicCalendarVersionId: currentTerm.academicCalendarVersionId,
          code: `review-${runId}`, name: "Calendar regression", status: "active",
          startDate: new Date("2027-03-01"), endDate: new Date("2027-03-05"),
        } });
        const lectureVersion = versions.find(version => version.meetingDetail)!;
        const labType = await tx.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "meeting" } });
        const labTypeVersion = await tx.activityTypeVersion.create({ data: { activityTypeId: labType.id, revision: 1, label: "Lab", createdByInstructorId: owner.id } });
        // A submitted meeting pattern needs a version the Course has enabled.
        await tx.courseActivityTypeVersion.create({ data: { courseId: currentTerm.courseId, activityTypeVersionId: labTypeVersion.id } });
        const testDb = { $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx) };
        const pattern = (activityTypeVersionId: string, label: string, daysOfWeek: string[]) => ({
          activityTypeVersionId, label, daysOfWeek, startTimeLocal: "09:00", endTimeLocal: "10:00",
          timeZone: "America/New_York", startsOn: "2027-03-01", endsOn: "2027-03-05",
        });
        const lecturePattern = pattern(lectureVersion.activityTypeVersionId, "Lecture", ["monday", "wednesday"]);
        const labPattern = pattern(labTypeVersion.id, "Lab", ["friday"]);
        const request = { instructorId: owner.id, termId: testTerm.id, meetingPatterns: [lecturePattern, labPattern] };
        const initial = await previewTermCalendar(testDb, request);
        await applyTermCalendar(testDb, { ...request, previewToken: initial.previewToken, expectedCurrentCalendarSlotCount: initial.expectedCurrentCalendarSlotCount });
        const slots = await tx.calendarSlot.findMany({ where: { termId: testTerm.id }, orderBy: { date: "asc" } });
        assert.equal(slots.length, 3);
        // Distinct master Activities are required by the Term adoption key.
        const meetingVersions = versions.filter(version => version.meetingDetail);
        assert.ok(meetingVersions.length >= 2);
        for (const [index, typeVersion] of [lectureVersion.activityTypeVersionId, labTypeVersion.id].entries()) {
          const version = meetingVersions[index];
          const activity = await tx.termActivity.create({ data: {
            termId: testTerm.id, courseId: testTerm.courseId, activityId: version.activityId,
            plannedActivityVersionId: version.id, activityTypeVersionId: typeVersion, adoptedLabel: index ? "Lab" : "Lecture",
          } });
          const slot = slots[index ? 2 : 0];
          const revision = await tx.termActivityRevision.create({ data: {
            termActivityId: activity.id, baseActivityVersionId: version.id, revision: 1, title: activity.adoptedLabel,
            meetingDetail: { create: { calendarSlotId: slot.id, startsAt: new Date(`${slot.date.toISOString().slice(0, 10)}T14:00:00Z`), status: "scheduled" } },
          } });
          await tx.termActivity.update({ where: { id: activity.id }, data: { plannedRevisionId: revision.id } });
        }
        const state = async () => ({
          slots: await tx.calendarSlot.findMany({ where: { termId: testTerm.id }, orderBy: { id: "asc" } }),
          patterns: await tx.termMeetingPattern.findMany({ where: { termId: testTerm.id }, orderBy: { id: "asc" } }),
          meetings: await tx.termMeetingActivityRevision.findMany({ where: { termActivityRevision: { termActivity: { termId: testTerm.id } } }, orderBy: { termActivityRevisionId: "asc" } }),
        });
        const beforePartial = await state();
        const partialRequest = { ...request, meetingPatterns: [labPattern] };
        const partial = await previewTermCalendar(testDb, partialRequest);
        await applyTermCalendar(testDb, { ...partialRequest, previewToken: partial.previewToken, expectedCurrentCalendarSlotCount: partial.expectedCurrentCalendarSlotCount });
        const afterPartial = await state();
        assert.deepEqual(afterPartial.slots.map(slot => slot.id), beforePartial.slots.map(slot => slot.id));
        assert.deepEqual(afterPartial.meetings, beforePartial.meetings);
        const removeRequest = { ...request, meetingPatterns: [{ ...lecturePattern, daysOfWeek: ["wednesday"] }] };
        const removal = await previewTermCalendar(testDb, removeRequest);
        assert.equal(removal.affectedMeetingCount, 1);
        const beforeRefusal = await state();
        await assert.rejects(applyTermCalendar(testDb, { ...removeRequest, previewToken: removal.previewToken, expectedCurrentCalendarSlotCount: removal.expectedCurrentCalendarSlotCount }), { name: "CalendarSlotRemovalError", message: /2027-03-01/ });
        assert.deepEqual(await state(), beforeRefusal);
        const lectureActivity = await tx.termActivity.findFirstOrThrow({ where: { termId: testTerm.id, adoptedLabel: "Lecture" } });
        const original = await tx.termActivityRevision.findUniqueOrThrow({ where: { id: lectureActivity.plannedRevisionId! }, include: { meetingDetail: true } });
        // A superseded planned revision must release its old calendar date.
        const moved = await tx.termActivityRevision.create({ data: {
          termActivityId: lectureActivity.id, baseActivityVersionId: original.baseActivityVersionId,
          revision: 2, title: "Moved lecture",
          meetingDetail: { create: { calendarSlotId: slots[1].id, startsAt: new Date("2027-03-03T14:00:00Z"), status: "scheduled" } },
        } });
        await tx.termActivity.update({ where: { id: lectureActivity.id }, data: { plannedRevisionId: moved.id } });
        const historicalRemoval = await previewTermCalendar(testDb, removeRequest);
        assert.equal(historicalRemoval.affectedMeetingCount, 0);
        await applyTermCalendar(testDb, { ...removeRequest, previewToken: historicalRemoval.previewToken, expectedCurrentCalendarSlotCount: historicalRemoval.expectedCurrentCalendarSlotCount });
        assert.equal(await tx.calendarSlot.findUnique({ where: { id: slots[0].id } }), null);
        const historicalDetail = await tx.termMeetingActivityRevision.findUniqueOrThrow({ where: { termActivityRevisionId: original.id } });
        assert.equal(historicalDetail.calendarSlotId, null);
        assert.deepEqual(historicalDetail.startsAt, original.meetingDetail!.startsAt);
        // Delivered cancellation overrides a still-scheduled plan on the next date.
        const canceled = await tx.termActivityRevision.create({ data: {
          termActivityId: lectureActivity.id, baseActivityVersionId: original.baseActivityVersionId,
          revision: 3, title: "Canceled lecture",
          meetingDetail: { create: { calendarSlotId: slots[1].id, startsAt: new Date("2027-03-03T14:00:00Z"), status: "canceled" } },
        } });
        await tx.termActivity.update({ where: { id: lectureActivity.id }, data: { deliveredRevisionId: canceled.id } });
        const cancelRequest = { ...request, meetingPatterns: [{ ...lecturePattern, startsOn: "2027-03-04", daysOfWeek: ["wednesday"] }] };
        const cancelRemoval = await previewTermCalendar(testDb, cancelRequest);
        assert.equal(cancelRemoval.affectedMeetingCount, 0);
        await applyTermCalendar(testDb, { ...cancelRequest, previewToken: cancelRemoval.previewToken, expectedCurrentCalendarSlotCount: cancelRemoval.expectedCurrentCalendarSlotCount });
        assert.equal(await tx.calendarSlot.findUnique({ where: { id: slots[1].id } }), null);
        for (const revision of [moved, canceled]) {
          const detail = await tx.termMeetingActivityRevision.findUniqueOrThrow({ where: { termActivityRevisionId: revision.id } });
          assert.equal(detail.calendarSlotId, null);
          assert.deepEqual(detail.startsAt, new Date("2027-03-03T14:00:00Z"));
        }
        throw calendarRegressionDone;
      }, { timeout: 30_000 });
    } catch (error) { if (error !== calendarRegressionDone) throw error; }
    console.log("Postgres calendar regression: Lab-only reapply preserves Lecture slots and both meeting links; referenced-date removal conflicts (HTTP 409) without writes; superseded and delivered-canceled references release slots and preserve startsAt passed");

    // Restore one original undated adoption revision as a focused dating fixture.
    const datingFixture = workExamples.find(row => row.activity.stableCode === "ACT-CHECK-01")!;
    const undatedRevision = await db.termActivityRevision.findFirstOrThrow({
      where: { termActivityId: datingFixture.id, revision: 1 }, include: { milestones: true },
    });
    assert.deepEqual(undatedRevision.milestones.map(row => row.occursAt), [null]);
    await db.termActivity.update({ where: { id: datingFixture.id }, data: { plannedRevisionId: undatedRevision.id } });
    const dating = await previewMilestoneDating(db, datingInput);
    assert.equal(dating.dates.length, 1);
    assert.equal(dating.creates.length, 0);
    const datingState = () => db.termActivity.findMany({
      where: { termId: currentTerm.id }, orderBy: { id: "asc" },
      include: { revisions: { orderBy: { revision: "asc" }, include: {
        milestones: { orderBy: { id: "asc" } }, topicActions: { orderBy: { id: "asc" } },
        meetingDetail: true, courseworkDetail: true, assessmentDetail: true,
      } } },
    });
    const beforeStale = await datingState();
    await assert.rejects(applyMilestoneDating(db, { ...datingInput, previewToken: "stale" }), { name: "ConcurrencyConflictError" });
    assert.deepEqual(await datingState(), beforeStale);
    const secondFixture = await db.termActivity.findFirstOrThrow({
      where: { termId: currentTerm.id, activity: { stableCode: "ACT-CHECK-02" } },
    });
    const secondUndated = await db.termActivityRevision.findFirstOrThrow({
      where: { termActivityId: secondFixture.id, revision: 1 },
    });
    await db.termActivity.update({ where: { id: secondFixture.id }, data: { plannedRevisionId: secondUndated.id } });
    const batchPreview = await previewMilestoneDating(db, datingInput);
    assert.deepEqual(new Set(batchPreview.dates.map(date => date.termActivityId)), new Set([datingFixture.id, secondFixture.id]));
    const beforePointerRace = await datingState();
    let changedPointers = 0;
    const racingDb = {
      $transaction: <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => db.$transaction(tx => fn(new Proxy(tx, {
        get(target, key, receiver) {
          if (key !== "$executeRaw") return Reflect.get(target, key, receiver);
          return async (query: Prisma.Sql) => {
            // Change one of the two pointers after the service rereads both.
            await tx.termActivity.update({ where: { id: secondFixture.id }, data: { plannedRevisionId: null } });
            changedPointers = await tx.$executeRaw(query);
            return changedPointers;
          };
        },
      })), { timeout: 30_000 }),
    };
    await assert.rejects(applyMilestoneDating(racingDb, { ...datingInput, previewToken: batchPreview.previewToken }),
      { name: "ConcurrencyConflictError" });
    assert.equal(changedPointers, 1);
    assert.deepEqual(await datingState(), beforePointerRace);
    await db.termActivity.update({ where: { id: secondFixture.id }, data: { plannedRevisionId: secondFixture.plannedRevisionId } });
    console.log("Postgres milestone dating: a partial pointer update rolls back both revision snapshots and pointers");

    const changedActivity = beforeStale.find(row => row.id === datingFixture.id)!;
    await db.termActivity.update({ where: { id: changedActivity.id }, data: { plannedRevisionId: null } });
    const afterConcurrentChange = await datingState();
    await assert.rejects(applyMilestoneDating(db, { ...datingInput, previewToken: dating.previewToken }), { name: "ConcurrencyConflictError" });
    assert.deepEqual(await datingState(), afterConcurrentChange);
    await db.termActivity.update({ where: { id: changedActivity.id }, data: { plannedRevisionId: changedActivity.plannedRevisionId } });
    const previousRevision = changedActivity.revisions.find(revision => revision.id === changedActivity.plannedRevisionId)!;
    const withoutMilestones = await db.termActivityRevision.create({ data: {
      termActivityId: changedActivity.id,
      baseActivityVersionId: previousRevision.baseActivityVersionId,
      revision: Math.max(...changedActivity.revisions.map(revision => revision.revision)) + 1,
      title: previousRevision.title,
      courseworkDetail: previousRevision.courseworkDetail ? { create: {} } : undefined,
      assessmentDetail: previousRevision.assessmentDetail ? { create: {} } : undefined,
    } });
    await db.termActivity.update({ where: { id: changedActivity.id }, data: { plannedRevisionId: withoutMilestones.id } });
    const removedPreview = await previewMilestoneDating(db, datingInput);
    assert.equal(removedPreview.creates.filter(item => item.termActivityId === changedActivity.id).length, 0);
    await db.termActivity.update({ where: { id: changedActivity.id }, data: { plannedRevisionId: changedActivity.plannedRevisionId } });
    await db.termActivityRevision.delete({ where: { id: withoutMilestones.id } });
    console.log("Postgres milestone dating: earlier template milestones prevent restoring instructor removals passed");
    console.log("Postgres milestone dating: stale token and concurrent Activity change conflict without persisted writes passed");
    const dated = await applyMilestoneDating(db, { ...datingInput, previewToken: dating.previewToken });
    assert.equal(dated.datedCount, dating.dates.length);
    assert.equal(dated.createdCount, dating.creates.length);
    const datedFixture = await db.termActivity.findUniqueOrThrow({
      where: { id: datingFixture.id }, include: { plannedRevision: { include: { milestones: true } } },
    });
    assert.deepEqual(datedFixture.plannedRevision!.milestones.map(row => row.occursAt),
      workMilestones("ACT-CHECK-01").map(row => row.occursAt));
    const repeatedDating = await previewMilestoneDating(db, datingInput);
    assert.equal(repeatedDating.dates.length, 0);
    const revisionCount = await db.termActivityRevision.count({ where: { termActivity: { termId: currentTerm.id } } });
    assert.deepEqual(await applyMilestoneDating(db, { ...datingInput, previewToken: repeatedDating.previewToken }), { kind: "applied", datedCount: 0, createdCount: 0 });
    assert.equal(await db.termActivityRevision.count({ where: { termActivity: { termId: currentTerm.id } } }), revisionCount);
    console.log("Postgres milestone dating: expected instant, matching preview/apply counts, repeat apply without writes passed");
    const nextTerm = termFor(next.code);
    assert.equal(nextTerm.learningModules.length, 0);
    assert.equal(nextTerm.activities.length, 0);
    assert.equal(new Set([currentTerm.academicCalendarId, nextTerm.academicCalendarId]).size,
      current.academicYear === next.academicYear ? 1 : 2);

    const calendarCount = await db.academicCalendar.count({ where: { institutionId: currentTerm.institutionId } });

    const countsBefore = await Promise.all([
      db.course.count(), db.term.count(), db.institution.count(), db.academicCalendar.count(),
      db.calendarSlot.count(), db.termActivity.count(), db.instructorInstitution.count(), db.termActivityMilestone.count(),
    ]);
    const second = await loadDemoCourse(db, owner.id, undefined, today);
    assert.deepEqual(second, { courseId: first.courseId, created: false });
    const countsAfter = await Promise.all([
      db.course.count(), db.term.count(), db.institution.count(), db.academicCalendar.count(),
      db.calendarSlot.count(), db.termActivity.count(), db.instructorInstitution.count(), db.termActivityMilestone.count(),
    ]);
    assert.deepEqual(countsAfter, countsBefore);
    assert.deepEqual(await db.courseEffortSize.findMany({ where: { courseId: course.id }, orderBy: { sequence: "asc" } }), effortBefore.sizes);
    assert.deepEqual(await readVersions(), effortBefore.versions);

    // A load at a later date adds the Terms that are then current and next,
    // and leaves the earlier Terms in place.
    const later = new Date(next.endDate.getTime() + 86_400_000);
    const [laterCurrent, laterNext] = demoSemesters(later);
    const third = await loadDemoCourse(db, owner.id, undefined, later);
    assert.deepEqual(third, { courseId: first.courseId, created: false });
    const laterTerms = await db.term.findMany({ where: { courseId: first.courseId }, include: { activities: true } });
    assert.deepEqual(
      laterTerms.map((term) => term.code).sort(),
      [...new Set([current.code, next.code, laterCurrent.code, laterNext.code])].sort(),
    );
    assert.ok(laterTerms.find((term) => term.code === laterCurrent.code)!.activities.length > 0);
    assert.deepEqual(
      laterTerms.find(term => term.id === currentTerm.id)!.activities.map(activity => [activity.id, activity.deliveredRevisionId]).sort(),
      currentTerm.activities.map(activity => [activity.id, activity.deliveredRevisionId]).sort(),
    );
    assert.equal(await db.course.count({ where: { instructorId: owner.id } }), 2);

    // B has Fall 2027 and will add Spring 2028 on the next load. A already
    // has both Terms and publishes an update to the same academic year.
    const otherFall = await db.term.findUniqueOrThrow({
      where: { courseId_code: { courseId: spring.courseId, code: laterCurrent.code } },
      include: { academicCalendar: true },
    });
    const ownerFall = laterTerms.find(term => term.code === laterCurrent.code)!;
    const ownerCalendar = await db.academicCalendar.findUniqueOrThrow({ where: { id: ownerFall.academicCalendarId! } });
    const published = await createAcademicCalendarVersion(db, {
      instructorId: owner.id,
      academicCalendarId: ownerCalendar.id,
      academicYear: ownerCalendar.academicYear,
      name: "Owner's revised demo calendar",
    });
    assert.notEqual(published.version.id, ownerCalendar.currentVersionId);
    assert.equal((await db.academicCalendar.findUniqueOrThrow({ where: { id: ownerCalendar.id } })).currentVersionId,
      published.version.id);
    assert.deepEqual(await db.academicCalendar.findUniqueOrThrow({ where: { id: otherFall.academicCalendarId! } }),
      otherFall.academicCalendar, "Publishing A's calendar changed B's calendar");
    assert.deepEqual(await readOtherInstructor(), otherBefore);
    assert.equal(await db.activityType.count({ where: { instructorId: other.id } }), otherTypesBefore);

    assert.deepEqual(await loadDemoCourse(db, other.id, undefined, later), { courseId: spring.courseId, created: false });
    const otherNewTerm = await db.term.findUniqueOrThrow({
      where: { courseId_code: { courseId: spring.courseId, code: laterNext.code } },
    });
    assert.equal(otherNewTerm.institutionId, otherFall.institutionId);
    assert.equal(otherNewTerm.academicCalendarId, otherFall.academicCalendarId);
    assert.equal(otherNewTerm.academicCalendarVersionId, otherFall.academicCalendarVersionId);
    assert.notEqual(otherNewTerm.academicCalendarVersionId, published.version.id);
    const otherAfterLoad = await readOtherInstructor();
    for (const originalCourse of otherBefore.courses) {
      const reloaded = otherAfterLoad.courses.find(row => row.id === originalCourse.id)!;
      assert.deepEqual({ ...reloaded, terms: reloaded.terms.filter(term => term.id !== otherNewTerm.id) }, originalCourse);
    }
    assert.equal(calendarCount, current.academicYear === next.academicYear ? 1 : 2);
    assert.notEqual(currentTerm.institutionId, springTerm.institutionId);
    for (const [term, instructor] of [[currentTerm, owner], [springTerm, other]] as const) {
      assert.equal((await db.institution.findUniqueOrThrow({ where: { id: term.institutionId } })).name,
        `Demo Institution v2 (${instructor.id})`);
    }
    console.log("Postgres demo calendar isolation: A's publication left B's calendar, existing Terms, and next load independent");

    const ambiguous = await db.instructor.create({ data: { email: `ambiguous-${runId}@example.test`, name: "Ambiguous" } });
    const coursesBefore = await db.course.count();
    await assert.rejects(
      loadDemoCourse(db, ambiguous.id, { apply: async () => ({ ambiguities: [{ path: "activities[0]" }] }) } as never, today),
      /ambiguities/,
    );
    assert.equal(await db.course.count(), coursesBefore);
    assert.equal((await db.instructor.findUniqueOrThrow({ where: { id: ambiguous.id } })).nextCourseSerial, 1);
    console.log("Postgres demo load: current and next Term, calendars, adopted activities, repeat load, later top-up, and instructor isolation passed");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
