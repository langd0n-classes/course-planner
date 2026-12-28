import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import db from "@/lib/prisma";
import {
  applyTermActivityRevision, createAcademicCalendar, createCourse, createInstitution, createTopic, previewTermActivityRevision,
} from "@/services/redesign";
import { applyTermBulkConfirm, previewTermBulkConfirm } from "@/services/redesign/term-bulk-confirm-service";
import { carriedFrom, isNotCovered } from "@/lib/topic-action-delivery";

type Level = "introduced" | "practiced" | "assessed";

describe.skipIf(process.env.TERM_DELIVERY_CORRECTIONS_DB_TEST !== "1")("Delivery corrections in Postgres", () => {
  let ownerId: string;
  let courseId: string;
  let termId: string;
  let typeVersionId: string;
  let topicA: string;
  let topicB: string;
  const meetings: Record<string, string> = {};

  async function meeting(key: string, date: string, options: { status?: string; deliver?: boolean; actions?: [string, Level][] } = {}) {
    const activity = await db.activity.create({ data: { courseId, stableCode: `m-${key}-${randomUUID()}` } });
    const version = await db.activityVersion.create({ data: {
      activityId: activity.id, revision: 1, title: key, activityTypeVersionId: typeVersionId,
      createdByInstructorId: ownerId, meetingDetail: { create: {} },
    } });
    const adopted = await db.termActivity.create({ data: {
      termId, courseId, activityId: activity.id, plannedActivityVersionId: version.id,
      activityTypeVersionId: typeVersionId, adoptedLabel: "Lecture",
    } });
    const slot = await db.calendarSlot.upsert({
      where: { termId_date: { termId, date: new Date(date) } }, update: {}, create: { termId, date: new Date(date), slotType: "class_day" },
    });
    const meetingDetail = { create: {
      calendarSlotId: slot.id, status: options.status ?? "scheduled",
      startsAt: new Date(`${date}T15:00:00Z`), endsAt: new Date(`${date}T16:00:00Z`),
    } };
    const planned = await db.termActivityRevision.create({ data: {
      termActivityId: adopted.id, revision: 1, baseActivityVersionId: version.id, title: key, meetingDetail,
      topicActions: { create: (options.actions ?? []).map(([topicVersionId, action]) => ({ topicVersionId, action })) },
    } });
    await db.termActivity.update({ where: { id: adopted.id }, data: { plannedRevisionId: planned.id } });
    if (options.deliver) {
      const delivered = await db.termActivityRevision.create({ data: {
        termActivityId: adopted.id, revision: 2, baseActivityVersionId: version.id, title: key, meetingDetail: {
          create: { calendarSlotId: slot.id, status: "delivered", startsAt: new Date(`${date}T15:00:00Z`), endsAt: new Date(`${date}T16:00:00Z`) },
        },
      } });
      await db.termActivity.update({ where: { id: adopted.id }, data: { deliveredRevisionId: delivered.id } });
    }
    meetings[key] = adopted.id;
    return adopted.id;
  }

  const activityRow = (id: string) => db.termActivity.findUniqueOrThrow({
    where: { id },
    include: {
      plannedRevision: { include: { topicActions: true, meetingDetail: true } },
      deliveredRevision: { include: { topicActions: true, meetingDetail: true } },
    },
  });

  function correction(planned: Awaited<ReturnType<typeof activityRow>>["plannedRevision"], notCovered: string) {
    const revision = planned!;
    return {
      title: revision.title, summary: revision.summary, changeReason: "Not covered.",
      detail: {
        behaviorFamily: "meeting" as const, calendarSlotId: revision.meetingDetail!.calendarSlotId,
        startsAt: revision.meetingDetail!.startsAt, endsAt: revision.meetingDetail!.endsAt,
        status: revision.meetingDetail!.status, modality: null, overrideReason: null, overrideEvidence: null,
      },
      topicActions: revision.topicActions.map((action) => ({
        topicVersionId: action.topicVersionId, action: action.action as Level, notes: null,
        provenance: action.topicVersionId === notCovered ? { delivery: { coverage: "not_covered" } } : null,
      })),
    };
  }

  beforeAll(async () => {
    assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
    const run = randomUUID();
    const owner = await db.instructor.create({ data: { email: `corrections-${run}@example.test`, name: "Corrections instructor" } });
    ownerId = owner.id;
    const institution = await createInstitution(db, { instructorId: owner.id, name: `Institution ${run}` });
    await db.institution.update({ where: { id: institution.id }, data: { timeZone: "America/New_York" } });
    const calendar = await createAcademicCalendar(db, { instructorId: owner.id, institutionId: institution.id, name: "Main", academicYear: "2019-20" });
    const course = await createCourse(db, { instructorId: owner.id, title: "Corrections", number: "100", institutionIds: [institution.id] });
    courseId = course.id;
    const term = await db.term.create({ data: {
      courseId, institutionId: institution.id, academicCalendarId: calendar.id, name: "Spring", code: "SP",
      startDate: new Date("2020-02-01"), endDate: new Date("2099-12-31"), status: "active",
    } });
    termId = term.id;
    const type = await db.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "meeting" } });
    typeVersionId = (await db.activityTypeVersion.create({ data: { activityTypeId: type.id, revision: 1, label: "Lecture", createdByInstructorId: owner.id } })).id;
    topicA = (await createTopic(db, { courseId, stableCode: "a", createdByInstructorId: owner.id, draft: { title: "Sampling" } })).currentVersionId!;
    topicB = (await createTopic(db, { courseId, stableCode: "b", createdByInstructorId: owner.id, draft: { title: "Inference" } })).currentVersionId!;
    await meeting("past", "2020-02-10", { actions: [[topicA, "introduced"], [topicB, "practiced"]] });
    await meeting("later", "2099-02-10", { actions: [[topicB, "assessed"]] });
    await meeting("earlier-future", "2098-02-10");
    await meeting("delivered-target", "2099-03-10", { deliver: true });
    await meeting("cancelled-target", "2099-04-10", { status: "canceled" });
  });

  afterAll(async () => { await db.$disconnect(); });

  it("rejects carries that cannot be placed", async () => {
    const source = await activityRow(meetings.past);
    const draft = correction(source.plannedRevision, topicA);
    const attempt = (carry: { topicVersionId: string; action: Level; targetTermActivityId: string }, body = draft) =>
      previewTermActivityRevision(db, { instructorId: ownerId, termActivityId: meetings.past, advancePointer: "delivered", draft: body, carryForward: [carry] });
    await expect(attempt({ topicVersionId: topicA, action: "introduced", targetTermActivityId: meetings.past })).rejects.toThrow(/later meeting/);
    await expect(attempt({ topicVersionId: topicA, action: "introduced", targetTermActivityId: meetings["delivered-target"] })).rejects.toThrow(/neither delivered nor cancelled/);
    await expect(attempt({ topicVersionId: topicA, action: "introduced", targetTermActivityId: meetings["cancelled-target"] })).rejects.toThrow(/neither delivered nor cancelled/);
    await expect(attempt({ topicVersionId: topicB, action: "practiced", targetTermActivityId: meetings.later })).rejects.toThrow(/not covered before/);
    await expect(attempt({ topicVersionId: topicB, action: "assessed", targetTermActivityId: meetings.later }, correction(source.plannedRevision, topicB)))
      .rejects.toThrow(/not covered before/);
    // A valid preview writes nothing.
    const same = correction(source.plannedRevision, topicB);
    await expect(attempt({ topicVersionId: topicB, action: "practiced", targetTermActivityId: meetings.later }, same))
      .resolves.toBeTruthy();
    expect((await activityRow(meetings.later)).plannedRevision!.topicActions).toHaveLength(1);
  });

  it("records not covered on the delivered revision and carries the action to a later meeting in one apply", async () => {
    const source = await activityRow(meetings.past);
    const targetBefore = await activityRow(meetings.later);
    const draft = correction(source.plannedRevision, topicA);
    const carryForward = [{ topicVersionId: topicA, action: "introduced" as const, targetTermActivityId: meetings.later }];
    const preview = await previewTermActivityRevision(db, { instructorId: ownerId, termActivityId: meetings.past, advancePointer: "delivered", draft, carryForward });
    expect(preview.requiresPastConfirmation).toBe(true);
    expect(preview.affects).toBeDefined();
    const unconfirmed = () => applyTermActivityRevision(db, {
      instructorId: ownerId, termActivityId: meetings.past, advancePointer: "delivered", draft, carryForward,
      previewToken: preview.previewToken, expectedCurrentRevisionId: preview.expectedCurrentRevisionId,
    });
    await expect(unconfirmed()).rejects.toThrow(/Confirm the change to a past/);
    expect((await activityRow(meetings.later)).plannedRevisionId).toBe(targetBefore.plannedRevisionId);

    const applied = await applyTermActivityRevision(db, {
      instructorId: ownerId, termActivityId: meetings.past, advancePointer: "delivered", draft, carryForward, confirmedPast: true,
      previewToken: preview.previewToken, expectedCurrentRevisionId: preview.expectedCurrentRevisionId,
    });
    const source2 = await activityRow(meetings.past);
    expect(source2.plannedRevisionId).toBe(source.plannedRevisionId);
    expect(source2.plannedRevision!.topicActions.map((action) => action.provenance)).toEqual([null, null]);
    const delivered = source2.deliveredRevision!;
    expect(delivered.id).toBe(applied.revision.id);
    const missed = delivered.topicActions.find((action) => action.topicVersionId === topicA)!;
    expect(isNotCovered(missed)).toBe(true);
    expect(missed.provenance).toMatchObject({ delivery: { carriedTo: meetings.later } });
    expect(isNotCovered(delivered.topicActions.find((action) => action.topicVersionId === topicB)!)).toBe(false);

    const target = await activityRow(meetings.later);
    expect(target.plannedRevisionId).not.toBe(targetBefore.plannedRevisionId);
    expect(target.deliveredRevisionId).toBeNull();
    expect(target.plannedRevision!.topicActions.map((action) => [action.topicVersionId, action.action]).sort())
      .toEqual([[topicA, "introduced"], [topicB, "assessed"]].sort());
    const carried = target.plannedRevision!.topicActions.find((action) => action.topicVersionId === topicA)!;
    expect(carriedFrom(carried)).toEqual({ termActivityId: meetings.past, revisionId: delivered.id });
    // The target's earlier planned revision is kept as it was.
    const old = await db.termActivityRevision.findUniqueOrThrow({ where: { id: targetBefore.plannedRevisionId! }, include: { topicActions: true } });
    expect(old.topicActions).toHaveLength(1);
  });

  it("does not require past confirmation to confirm a past meeting exactly as recorded", async () => {
    const id = await meeting("confirm-same", "2020-02-12", { actions: [[topicA, "practiced"]] });
    const row = await activityRow(id);
    const draft = correction(row.plannedRevision, "none");
    const preview = await previewTermActivityRevision(db, { instructorId: ownerId, termActivityId: id, advancePointer: "delivered", draft });
    expect(preview.requiresPastConfirmation).toBe(false);
  });

  it("confirms past meetings as planned, skips the rest, and refuses a stale preview", async () => {
    const range = { instructorId: ownerId, termId, from: "2020-03-01", to: "2099-12-31" };
    const first = await meeting("bulk-1", "2020-03-02", { actions: [[topicA, "introduced"]] });
    await meeting("bulk-2", "2020-03-03", { actions: [[topicB, "practiced"]] });
    await meeting("bulk-cancelled", "2020-03-04", { status: "canceled" });
    await meeting("bulk-delivered", "2020-03-05", { deliver: true });
    const preview = await previewTermBulkConfirm(db, { ...range, to: "2020-03-31" });
    expect(preview.meetings.map((entry) => entry.title)).toEqual(["bulk-1", "bulk-2"]);
    expect(preview.skipped.map((entry) => [entry.title, entry.reason])).toEqual([
      ["bulk-cancelled", "cancelled"], ["bulk-delivered", "already_delivered"],
    ]);
    expect(preview.affects).toEqual({ lostTopicActions: [], orderFindings: [], modules: [] });
    const future = await previewTermBulkConfirm(db, { ...range, from: "2099-01-01" });
    expect(future.meetings).toEqual([]);
    expect(future.skipped.some((entry) => entry.reason === "not_yet_held")).toBe(true);

    const before = await activityRow(first);
    await expect(applyTermBulkConfirm(db, { ...range, to: "2020-03-31", previewToken: "stale" })).rejects.toThrow(/stale/);
    expect((await activityRow(first)).deliveredRevisionId).toBeNull();

    const applied = await applyTermBulkConfirm(db, { ...range, to: "2020-03-31", previewToken: preview.previewToken });
    expect(applied.confirmed.map((entry) => entry.title)).toEqual(["bulk-1", "bulk-2"]);
    const after = await activityRow(first);
    expect(after.plannedRevisionId).toBe(before.plannedRevisionId);
    expect(after.deliveredRevision).toMatchObject({ title: "bulk-1", changeReason: "Confirmed as planned." });
    expect(after.deliveredRevision!.topicActions.map((action) => [action.topicVersionId, action.action])).toEqual([[topicA, "introduced"]]);
    expect(after.lifecycleState).toBe("scheduled");
    expect((await previewTermBulkConfirm(db, { ...range, to: "2020-03-31" })).meetings).toEqual([]);
    await expect(applyTermBulkConfirm(db, { ...range, to: "2020-03-31", previewToken: preview.previewToken })).rejects.toThrow(/stale/);
  });
});
