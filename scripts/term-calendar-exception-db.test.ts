import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import type { TermCalendarExceptionChange, TermCalendarExceptionPreviewResponse } from "@/lib/redesign-contract";
import db from "@/lib/prisma";
import { findAuthenticatedInstructor } from "@/lib/redesign-auth";
import { POST as apply } from "@/app/api/terms/[id]/calendar-exceptions/apply/route";
import { POST as preview } from "@/app/api/terms/[id]/calendar-exceptions/preview/route";
import { createAcademicCalendar, createCourse, createInstitution } from "@/services/redesign";

vi.mock("@/lib/redesign-auth", () => ({ findAuthenticatedInstructor: vi.fn() }));

describe.skipIf(process.env.TERM_CALENDAR_EXCEPTION_DB_TEST !== "1")("Term calendar exception apply in Postgres", () => {
  const deliveredDate = "2020-02-10";
  const startsAt = "2020-02-10T15:05:00.000Z";
  const endsAt = "2020-02-10T16:00:00.000Z";
  const deliveredLabel = "Lecture as taught";
  let termId: string;
  let deliveredActivityId: string;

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
});
