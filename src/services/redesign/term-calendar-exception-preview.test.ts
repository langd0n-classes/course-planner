/* eslint-disable @typescript-eslint/no-explicit-any -- structural Prisma fixtures */
import { withEmptyAffectsRows } from "./term-affects-test-doubles";
import { expect, it, vi } from "vitest";
import { ConcurrencyConflictError } from "./errors";
import { applyTermCalendarException, previewTermCalendarException } from "./term-calendar-exception-service";

const termId = "term";
const date = "2027-06-15";
const now = () => new Date("2027-06-01T12:00:00Z");
const fields = { action: "add" as const, activityTypeVersionId: "lecture", targetDate: date,
  startsAt: date + "T18:00:00.000Z", endsAt: date + "T19:00:00.000Z", label: "Field debrief" };
const input = { termId, instructorId: "owner", change: { operation: "create" as const, fields }, now };
const saved = {
  ...fields, termId, id: "saved", calendarSlotId: null, reason: null, provenance: null,
  activityTypeVersion: { activityTypeId: "lecture-type" }, targetDate: new Date(date),
  startsAt: new Date(fields.startsAt), endsAt: new Date(fields.endsAt),
  createdAt: now(), updatedAt: now(),
};

function fixture(institutionId?: string) {
  const tx = {
    $queryRaw: vi.fn(),
    term: { findUnique: vi.fn(async () => ({
      id: termId, courseId: "course", course: { instructorId: "owner" },
      status: "planned", startDate: new Date("2027-06-01"), endDate: new Date("2027-06-30"),
      academicCalendarVersionId: null, institutionId,
    })) },
    termCalendarException: {
      findMany: vi.fn(async (): Promise<any[]> => []),
      create: vi.fn<(args: { data: typeof saved }) => Promise<typeof saved>>(async () => saved), update: vi.fn(async () => saved), delete: vi.fn(),
    },
    calendarSlot: { findMany: vi.fn(async (): Promise<any[]> => []), upsert: vi.fn<(args: { create: { date: Date } }) => Promise<void>>(async () => undefined), deleteMany: vi.fn() },
    termMeetingPattern: { findMany: vi.fn(async () => []) },
    termActivity: { findMany: vi.fn(async (): Promise<any[]> => []) },
    termMeetingActivityRevision: { findMany: vi.fn(async () => []) },
    session: { findMany: vi.fn(async () => []) },
    activityTypeVersion: { findUnique: vi.fn(async () => ({
      activityTypeId: "lecture-type", activityType: { instructorId: "owner", behaviorFamily: "meeting" },
    })) },
  };
  return { tx, db: { $transaction: async (run: any) => run(withEmptyAffectsRows(tx)) } };
}

it("previews an added meeting and class day before writing either", async () => {
  const { db, tx } = fixture();
  const preview = await previewTermCalendarException(db, input);
  expect(preview.classDays).toEqual([expect.objectContaining({ date, before: null, after: "class_day" })]);
  expect(preview.meetings).toEqual([expect.objectContaining({ label: "Field debrief", action: "added", before: null, after: expect.objectContaining({ date }) })]);
  expect(tx.termCalendarException.create).not.toHaveBeenCalled();
  expect(tx.calendarSlot.upsert).not.toHaveBeenCalled();
  await applyTermCalendarException(db, { ...input, ...preview });
  expect(tx.termCalendarException.create).toHaveBeenCalledOnce();
  expect(tx.calendarSlot.upsert).toHaveBeenCalledWith(expect.objectContaining({
    create: expect.objectContaining({ date: new Date(date), slotType: "class_day", label: fields.label }),
  }));
});

it("rejects stale inputs and a different mutation before writing", async () => {
  const { db, tx } = fixture();
  const preview = await previewTermCalendarException(db, input);
  await expect(applyTermCalendarException(db, {
    ...input, ...preview, change: { operation: "create", fields: { ...fields, label: "Different" } },
  })).rejects.toThrow(/preview/i);
  tx.termCalendarException.findMany.mockResolvedValue([saved]);
  await expect(applyTermCalendarException(db, { ...input, ...preview })).rejects.toThrow(/preview/i);
  expect(tx.termCalendarException.create).not.toHaveBeenCalled();
  expect(tx.calendarSlot.upsert).not.toHaveBeenCalled();
});

it("reports a conflict when the Term closes between preview and apply", async () => {
  const { db, tx } = fixture();
  const preview = await previewTermCalendarException(db, input);
  const term = await tx.term.findUnique();
  tx.term.findUnique.mockResolvedValue({ ...term, status: "closed" });
  await expect(applyTermCalendarException(db, { ...input, ...preview })).rejects.toBeInstanceOf(ConcurrencyConflictError);
  expect(tx.termCalendarException.create).not.toHaveBeenCalled();
});

