// Real-database check of meeting series numbering (#101): activation, numbers
// that survive moves and delivery revisions, concurrent assignment, and the
// backfill for Terms that were already active. Run it against a disposable
// local database: DATABASE_URL must name a `cp_*` database on localhost.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import { loadDemoCourse } from "../src/services/redesign/demo-course-service";
import { adoptLearningModuleForTerm } from "../src/services/redesign/offering-service";
import { transitionTermLifecycle } from "../src/services/redesign/lifecycle-service";
import { assignTermMeetingNumbers } from "../src/services/redesign/meeting-series-service";
import { applyTermActivityAdoption, applyTermActivityRevision, previewTermActivityAdoption, previewTermActivityRevision } from "../src/services/redesign/term-activity-service";

async function main() {
  assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
  const db = new PrismaClient();
  try {
    const owner = await db.instructor.create({ data: { email: `owner-${randomUUID()}@example.test`, name: "Owner" } });
    const today = new Date("2026-11-16T12:00:00Z");
    const loaded = await loadDemoCourse(db, owner.id, undefined, today);
    const courseId = loaded.courseId;
    const current = await db.term.findFirstOrThrow({ where: { courseId, status: "active" } });
    const meetingsOf = (termId: string) => db.termActivity.findMany({
      where: { termId, activityTypeVersion: { activityType: { behaviorFamily: "meeting" } } },
      orderBy: { id: "asc" },
    });

    // 1. Adoption numbers each meeting type independently in the populated Term.
    const demo = await meetingsOf(current.id);
    assert.ok(demo.length > 1, "the demo Term needs several meetings");
    const demoByType = Map.groupBy(demo, row => row.adoptedLabel);
    assert.deepEqual([...demoByType.keys()].sort(), ["Discussion/Lab", "Lecture"]);
    assert.equal(new Set(demo.map(row => row.meetingSeriesId)).size, 2);
    for (const meetings of demoByType.values()) {
      assert.equal(new Set(meetings.map(row => row.meetingSeriesId)).size, 1);
      assert.deepEqual(meetings.map(row => row.seriesNumber).sort((a, b) => a! - b!), meetings.map((_, index) => index + 1));
      const series = await db.termMeetingSeries.findUniqueOrThrow({ where: { id: meetings[0]!.meetingSeriesId! } });
      assert.equal(series.nextNumber, meetings.length + 1);
    }
    const nonMeetings = await db.termActivity.findMany({
      where: { termId: current.id, activityTypeVersion: { activityType: { behaviorFamily: { not: "meeting" } } } },
    });
    assert.ok(nonMeetings.length > 0 && nonMeetings.every((row) => row.meetingSeriesId === null && row.seriesNumber === null));
    console.log(`demo Term: ${demo.length} meetings numbered across ${demoByType.size} series, ${nonMeetings.length} non-meetings unnumbered`);

    // 2. A planned Term with meetings in reverse date order, including one cancelled and one archived.
    const lectureTypeVersionId = demoByType.get("Lecture")![0].activityTypeVersionId;
    const createMeeting = async (termId: string, startsAt: Date, options: { status?: string; archived?: boolean; ordinal?: number } = {}) => {
      const activity = await db.activity.create({ data: { courseId, stableCode: `extra-${randomUUID()}` } });
      const version = await db.activityVersion.create({ data: {
        activityId: activity.id, revision: 1, title: "Extra", activityTypeVersionId: lectureTypeVersionId,
        createdByInstructorId: owner.id, meetingDetail: { create: {} },
      } });
      const row = await db.termActivity.create({ data: {
        termId, courseId, activityId: activity.id, plannedActivityVersionId: version.id, activityTypeVersionId: lectureTypeVersionId,
        adoptedLabel: "Lecture", ordinal: options.ordinal ?? null, archivedAt: options.archived ? new Date() : null,
      } });
      const revision = await db.termActivityRevision.create({ data: {
        termActivityId: row.id, revision: 1, baseActivityVersionId: version.id, title: "Extra",
        meetingDetail: { create: { startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), status: options.status ?? "scheduled" } },
      } });
      await db.termActivity.update({ where: { id: row.id }, data: { plannedRevisionId: revision.id } });
      return row.id;
    };
    const makePlannedTerm = async (code: string) => {
      const term = await db.term.create({ data: {
        courseId, institutionId: current.institutionId, academicCalendarId: current.academicCalendarId,
        academicCalendarVersionId: current.academicCalendarVersionId, code, name: code, status: "planned",
        startDate: new Date("2027-01-11"), endDate: new Date("2027-05-14"),
      } });
      const created: string[] = [];
      for (let index = 0; index < 8; index += 1) {
        created.push(await createMeeting(term.id, new Date(Date.UTC(2027, 0, 30 - index * 2, 15)), {
          status: index === 7 ? "canceled" : "scheduled", archived: index === 3, ordinal: index + 1,
        }));
      }
      return { term, created };
    };
    const planned = await makePlannedTerm(`planned-${randomUUID().slice(0, 8)}`);
    assert.ok((await meetingsOf(planned.term.id)).every((row) => row.seriesNumber === null));

    // 3. Activation numbers the meetings in date order. A cancelled meeting is numbered; an archived one is not.
    await transitionTermLifecycle(db, { instructorId: owner.id, termId: planned.term.id, transition: "activate", expectedStatus: "planned" });
    const withDates = async (termId: string) => (await db.termActivity.findMany({
      where: { termId, activityTypeVersion: { activityType: { behaviorFamily: "meeting" } } },
      include: { plannedRevision: { include: { meetingDetail: true } } },
    })).sort((a, b) => a.plannedRevision!.meetingDetail!.startsAt!.getTime() - b.plannedRevision!.meetingDetail!.startsAt!.getTime());
    const activated = await withDates(planned.term.id);
    const live = activated.filter((row) => !row.archivedAt);
    assert.deepEqual(live.map((row) => row.seriesNumber), live.map((_, index) => index + 1));
    assert.ok(activated.find((row) => row.archivedAt)!.seriesNumber === null);
    const cancelled = activated.find((row) => row.plannedRevision!.meetingDetail!.status === "canceled")!;
    assert.ok(cancelled.seriesNumber !== null);
    const numbersBefore = new Map(activated.map((row) => [row.id, row.seriesNumber]));
    console.log(`activation: ${live.length} live meetings numbered in date order; cancelled #${cancelled.seriesNumber} kept; archived unnumbered`);

    // 4. Retrying activation and assignment changes nothing.
    await db.$transaction((tx) => assignTermMeetingNumbers(tx as never, planned.term.id));
    assert.deepEqual((await withDates(planned.term.id)).map((row) => [row.id, row.seriesNumber]), activated.map((row) => [row.id, row.seriesNumber]));

    // 5. A delivery revision, a move, and a cancellation keep the number. A module change does too.
    const target = live[2]!;
    const moveAndDeliver = async (activityId: string, startsAt: Date, status: string, pointer: "planned" | "delivered") => {
      const current = await db.termActivity.findUniqueOrThrow({ where: { id: activityId } });
      const draft = { title: "Moved", detail: { behaviorFamily: "meeting" as const, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), status } };
      const base = { instructorId: owner.id, termActivityId: activityId, draft, advancePointer: pointer };
      const preview = await previewTermActivityRevision(db, base);
      await applyTermActivityRevision(db, { ...base, advancePointer: pointer, expectedCurrentRevisionId: pointer === "planned" ? current.plannedRevisionId : current.deliveredRevisionId, previewToken: preview.previewToken });
    };
    await moveAndDeliver(target.id, new Date("2027-06-30T15:00:00Z"), "scheduled", "planned");
    await moveAndDeliver(target.id, new Date("2027-06-30T15:00:00Z"), "canceled", "delivered");
    await db.termActivity.update({ where: { id: target.id }, data: { termLearningModuleId: null, ordinal: 99 } });
    const after = await db.termActivity.findUniqueOrThrow({ where: { id: target.id } });
    assert.equal(after.seriesNumber, numbersBefore.get(target.id));
    assert.equal(after.meetingSeriesId, target.meetingSeriesId);
    console.log(`move, cancellation, delivery revision, module change: Lec ${after.seriesNumber} kept`);

    // 6. Meetings adopted later take the next numbers. Concurrent assignment gives each one a distinct number.
    const addMeetings = async (termId: string, count: number, firstDay: number) => {
      const ids: string[] = [];
      for (let index = 0; index < count; index += 1) ids.push(await createMeeting(termId, new Date(Date.UTC(2027, 7, firstDay + index, 15))));
      return ids;
    };
    const maxBefore = Math.max(...live.map((row) => numbersBefore.get(row.id)!));
    const extras = await addMeetings(planned.term.id, 6, 1);
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => db.$transaction((tx) => assignTermMeetingNumbers(tx as never, planned.term.id))));
    assert.ok(results.every((result) => result.status === "fulfilled"), JSON.stringify(results.filter((r) => r.status === "rejected")));
    const extraRows = await db.termActivity.findMany({ where: { id: { in: extras } }, orderBy: { seriesNumber: "asc" } });
    assert.deepEqual(extraRows.map((row) => row.seriesNumber), extras.map((_, index) => maxBefore + 1 + index));
    const allNumbers = (await meetingsOf(planned.term.id)).map((row) => row.seriesNumber).filter((n): n is number => n !== null).sort((a, b) => a - b);
    assert.equal(new Set(allNumbers).size, allNumbers.length);
    assert.deepEqual(allNumbers, allNumbers.map((_, index) => index + 1));
    const series = await db.termMeetingSeries.findUniqueOrThrow({ where: { id: live[0]!.meetingSeriesId! } });
    assert.equal(series.nextNumber, allNumbers.length + 1);
    for (const row of live) assert.equal((await db.termActivity.findUniqueOrThrow({ where: { id: row.id } })).seriesNumber, numbersBefore.get(row.id));
    console.log(`concurrent assignment: 4 callers, ${extras.length} new meetings numbered ${maxBefore + 1}..${maxBefore + extras.length}, no duplicates or gaps`);

    // 7. Two concurrent activations: one wins, the other is refused, numbers stay contiguous.
    const second = await makePlannedTerm(`planned-${randomUUID().slice(0, 8)}`);
    const activations = await Promise.allSettled([1, 2].map(() => transitionTermLifecycle(db, { instructorId: owner.id, termId: second.term.id, transition: "activate", expectedStatus: "planned" })));
    assert.equal(activations.filter((result) => result.status === "fulfilled").length, 1);
    const secondNumbers = (await meetingsOf(second.term.id)).map((row) => row.seriesNumber).filter((n): n is number => n !== null).sort((a, b) => a - b);
    assert.deepEqual(secondNumbers, secondNumbers.map((_, index) => index + 1));
    assert.equal(secondNumbers.length, second.created.length - 1);
    console.log("concurrent activation: one winner, contiguous numbers");

    // 8. Backfill for older Terms: clear the series data on every Term (the active demo Term, two activated Terms, and a closed Term), then run the migration's backfill statements.
    const closedTerm = await makePlannedTerm(`closed-${randomUUID().slice(0, 8)}`);
    await transitionTermLifecycle(db, { instructorId: owner.id, termId: closedTerm.term.id, transition: "activate", expectedStatus: "planned" });
    await transitionTermLifecycle(db, { instructorId: owner.id, termId: closedTerm.term.id, transition: "close", expectedStatus: "active" });
    const snapshot = async (termId: string) => (await meetingsOf(termId)).map((row) => [row.id, row.seriesNumber] as const);
    const expected = new Map([current.id, planned.term.id, second.term.id, closedTerm.term.id].map((id) => [id, null as unknown]));
    for (const termId of expected.keys()) expected.set(termId, await snapshot(termId));
    // The backfill runs once over the whole database, so clear every Term, including any left by earlier runs.
    await db.termActivity.updateMany({ data: { meetingSeriesId: null, seriesNumber: null } });
    await db.termMeetingSeries.deleteMany({});
    const migration = readFileSync("prisma/migrations/20261213190000_term_meeting_series/migration.sql", "utf8");
    const backfill = migration.slice(migration.indexOf("-- One series for each meeting type"))
      .split("\n").filter((line) => !line.trim().startsWith("--")).join("\n")
      .split(";").map((statement) => statement.trim()).filter(Boolean);
    assert.equal(backfill.length, 4);
    for (const statement of backfill) await db.$executeRawUnsafe(statement);
    // The first activated Term was edited after activation (moved, cancelled), so its backfill follows the
    // current dates; the others are unchanged since activation and must come out identical.
    for (const [termId, before] of expected) {
      if (termId === planned.term.id) continue;
      assert.deepEqual(await snapshot(termId), before, `backfill must match the numbers activation assigns (Term ${termId})`);
    }
    const editedAfter = await snapshot(planned.term.id);
    assert.equal(editedAfter.filter(([, n]) => n !== null).length, (expected.get(planned.term.id) as Array<readonly [string, number | null]>).filter(([, n]) => n !== null).length);
    assert.equal(new Set(editedAfter.map(([, n]) => n)).size, editedAfter.length);
    const cancelledAfter = await db.termActivity.findUniqueOrThrow({ where: { id: cancelled.id } });
    assert.equal(cancelledAfter.seriesNumber, numbersBefore.get(cancelled.id));
    console.log("backfill: active and closed Terms numbered exactly as activation numbers them (cancelled included)");

    // 9. The database refuses a duplicate number and a number without a series.
    const rows = await meetingsOf(planned.term.id);
    const [a, b] = rows.filter((row) => row.seriesNumber !== null);
    await assert.rejects(() => db.termActivity.update({ where: { id: a!.id }, data: { seriesNumber: b!.seriesNumber } }));
    await assert.rejects(() => db.termActivity.update({ where: { id: a!.id }, data: { meetingSeriesId: null } }));
    console.log("constraints: duplicate number and orphan number rejected");
    // 10. Activation and adoption of the same planned Term, started together. Both take the Term row
    // lock and read the status after it, so an active Term never keeps an adopted meeting with no number.
    const modules = await db.learningModule.findMany({ where: { courseId, currentVersionId: { not: null } }, orderBy: { stableCode: "asc" } });
    assert.ok(modules.length > 0, "the demo Course needs a Learning Module with a current version");
    const outcomes: string[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const term = await db.term.create({ data: {
        courseId, institutionId: current.institutionId, academicCalendarId: current.academicCalendarId,
        academicCalendarVersionId: current.academicCalendarVersionId, code: `race-${attempt}-${randomUUID().slice(0, 8)}`,
        name: "Race", status: "planned", startDate: new Date("2027-01-11"), endDate: new Date("2027-05-14"),
      } });
      const selections = [];
      let sequence = 0;
      for (const learningModule of modules) {
        sequence += 1;
        // UUIDs accepted by the route may use upper-case hex.
        const offering = await adoptLearningModuleForTerm(db, {
          instructorId: owner.id, termId: term.id, learningModuleId: learningModule.id.toUpperCase(),
          learningModuleVersionId: learningModule.currentVersionId!.toUpperCase(), sequence,
        });
        assert.equal(offering.learningModuleId, learningModule.id);
        assert.equal(offering.learningModuleVersionId, learningModule.currentVersionId);
        selections.push({
          termLearningModuleId: offering.id.toUpperCase(),
          learningModuleVersionId: learningModule.currentVersionId!.toUpperCase(),
        });
      }
      const input = { instructorId: owner.id, termId: term.id, learningModuleVersionSelections: selections, crossCuttingSelections: [] };
      const preview = await previewTermActivityAdoption(db, input);
      const adopt = () => applyTermActivityAdoption(db, { ...input, previewToken: preview.previewToken, expectedCurrentActivityCount: preview.expectedCurrentActivityCount });
      const activate = () => transitionTermLifecycle(db, { instructorId: owner.id, termId: term.id, transition: "activate", expectedStatus: "planned" });
      // Adoption starts first and activation follows after a different delay each time, so one of the
      // attempts lands activation inside adoption's transaction.
      const delay = attempt * 12;
      const [adopted, activatedResult] = await Promise.allSettled([
        adopt(),
        new Promise((resolve) => setTimeout(resolve, delay)).then(activate),
      ]);
      assert.equal(activatedResult.status, "fulfilled", JSON.stringify(activatedResult));
      assert.equal(adopted.status, "fulfilled", JSON.stringify(adopted));
      const after = await db.term.findUniqueOrThrow({ where: { id: term.id } });
      assert.equal(after.status, "active");
      const rows = await meetingsOf(term.id);
      assert.ok(rows.length > 0, "adoption should have created meetings");
      assert.ok(rows.every((row) => row.archivedAt !== null || row.seriesNumber !== null), `race ${attempt}: an active Term has a meeting with no number`);
      outcomes.push(`${rows.length} meetings`);
    }
    console.log(`concurrent adoption and activation: 12 races, every active Term fully numbered (${outcomes.join(", ")})`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
