import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import type { TermCalendarExceptionChange, TermCalendarExceptionPreviewResponse } from "@/lib/redesign-contract";
import db from "@/lib/prisma";
import { findAuthenticatedInstructor } from "@/lib/redesign-auth";
import { POST as apply } from "@/app/api/terms/[id]/calendar-exceptions/apply/route";
import { POST as preview } from "@/app/api/terms/[id]/calendar-exceptions/preview/route";
import { createAcademicCalendar, createCourse, createInstitution, applyTermActivityRevision, previewTermActivityRevision } from "@/services/redesign";

vi.mock("@/lib/redesign-auth", () => ({ findAuthenticatedInstructor: vi.fn() }));

describe.skipIf(process.env.TERM_CALENDAR_EXCEPTION_DB_TEST !== "1")("Term calendar exception apply in Postgres", () => {
  const deliveredDate = "2020-02-10";
  const startsAt = "2020-02-10T15:05:00.000Z";
  const endsAt = "2020-02-10T16:00:00.000Z";
  const deliveredLabel = "Lecture as taught";
  let termId: string;
  let deliveredActivityId: string;
  let practiceId: string;
  let setup: { ownerId: string; courseId: string; typeVersionId: string };

  beforeAll(async () => {
    assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
    const run = randomUUID();
    const owner = await db.instructor.create({ data: { email: `exception-${run}@example.test`, name: "Calendar instructor" } });
    vi.mocked(findAuthenticatedInstructor).mockResolvedValue({ id: owner.id, email: owner.email, name: "Calendar instructor" });
    const institution = await createInstitution(db, { instructorId: owner.id, name: `Institution ${run}` });
    await db.institution.update({ where: { id: institution.id }, data: { timeZone: "America/New_York" } });
    const calendar = await createAcademicCalendar(db, { instructorId: owner.id, institutionId: institution.id, name: "Main", academicYear: "2019-20" });
    const course = await createCourse(db, { instructorId: owner.id, title: "Calendar exceptions", number: "100", institutionIds: [institution.id] });
    const term = await db.term.create({ data: {
      courseId: course.id, institutionId: institution.id, academicCalendarId: calendar.id,
      name: "Spring 2020", code: "SP20", startDate: new Date("2020-02-01"), endDate: new Date("2020-02-29"),
    } });
    termId = term.id;
    const slot = await db.calendarSlot.create({ data: { termId, date: new Date(deliveredDate), slotType: "class_day" } });
    const type = await db.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "meeting" } });
    const typeVersion = await db.activityTypeVersion.create({
      data: { activityTypeId: type.id, revision: 1, label: "Lecture", createdByInstructorId: owner.id },
    });
    const activity = await db.activity.create({ data: { courseId: course.id, stableCode: "lecture" } });
    const version = await db.activityVersion.create({ data: {
      activityId: activity.id, revision: 1, title: "Lecture", activityTypeVersionId: typeVersion.id,
      createdByInstructorId: owner.id, meetingDetail: { create: {} },
    } });
    const adopted = await db.termActivity.create({ data: {
      termId, courseId: course.id, activityId: activity.id, plannedActivityVersionId: version.id,
      activityTypeVersionId: typeVersion.id, adoptedLabel: version.title,
    } });
    deliveredActivityId = adopted.id;
    setup = { ownerId: owner.id, courseId: course.id, typeVersionId: typeVersion.id };
    const delivered = await db.termActivityRevision.create({ data: {
      termActivityId: adopted.id, revision: 1, baseActivityVersionId: version.id, title: deliveredLabel,
      meetingDetail: { create: { calendarSlotId: slot.id, status: "delivered", startsAt, endsAt } },
    } });
    await db.termActivity.update({ where: { id: adopted.id }, data: { deliveredRevisionId: delivered.id } });
  });

  afterAll(async () => { await db.$disconnect(); });

  function post(handler: typeof preview | typeof apply, action: string, body: unknown) {
    return handler(new NextRequest(`http://localhost/api/terms/${termId}/calendar-exceptions/${action}`, {
      method: "POST", body: JSON.stringify(body),
    }), { params: Promise.resolve({ id: termId }) });
  }

  async function previewChange(change: TermCalendarExceptionChange) {
    const response = await post(preview, "preview", { change });
    expect(response.status).toBe(200);
    return await response.json() as TermCalendarExceptionPreviewResponse;
  }

  function applyChange(change: TermCalendarExceptionChange, result: TermCalendarExceptionPreviewResponse, confirmPast = true) {
    return post(apply, "apply", { change, expectedState: result.expectedState, previewToken: result.previewToken, confirmPast });
  }

  async function schedule() {
    const where = { termId };
    const orderBy = { id: "asc" as const };
    return {
      exceptions: await db.termCalendarException.findMany({ where, orderBy }),
      slots: await db.calendarSlot.findMany({ where, orderBy }),
    };
  }

  const cancel = (targetDate: string): TermCalendarExceptionChange => ({ operation: "create", fields: { action: "cancel", targetDate } });

  it("previews without writing, applies once, and refuses stale and replayed previews without writes", async () => {
    const winningChange = cancel("2020-02-12");
    const staleChange = cancel("2020-02-13");
    const before = await schedule();
    const winningPreview = await previewChange(winningChange);
    const stalePreview = await previewChange(staleChange);
    expect(winningPreview.classDays).toEqual([expect.objectContaining({ date: "2020-02-12", before: null, after: "break_day" })]);
    expect(await schedule()).toEqual(before);

    const applied = await applyChange(winningChange, winningPreview);
    expect(applied.status).toBe(200);
    const after = await schedule();
    expect(after.exceptions).toHaveLength(before.exceptions.length + 1);
    expect(after.exceptions).toContainEqual(expect.objectContaining({ action: "cancel", targetDate: new Date("2020-02-12") }));
    expect(after.slots).toContainEqual(expect.objectContaining({ slotType: "break_day", date: new Date("2020-02-12") }));

    expect((await applyChange(staleChange, stalePreview)).status).toBe(409);
    expect(await schedule()).toEqual(after);
    expect((await applyChange(winningChange, winningPreview)).status).toBe(409);
    expect(await schedule()).toEqual(after);
  });

  it("requires confirmation for a past cancel and preserves the delivered meeting after apply", async () => {
    const delivery = () => db.termActivity.findUniqueOrThrow({
      where: { id: deliveredActivityId },
      include: { deliveredRevision: { include: { meetingDetail: true } } },
    });
    const recorded = await delivery();
    const change = cancel(deliveredDate);
    const expectedDelivery = [{ label: deliveredLabel, date: deliveredDate, startsAt, endsAt }];
    const result = await previewChange(change);
    expect(result.pastDates).toContain(deliveredDate);
    expect(result.deliveredMeetings).toEqual(expectedDelivery);
    expect(result.meetings).toEqual([]);

    const before = await schedule();
    expect((await applyChange(change, result, false)).status).toBe(400);
    expect(await schedule()).toEqual(before);
    expect((await applyChange(change, result)).status).toBe(200);
    expect(await delivery()).toEqual(recorded);
    const stored = await schedule();
    expect(stored.slots).toContainEqual(expect.objectContaining({
      id: recorded.deliveredRevision?.meetingDetail?.calendarSlotId, date: new Date(deliveredDate), slotType: "break_day",
    }));

    const saved = stored.exceptions.find((rule) => rule.targetDate?.toISOString().startsWith(deliveredDate));
    expect(saved).toBeDefined();
    const removal = await previewChange({ operation: "delete", exceptionId: saved!.id });
    expect(removal.deliveredMeetings).toEqual(expectedDelivery);
    expect(removal.meetings).toEqual([]);
  });

  it("shows the teaching effect of a cancellation and still applies it", async () => {
    const { ownerId, courseId, typeVersionId } = setup;
    const topic = await db.topic.create({ data: { courseId, stableCode: "affects-topic" } });
    const topicVersion = await db.topicVersion.create({
      data: { topicId: topic.id, revision: 1, title: "Sampling", createdByInstructorId: ownerId },
    });
    await db.topic.update({ where: { id: topic.id }, data: { currentVersionId: topicVersion.id } });
    const learningModule = await db.learningModule.create({ data: { courseId, stableCode: "affects-module" } });
    const moduleVersion = await db.learningModuleVersion.create({
      data: { learningModuleId: learningModule.id, revision: 1, title: "Foundations", createdByInstructorId: ownerId },
    });
    await db.learningModule.update({ where: { id: learningModule.id }, data: { currentVersionId: moduleVersion.id } });
    const termModule = await db.termLearningModule.create({ data: {
      termId, learningModuleId: learningModule.id, learningModuleVersionId: moduleVersion.id, courseId, sequence: 1,
    } });
    const meeting = async (stableCode: string, day: string, action: "introduced" | "practiced") => {
      const activity = await db.activity.create({ data: { courseId, stableCode } });
      const base = await db.activityVersion.create({ data: {
        activityId: activity.id, revision: 1, title: stableCode, activityTypeVersionId: typeVersionId,
        createdByInstructorId: ownerId, meetingDetail: { create: {} },
      } });
      const adopted = await db.termActivity.create({ data: {
        termId, courseId, activityId: activity.id, plannedActivityVersionId: base.id, activityTypeVersionId: typeVersionId,
        adoptedLabel: stableCode, termLearningModuleId: termModule.id, ordinal: action === "introduced" ? 1 : 2,
      } });
      const planned = await db.termActivityRevision.create({ data: {
        termActivityId: adopted.id, revision: 1, baseActivityVersionId: base.id, title: stableCode,
        meetingDetail: { create: { startsAt: `${day}T15:00:00.000Z`, endsAt: `${day}T16:00:00.000Z` } },
        topicActions: { create: { topicVersionId: topicVersion.id, action } },
      } });
      await db.termActivity.update({ where: { id: adopted.id }, data: { plannedRevisionId: planned.id } });
      return adopted.id;
    };
    await meeting("affects-intro", "2020-02-18", "introduced");
    practiceId = await meeting("affects-practice", "2020-02-20", "practiced");

    const change = cancel("2020-02-18");
    const before = await schedule();
    const result = await previewChange(change);
    expect(result.affects.lostTopicActions).toEqual([{ topicId: topic.id, title: "Sampling", actions: ["introduced"] }]);
    expect(result.affects.orderFindings).toMatchObject([{
      kind: "never_introduced", topicId: topic.id, topicTitle: "Sampling", activityTitles: ["affects-practice", null],
    }]);
    expect(result.affects.resolvedOrderFindings).toEqual([]);
    expect(result.affects.modules).toEqual([{ termLearningModuleId: termModule.id, title: "Foundations", meetingsBefore: 2, meetingsAfter: 1 }]);
    expect(await schedule()).toEqual(before);
    // The section informs; it does not block Apply.
    expect((await applyChange(change, result)).status).toBe(200);
  });

  it("lists the findings that removing a cancellation resolves (preview only, nothing written)", async () => {
    const created = await db.termCalendarException.findFirstOrThrow({ where: { termId, targetDate: new Date("2020-02-18T00:00:00.000Z") } });
    const change: TermCalendarExceptionChange = { operation: "delete", exceptionId: created.id };
    const result = await previewChange(change);
    expect(result.affects.orderFindings).toEqual([]);
    expect(result.affects.resolvedOrderFindings).toMatchObject([{
      kind: "never_introduced", topicTitle: "Sampling", activityTitles: ["affects-practice", null],
    }]);
  });

  it("shows the teaching effect of a delivery correction from the same states", async () => {
    const response = await previewTermActivityRevision(db, {
      instructorId: setup.ownerId, termActivityId: practiceId, advancePointer: "delivered",
      draft: { title: "Practice", detail: {
        behaviorFamily: "meeting", status: "cancelled", calendarSlotId: null,
        startsAt: new Date("2020-02-20T15:00:00.000Z"), endsAt: new Date("2020-02-20T16:00:00.000Z"),
      } },
    });
    expect(response.affects.lostTopicActions).toEqual([expect.objectContaining({ title: "Sampling", actions: ["practiced"] })]);
    expect(response.affects.modules).toEqual([expect.objectContaining({ title: "Foundations", meetingsBefore: 1, meetingsAfter: 0 })]);
  });

  async function taughtMeeting(code: string, args: {
    day: string; status: string | null; lifecycle?: string; action?: "introduced"; delivered?: boolean;
  }) {
    const { ownerId, courseId, typeVersionId } = setup;
    const topic = await db.topic.create({ data: { courseId, stableCode: `${code}-topic` } });
    const topicVersion = await db.topicVersion.create({
      data: { topicId: topic.id, revision: 1, title: `Topic ${code}`, createdByInstructorId: ownerId },
    });
    await db.topic.update({ where: { id: topic.id }, data: { currentVersionId: topicVersion.id } });
    const learningModule = await db.learningModule.create({ data: { courseId, stableCode: `${code}-module` } });
    const moduleVersion = await db.learningModuleVersion.create({
      data: { learningModuleId: learningModule.id, revision: 1, title: `Module ${code}`, createdByInstructorId: ownerId },
    });
    await db.learningModule.update({ where: { id: learningModule.id }, data: { currentVersionId: moduleVersion.id } });
    const termModule = await db.termLearningModule.create({ data: {
      termId, learningModuleId: learningModule.id, learningModuleVersionId: moduleVersion.id, courseId,
      sequence: 10 + (await db.termLearningModule.count({ where: { termId } })),
    } });
    const activity = await db.activity.create({ data: { courseId, stableCode: code } });
    const base = await db.activityVersion.create({ data: {
      activityId: activity.id, revision: 1, title: code, activityTypeVersionId: typeVersionId,
      createdByInstructorId: ownerId, meetingDetail: { create: {} },
    } });
    const adopted = await db.termActivity.create({ data: {
      termId, courseId, activityId: activity.id, plannedActivityVersionId: base.id, activityTypeVersionId: typeVersionId,
      adoptedLabel: code, termLearningModuleId: termModule.id, ordinal: 1, lifecycleState: args.lifecycle ?? null,
    } });
    // A delivered meeting keeps the slot it was taught in.
    const slot = args.delivered
      ? await db.calendarSlot.create({ data: { termId, date: new Date(args.day), slotType: "class_day" } }) : null;
    const revision = await db.termActivityRevision.create({ data: {
      termActivityId: adopted.id, revision: 1, baseActivityVersionId: base.id, title: code,
      meetingDetail: { create: {
        calendarSlotId: slot?.id, status: args.status, startsAt: `${args.day}T15:00:00.000Z`, endsAt: `${args.day}T16:00:00.000Z`,
      } },
      topicActions: { create: { topicVersionId: topicVersion.id, action: "introduced" } },
    } });
    await db.termActivity.update({ where: { id: adopted.id }, data: args.delivered
      ? { deliveredRevisionId: revision.id } : { plannedRevisionId: revision.id } });
    return { id: adopted.id, topic, termModule, slotId: slot?.id ?? null };
  }
  const correction = (day: string, status: string | null, calendarSlotId: string | null = null) => ({
    title: "Correction", detail: {
      behaviorFamily: "meeting" as const, status, calendarSlotId,
      startsAt: new Date(`${day}T15:00:00.000Z`), endsAt: new Date(`${day}T16:00:00.000Z`),
    },
  });

  it("names a Topic whose only action was on the delivered revision that the correction removes", async () => {
    const meeting = await taughtMeeting("removed-action", { day: "2020-02-24", status: "delivered", delivered: true });
    const response = await previewTermActivityRevision(db, {
      instructorId: setup.ownerId, termActivityId: meeting.id, advancePointer: "delivered", draft: { ...correction("2020-02-24", "delivered", meeting.slotId), topicActions: [] },
    });
    expect(response.affects.lostTopicActions).toEqual([{ topicId: meeting.topic.id, title: "Topic removed-action", actions: ["introduced"] }]);
  });

  it("projects the lifecycle the correction writes when it restores a cancelled meeting", async () => {
    const meeting = await taughtMeeting("restored", { day: "2020-02-25", status: "cancelled", lifecycle: "cancelled", delivered: true });
    const response = await previewTermActivityRevision(db, {
      instructorId: setup.ownerId, termActivityId: meeting.id, advancePointer: "delivered",
      draft: { ...correction("2020-02-25", "delivered", meeting.slotId), topicActions: [{ topicVersionId: (await db.topicVersion.findFirstOrThrow({ where: { topicId: meeting.topic.id } })).id, action: "introduced" }] },
    });
    expect(response.affects.modules).toEqual([{ termLearningModuleId: meeting.termModule.id, title: "Module restored", meetingsBefore: 0, meetingsAfter: 1 }]);
    expect(response.affects.lostTopicActions).toEqual([]);
  });

  it("does not repeat a deadline warning that already exists, and lists the one the correction adds", async () => {
    const { ownerId, courseId } = setup;
    const meeting = await taughtMeeting("linked-meeting", { day: "2020-02-26", status: "delivered", delivered: true });
    const type = await db.activityType.create({ data: { instructorId: ownerId, behaviorFamily: "coursework" } });
    const typeVersion = await db.activityTypeVersion.create({
      data: { activityTypeId: type.id, revision: 1, label: "Project", createdByInstructorId: ownerId },
    });
    const activity = await db.activity.create({ data: { courseId, stableCode: "linked-work" } });
    const base = await db.activityVersion.create({ data: {
      activityId: activity.id, revision: 1, title: "Work", activityTypeVersionId: typeVersion.id,
      createdByInstructorId: ownerId, courseworkDetail: { create: {} },
    } });
    const work = await db.termActivity.create({ data: {
      termId, courseId, activityId: activity.id, plannedActivityVersionId: base.id,
      activityTypeVersionId: typeVersion.id, adoptedLabel: "Work",
    } });
    const deadline = (label: string, occursAt: string) => ({
      role: "due" as const, label, linkedTermActivityId: meeting.id, occursAt: new Date(occursAt),
      timeZone: null, anchorPolicy: "fixed_instant" as const,
    });
    // "Early" already precedes its meeting; "Late" follows it until the correction.
    const saved = await db.termActivityRevision.create({ data: {
      termActivityId: work.id, revision: 1, baseActivityVersionId: base.id, title: "Work",
      courseworkDetail: { create: {} },
      milestones: { create: [deadline("Early", "2020-02-03T15:00:00Z"), deadline("Late", "2020-02-28T15:00:00Z")] },
    } });
    await db.termActivity.update({ where: { id: work.id }, data: { plannedRevisionId: saved.id } });
    const draft = {
      title: "Work", detail: { behaviorFamily: "coursework" as const },
      milestones: [deadline("Early", "2020-02-04T15:00:00Z"), deadline("Late", "2020-02-06T15:00:00Z")],
    };
    const args = { instructorId: ownerId, termActivityId: work.id, advancePointer: "planned" as const, draft };
    const result = await previewTermActivityRevision(db, args);
    const savedMilestones = await db.termActivityMilestone.findMany({ where: { termActivityRevisionId: saved.id } });
    const savedId = (label: string) => savedMilestones.find((m) => m.label === label)!.id;
    // Both deadlines are retained, so the preview keeps their saved ids.
    expect(Object.fromEntries(result.proposedRevision.milestones.map((m) => [m.label, m.id])))
      .toEqual({ Early: savedId("Early"), Late: savedId("Late") });
    // "Early" warned before and still warns, so only "Late" is new.
    const findings = result.affects.orderFindings.filter(({ kind }) => kind === "due_before_linked_meeting");
    expect(findings).toEqual([expect.objectContaining({ milestoneId: savedId("Late") })]);
    expect(findings[0].sentence).toContain("Late");
    const applied = await applyTermActivityRevision(db, {
      ...args, expectedCurrentRevisionId: result.expectedCurrentRevisionId,
      previewToken: result.previewToken, confirmedPast: true,
    });
    expect(applied).toBeDefined();
  });
});