it("requires explicit confirmation when removing a past exception", async () => {
  const { db, tx } = fixture();
  tx.termCalendarException.findMany.mockResolvedValue([saved]);
  const removal = { ...input, now: () => new Date("2027-06-16T12:00:00Z"),
    change: { operation: "delete" as const, exceptionId: saved.id } };
  const preview = await previewTermCalendarException(db, removal);
  expect(preview.pastDates).toEqual([date]);
  expect(preview.meetings).toEqual([expect.objectContaining({ label: fields.label, action: "removed", after: null })]);
  await expect(applyTermCalendarException(db, { ...removal, ...preview })).rejects.toThrow(/confirm.*past/i);
  expect(tx.termCalendarException.delete).not.toHaveBeenCalled();
  await applyTermCalendarException(db, { ...removal, ...preview, confirmPast: true });
  expect(tx.termCalendarException.delete).toHaveBeenCalledOnce();
});

function datedSlot(date: string, fields: Record<string, unknown> = {}) {
  return {
    id: `slot:${date}`, termId, date: new Date(date), academicCalendarEventId: null,
    source: "manual", label: "Lecture", slotType: "class_day",
    capacitySource: "baseline", instructionalCapacity: "normal", capacityReason: null,
    ...fields,
  };
}

function scheduledActivities() {
  const row = (id: string, type: string) => ({
    id, termId, activityTypeVersionId: type, activityTypeVersion: { activityTypeId: type },
    adoptedLabel: id, archivedAt: null, plannedRevisionId: `${id}-rev`, deliveredRevisionId: null,
  });
  return [{
    ...row("Lecture 4", "lecture-type"),
    plannedRevision: {
      id: "Lecture 4-rev", title: "Lecture 4", createdAt: now(), milestones: [],
      meetingDetail: {
        calendarSlotId: `slot:${date}`, status: "planned",
        startsAt: new Date(fields.startsAt), endsAt: new Date(fields.endsAt),
      },
    },
  }, {
    ...row("Field report", "coursework-type"),
    plannedRevision: {
      id: "Field report-rev", title: "Field report", createdAt: now(), courseworkDetail: {},
      milestones: [
        { id: "follow", label: "Release", role: "release", linkedTermActivityId: "Lecture 4",
          anchorPolicy: "follow_activity", occursAt: new Date("2027-06-16T15:00:00Z"), timeZone: "UTC" },
        { id: "fixed", label: "Due", role: "due", linkedTermActivityId: "Lecture 4",
          anchorPolicy: "fixed_instant", occursAt: new Date("2027-06-18T15:00:00Z"), timeZone: "UTC" },
      ],
    },
  }];
}

it.each(["cancel", "replace"] as const)("lists the delivered meeting targeted by %s separately", async (action) => {
  const { db, tx } = fixture();
  const [lecture, coursework] = scheduledActivities();
  const deliveredRevision = { ...lecture.plannedRevision, id: "delivered", title: "Lecture as taught" };
  tx.calendarSlot.findMany.mockResolvedValue([datedSlot(date)]);
  tx.termActivity.findMany.mockResolvedValue([{ ...lecture, deliveredRevision, deliveredRevisionId: deliveredRevision.id }, coursework]);
  const result = await previewTermCalendarException(db, {
    ...input, change: { operation: "create", fields: {
      action, calendarSlotId: `slot:${date}`, targetDate: action === "cancel" ? date : "2027-06-17",
    } },
  });
  expect(result.deliveredMeetings).toEqual([{
    label: "Lecture as taught", date, startsAt: fields.startsAt, endsAt: fields.endsAt,
  }]);
  expect(result.meetings.map((meeting) => meeting.label)).not.toContain("Lecture as taught");
  expect(result.milestones).toEqual([]);
});

it("uses the saved Institution zone when the Term has no patterns", async () => {
  const { db, tx } = fixture("institution");
  Object.assign(tx, { institution: { findUnique: vi.fn(async () => ({ timeZone: "America/New_York" })) } });
  const result = await previewTermCalendarException(db, {
    ...input, now: () => new Date("2027-06-16T01:00:00Z"),
    change: { operation: "create", fields: { action: "cancel", targetDate: date } },
  });
  expect(result.pastDates).toEqual([]);
});

it("previews and applies a replacement, including the following milestone, and reverses it on removal", async () => {
  const { db, tx } = fixture();
  const nextDate = "2027-06-17";
  tx.calendarSlot.findMany.mockResolvedValue([datedSlot(date)]);
  tx.termActivity.findMany.mockResolvedValue(scheduledActivities());
  const replace = {
    ...input, change: { operation: "create" as const, fields: {
      action: "replace" as const, calendarSlotId: `slot:${date}`, targetDate: nextDate, label: "Rescheduled lecture",
    } },
  };
  const preview = await previewTermCalendarException(db, replace);
  expect(preview.classDays).toEqual([
    expect.objectContaining({ date, before: "class_day", after: "break_day" }),
    expect.objectContaining({ date: nextDate, before: null, after: "class_day" }),
  ]);
  expect(preview.meetings).toEqual([expect.objectContaining({
    label: "Lecture 4", action: "moved", before: expect.objectContaining({ date }),
    after: { date: nextDate, startsAt: "2027-06-17T18:00:00.000Z", endsAt: "2027-06-17T19:00:00.000Z" },
  })]);
  expect(preview.milestones).toEqual([expect.objectContaining({
    label: "Release", before: "2027-06-16T15:00:00.000Z", after: "2027-06-18T15:00:00.000Z",
  })]);

  tx.termCalendarException.create.mockImplementationOnce(async (args?: { data: typeof saved }) => {
    const row = { ...saved, ...args!.data };
    tx.termCalendarException.findMany.mockResolvedValue([row]);
    return row;
  });
  await applyTermCalendarException(db, { ...replace, ...preview });
  tx.calendarSlot.findMany.mockResolvedValue(tx.calendarSlot.upsert.mock.calls.map(([args]) => datedSlot(
    args.create.date.toISOString().slice(0, 10), args.create,
  )));
  const [replacement] = await tx.termCalendarException.findMany();
  const remove = { ...input, change: { operation: "delete" as const, exceptionId: replacement.id } };
  const undo = await previewTermCalendarException(db, remove);
  expect(undo.meetings).toEqual([expect.objectContaining({
    label: "Lecture 4", action: "moved", before: expect.objectContaining({ date: nextDate }), after: expect.objectContaining({ date }),
  })]);
  expect(undo.milestones).toEqual([expect.objectContaining({
    label: "Release", before: "2027-06-18T15:00:00.000Z", after: "2027-06-16T15:00:00.000Z",
  })]);
  await applyTermCalendarException(db, { ...remove, ...undo });
  expect(tx.calendarSlot.deleteMany).toHaveBeenCalledWith({ where: { termId, date: new Date(nextDate) } });
});

it("previews a cancellation edit and leaves fixed dates alone", async () => {
  const { db, tx } = fixture();
  tx.termCalendarException.findMany.mockResolvedValue([{ ...saved, action: "modify", activityTypeVersionId: null }]);
  tx.calendarSlot.findMany.mockResolvedValue([datedSlot(date)]);
  tx.termActivity.findMany.mockResolvedValue(scheduledActivities());
  const update = { ...input, change: { operation: "update" as const, exceptionId: saved.id, fields: {
    action: "cancel" as const, targetDate: date, label: "Cancelled lecture",
  } } };
  const preview = await previewTermCalendarException(db, update);
  expect(preview.meetings).toEqual([expect.objectContaining({ label: "Lecture 4", action: "cancelled" })]);
  expect(preview.milestones).toEqual([expect.objectContaining({
    label: "Release", before: "2027-06-16T15:00:00.000Z", after: null,
  })]);
  expect(tx.termCalendarException.update).not.toHaveBeenCalled();
  await applyTermCalendarException(db, { ...update, ...preview });
  expect(tx.termCalendarException.update).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: saved.id }, data: expect.objectContaining({ action: "cancel" }),
  }));
});

it("shows both destinations when editing an unassigned replacement", async () => {
  const { db, tx } = fixture();
  const oldDestination = "2027-06-17";
  const newDestination = "2027-06-18";
  tx.calendarSlot.findMany.mockResolvedValue([
    datedSlot(date, { slotType: "break_day", source: "term_calendar_exception:replace:saved" }),
    datedSlot(oldDestination, { source: "term_calendar_exception:replace:saved" }),
  ]);
  tx.termCalendarException.findMany.mockResolvedValue([{
    ...saved, action: "replace", calendarSlotId: `slot:${date}`, activityTypeVersionId: null,
    targetDate: new Date(oldDestination), startsAt: null, endsAt: null,
    provenance: { termCalendarExceptionPreview: {
      version: 1, timeZone: "UTC", baseSlots: {
        [date]: { academicCalendarEventId: null, slotType: "class_day", label: "Lecture", source: "manual",
          instructionalCapacity: "normal", capacitySource: "baseline", capacityReason: null },
        [oldDestination]: null,
      },
    } },
  }]);
  const preview = await previewTermCalendarException(db, {
    ...input, change: { operation: "update", exceptionId: saved.id, fields: {
      action: "replace", calendarSlotId: `slot:${date}`, targetDate: newDestination, label: "Field debrief",
    } },
  });
  expect(preview.meetings).toEqual([expect.objectContaining({
    action: "moved", before: expect.objectContaining({ date: oldDestination }),
    after: expect.objectContaining({ date: newDestination }),
  })]);
});
