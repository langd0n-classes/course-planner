/* eslint-disable @typescript-eslint/no-explicit-any -- structural transaction fixtures */
import { withEmptyAffectsRows } from "./term-affects-test-doubles";
import { describe, expect, it, vi } from "vitest";
import { applyTermActivityRevision, previewTermActivityRevision, createRevisionSnapshot, applyTermActivityAdoption } from "./term-activity-service";
import { createDeliveredRevision } from "./offering-service";
import { ConcurrencyConflictError, DomainInvariantError } from "./errors";
import { buildTermDailyDriver } from "@/lib/redesign-workspace";

function fixture() {
  const milestone = { role: "due", label: "Due", anchorPolicy: "standalone", occursAt: new Date("2026-11-20T12:00:00Z") };
  const planned = { id: "p", topicActions: [{ topicVersionId: "topic", action: "introduced" }], milestones: [milestone] };
  const delivered = { id: "d", topicActions: [], milestones: [] };
  const row = { id: "a", termId: "t", plannedActivityVersionId: "v", plannedRevisionId: "p", deliveredRevisionId: "d", plannedRevision: planned, deliveredRevision: delivered, plannedActivityVersion: {}, revisions: [{ revision: 2 }], term: { id: "t", status: "active", courseId: "c", course: { instructorId: "i" }, startDate: new Date("2026-01-01T00:00:00Z"), endDate: new Date("2026-12-31T00:00:00Z"), academicCalendarId: "cal", academicCalendarVersionId: null } };
  const tx: any = {
    term: { findUniqueOrThrow: async () => ({ id: "t", startDate: new Date("2026-01-01T00:00:00Z"), endDate: new Date("2026-12-31T00:00:00Z"), academicCalendarId: "cal", academicCalendarVersionId: null }) },
    termActivity: { findUnique: vi.fn(async () => row), updateMany: vi.fn(async () => ({ count: 1 })) },
    topicVersion: { findUnique: vi.fn(async () => ({ topic: { courseId: "c", course: { instructorId: "i" } } })) },
    activityVersionMilestoneTemplate: { findUnique: vi.fn(async () => null) },
    termActivityRevision: { create: vi.fn(async () => ({ id: "new" })), findUnique: vi.fn(async () => ({ id: "new" })) },
    termMeetingActivityRevision: { create: vi.fn() },
    termCourseworkActivityRevision: { create: vi.fn() },
    termAssessmentActivityRevision: { create: vi.fn() },
    termActivityRevisionTopicAction: { create: vi.fn() }, termActivityMilestone: { create: vi.fn() },
  };
  const db = { $transaction: async (fn: any) => fn(withEmptyAffectsRows(tx)) };
  const input = { instructorId: "i", termActivityId: "a", advancePointer: "planned" as const, draft: { title: "Edit", detail: { behaviorFamily: "meeting" as const, status: "canceled" } } };
  return { tx, db, row, input, milestone };
}
describe("revision corrections", () => {
  it("preserves omitted lists in preview and apply, without changing delivered identity state", async () => {
    const f = fixture();
    const p = await previewTermActivityRevision(f.db, f.input);
    expect(p.proposedRevision.milestones).toHaveLength(1);
    expect(p.proposedRevision.topicActions).toHaveLength(1);
    await applyTermActivityRevision(f.db, { ...f.input, previewToken: p.previewToken, expectedCurrentRevisionId: "p" });
    expect(f.tx.termActivityMilestone.create).toHaveBeenCalledOnce();
    expect(f.tx.termActivityRevisionTopicAction.create).toHaveBeenCalledOnce();
    expect(f.tx.termActivity.updateMany.mock.calls[0][0].data).toEqual({ plannedRevisionId: "new" });
  });
  it("explicit empty lists remove both collections", async () => {
    const f = fixture();
    Object.assign(f.row, { deliveredRevisionId: null, deliveredRevision: null });
    f.input.draft = { ...f.input.draft, ...{ milestones: [], topicActions: [] } };
    const p = await previewTermActivityRevision(f.db, f.input);
    expect(p.proposedRevision.milestones).toEqual([]);
    expect(p.proposedRevision.topicActions).toEqual([]);
  });
  it.each([
    { anchorPolicy: "follow_activity" },
    { anchorPolicy: "standalone" },
    { anchorPolicy: "fixed_instant" },
    { anchorPolicy: "follow_activity", linkedTermActivityId: "a" },
    { anchorPolicy: "follow_activity", linkedTermActivityId: "other" },
    { anchorPolicy: "standalone", occursAt: new Date(), sourceTemplateId: "unknown" },
  ])("rejects invalid milestones before writing: %j", async (fields) => {
    const f = fixture();
    f.tx.termActivity.findUnique.mockImplementation(async ({ where }: any) => where.id === "other" ? { ...f.row, id: "other", termId: "other-term" } : f.row);
    await expect(createRevisionSnapshot(f.tx, { termActivityId: "a", baseActivityVersionId: "v", revision: 3, title: "Edit", summary: null, createdByInstructorId: "i", detail: f.input.draft.detail, topicActions: [], milestones: [{ role: "due", label: "Due", ...fields }] as any })).rejects.toBeInstanceOf(DomainInvariantError);
    expect(f.tx.termActivityRevision.create).not.toHaveBeenCalled();
  });
  it("maps adoption unique races to conflict", async () => {
    await expect(applyTermActivityAdoption({ $transaction: async () => { throw { code: "P2002" }; } } as any, {} as any)).rejects.toBeInstanceOf(ConcurrencyConflictError);
  });
  it.each(["cas", "unique"])("guards delivered module races: %s", async (race) => {
    const offering = { id: "o", learningModuleId: "lm", courseId: "c", deliveredLearningModuleVersionId: "old", term: { status: "active", course: { instructorId: "i" } } };
    const tx: any = {
      termLearningModule: { findUnique: vi.fn(async () => offering), updateMany: vi.fn(async () => ({ count: 0 })) },
      learningModule: { findUnique: async () => ({ id: "lm", courseId: "c" }) },
      course: { findUnique: async () => ({ instructorId: "i" }) },
      learningModuleVersion: { findFirst: async () => ({ revision: 1 }), create: async () => { if (race === "unique") throw { code: "P2002" }; return { id: "new" }; } },
    };
    await expect(createDeliveredRevision({ $transaction: async (fn: any) => fn(tx) }, { instructorId: "i", termLearningModuleId: "o", expectedDeliveredLearningModuleVersionId: "old", draft: { title: "New" } })).rejects.toBeInstanceOf(ConcurrencyConflictError);
    if (race === "cas") expect(tx.termLearningModule.updateMany).toHaveBeenCalledWith({ where: { id: "o", deliveredLearningModuleVersionId: "old" }, data: { deliveredLearningModuleVersionId: "new" } });
  });
});

it("daily driver skips canceled and archived meetings and uses the Term local date", () => {
  const revision = (startsAt: string, status = "scheduled") => ({ id: startsAt, detail: { behaviorFamily: "meeting", startsAt, status }, topicActions: [], milestones: [] });
  const result = buildTermDailyDriver({ today: "2026-11-17", timeZone: "America/New_York", termActivities: [{ id: "cancel", archivedAt: null }, { id: "archive", archivedAt: "yes" }, { id: "evening", archivedAt: null }], revisionsByTermActivityId: { cancel: { planned: revision("2026-11-17T12:00:00Z", "canceled") }, archive: { planned: revision("2026-11-17T13:00:00Z") }, evening: { planned: revision("2026-11-17T01:00:00Z") } } } as any);
  expect(result.totalMeetings).toBe(1);
  expect(result.nextMeeting).toBeNull(); // Evening of Nov 16, already past locally.
});

it("keeps an evening meeting in today's local date after UTC midnight", () => {
  const meeting: any = { id: "evening", archivedAt: null };
  const revision: any = { id: "r", detail: { behaviorFamily: "meeting", startsAt: "2026-11-18T01:00:00Z", status: "scheduled" }, topicActions: [], milestones: [] };
  const result = buildTermDailyDriver({ today: "2026-11-17", timeZone: "America/New_York", termActivities: [meeting], revisionsByTermActivityId: { evening: { planned: revision, delivered: null } } });
  expect(result.nextMeeting?.activity.id).toBe("evening");
});

it("preview rejects a follow anchor outside the Term with a validation error", async () => {
  const f = fixture();
  f.tx.termActivity.findUnique.mockImplementation(async ({ where }: any) => where.id === "other" ? { ...f.row, id: "other", termId: "other-term" } : f.row);
  const draft = { ...f.input.draft, milestones: [{ role: "due" as const, label: "Due", linkedTermActivityId: "other", anchorPolicy: "follow_activity" as const }] };
  await expect(previewTermActivityRevision(f.db, { ...f.input, draft })).rejects.toMatchObject({ name: "DomainInvariantError", message: "The linked Term Activity must be in the same Term" });
});

it("rejects templates of another base version in preview", async () => {
  const f = fixture();
  f.tx.activityVersionMilestoneTemplate.findUnique.mockResolvedValue({ id: "template", activityVersionId: "another-version" });
  await expect(previewTermActivityRevision(f.db, { ...f.input, draft: { ...f.input.draft, milestones: [{ ...f.milestone, anchorPolicy: "standalone", role: "due", sourceTemplateId: "template" }] } })).rejects.toThrow("The milestone template must belong to the base Activity version");
});

it("rejects a revision detail from another Activity family", async () => {
  const f = fixture();
  f.row.plannedActivityVersion = { meetingDetail: {} };
  await expect(previewTermActivityRevision(f.db, { ...f.input, draft: { title: "Wrong", detail: { behaviorFamily: "coursework" } } })).rejects.toThrow("family");
});
it("can cancel a revision with an inherited legacy self-link but rejects one supplied anew", async () => {
  const f = fixture();
  Object.assign(f.milestone, { linkedTermActivityId: "a", anchorPolicy: "follow_activity" });
  const p = await previewTermActivityRevision(f.db, f.input);
  await applyTermActivityRevision(f.db, { ...f.input, previewToken: p.previewToken, expectedCurrentRevisionId: "p" });
  expect(f.tx.termActivityMilestone.create).toHaveBeenCalled();
  await expect(previewTermActivityRevision(f.db, { ...f.input, draft: { ...f.input.draft, milestones: [{ ...f.milestone, label: "New self link" } as any] } })).rejects.toThrow("own Term Activity");
});
/** A stored pattern as the database returns it: dated range, weekdays, and its Activity Type. */
function storedPattern(id: string, activityTypeVersionId: string, timeZone: string) {
  return {
    id, activityTypeVersionId, timeZone, activityTypeVersion: { activityTypeId: `type-of-${activityTypeVersionId}` },
    daysOfWeek: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
    startsOn: new Date("2026-01-01T00:00:00Z"), endsOn: new Date("2026-12-31T00:00:00Z"),
  };
}
it("uses the browser zone without a Term pattern", () => {
  const spy = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/New_York" } as any);
  try {
    const result = buildTermDailyDriver({ today: "2026-11-17", termActivities: [{ id: "a" }], revisionsByTermActivityId: { a: { planned: { detail: { behaviorFamily: "meeting", startsAt: "2026-11-17T01:00Z" }, topicActions: [], milestones: [] } } } } as any);
    expect(result.nextMeeting).toBeNull();
  } finally { spy.mockRestore(); }
});
it.each([true, false])("updates slot identity at the server revision boundary: %s", async matching => {
  const f = fixture();
  Object.assign(f.row.plannedRevision, { meetingDetail: { startsAt: new Date("2026-11-17T14:00Z"), calendarSlotId: "old" } });
  Object.assign(f.row, { activityTypeVersion: { activityTypeId: `type-of-${(f.row as any).activityTypeVersionId}`, activityType: { behaviorFamily: "meeting" } } });
  f.tx.termMeetingPattern = { findMany: async () => [storedPattern("p1", (f.row as any).activityTypeVersionId, "America/New_York")] };
  f.tx.calendarSlot = { findMany: async () => [], findUnique: async () => ({ termId: "t", term: { course: { instructorId: "i" } } }), findFirst: vi.fn(async () => matching ? { id: "new-slot" } : null) };
  const p = await previewTermActivityRevision(f.db, { ...f.input, draft: { title: "Move", detail: { behaviorFamily: "meeting", startsAt: new Date("2026-11-19T01:00Z"), calendarSlotId: "old" } } });
  expect(p.proposedRevision.meetingDetail?.calendarSlotId).toBe(matching ? "new-slot" : null);
  expect(f.tx.calendarSlot.findFirst).toHaveBeenCalledWith({ where: { termId: "t", date: new Date("2026-11-18T00:00Z") } });
});
it("keeps advisory daily-driver fallback for an invalid legacy milestone zone", () => {
  const result = buildTermDailyDriver({ today: "2026-11-17", timeZone: "America/New_York", termActivities: [{ id: "a" }], revisionsByTermActivityId: { a: { planned: { detail: { behaviorFamily: "coursework" }, topicActions: [], milestones: [{ label: "Due", occursAt: "2026-11-17T23:00Z", timeZone: "Invalid/Zone" }] } } } } as any);
  expect(result.nextMilestone?.label).toBe("Due");
});

it.each(["id", "fields"])("accepts an unchanged inherited legacy self-link supplied by %s through preview and apply", async match => {
  const f = fixture();
  Object.assign(f.milestone, { id: "legacy", linkedTermActivityId: "a", anchorPolicy: "follow_activity" });
  const supplied = match === "id" ? { ...f.milestone } : { role: "due", label: "Due", anchorPolicy: "follow_activity", linkedTermActivityId: "a", occursAt: new Date("2026-11-20T12:00:00.000Z") };
  const input = { ...f.input, draft: { ...f.input.draft, milestones: [supplied as any] } };
  const preview = await previewTermActivityRevision(f.db, input);
  await applyTermActivityRevision(f.db, { ...input, previewToken: preview.previewToken, expectedCurrentRevisionId: "p" });
  expect(f.tx.termActivityMilestone.create).toHaveBeenCalledOnce();
});
it.each(["relabeled", "duplicated", "given another id"])("rejects an inherited legacy self-link that is %s", async mode => {
  const f = fixture();
  Object.assign(f.milestone, { id: "legacy", linkedTermActivityId: "a", anchorPolicy: "follow_activity" });
  const milestones = mode === "relabeled" ? [{ ...f.milestone, label: "Edited" }]
    : mode === "duplicated" ? [{ ...f.milestone }, { ...f.milestone }]
    : [{ ...f.milestone, id: "other" }];
  await expect(previewTermActivityRevision(f.db, { ...f.input, draft: { ...f.input.draft, milestones: milestones as any } })).rejects.toThrow("own Term Activity");
});
it("accepts a new date and zone on an inherited legacy self-link, as milestone dating and daily-driver corrections send", async () => {
  const f = fixture();
  Object.assign(f.milestone, { id: "legacy", linkedTermActivityId: "a", anchorPolicy: "follow_activity", occursAt: null, timeZone: null });
  Object.assign(f.row, { deliveredRevisionId: null, deliveredRevision: null });
  const dated = { ...f.milestone, occursAt: new Date("2099-11-24T17:00:00.000Z"), timeZone: "America/New_York" };
  const input = { ...f.input, draft: { ...f.input.draft, milestones: [dated as any] } };
  const preview = await previewTermActivityRevision(f.db, input);
  await applyTermActivityRevision(f.db, { ...input, previewToken: preview.previewToken, expectedCurrentRevisionId: "p" });
  expect(f.tx.termActivityMilestone.create).toHaveBeenCalledOnce();
});
it.each(["own", "fallback", "UTC"])("normalizes slots using the %s pattern zone", async mode => {
  const f = fixture();
  Object.assign(f.row, { activityTypeVersionId: "lab", activityTypeVersion: { activityTypeId: "type-of-lab", activityType: { behaviorFamily: "meeting" } } });
  f.tx.termMeetingPattern = { findMany: async () => mode === "UTC" ? [] : [
    storedPattern("p-lecture", "lecture", "America/New_York"),
    ...(mode === "own" ? [storedPattern("p-lab", "lab", "Asia/Tokyo")] : []),
  ] };
  f.tx.calendarSlot = { findMany: async () => [], findFirst: vi.fn(async () => null) };
  await previewTermActivityRevision(f.db, { ...f.input, draft: { title: "Move", detail: { behaviorFamily: "meeting", startsAt: new Date("2026-11-19T01:00Z") } } });
  expect(f.tx.calendarSlot.findFirst).toHaveBeenCalledWith({ where: { termId: "t", date: new Date(mode === "fallback" ? "2026-11-18T00:00Z" : "2026-11-19T00:00Z") } });
});

it.each(["meeting", "coursework", "assessment"] as const)("requires confirmation before removing a past %s milestone", async (behaviorFamily) => {
  const f = fixture();
  Object.assign(f.row, { deliveredRevisionId: null, deliveredRevision: null });
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-27T22:00:00Z"));
  f.milestone.occursAt = new Date("2026-12-27T21:00:00Z");
  const input = {
    ...f.input,
    draft: { title: "Edit", detail: { behaviorFamily }, milestones: [] },
  };
  try {
    const preview = await previewTermActivityRevision(f.db, input);
    expect(preview.requiresPastConfirmation).toBe(true);
    const apply = { ...input, previewToken: preview.previewToken, expectedCurrentRevisionId: "p" };
    await expect(applyTermActivityRevision(f.db, apply)).rejects.toThrow(/confirm/i);
    expect(f.tx.termActivityRevision.create).not.toHaveBeenCalled();
    await applyTermActivityRevision(f.db, { ...apply, confirmedPast: true });
    expect(f.tx.termActivityRevision.create).toHaveBeenCalledOnce();
    expect(f.tx.termActivityMilestone.create).not.toHaveBeenCalled();
  } finally {
    now.mockRestore();
  }
});

it.each(["meeting", "coursework", "assessment"] as const)(
  "rejects planned %s milestone edits after delivery or Term closure",
  async (behaviorFamily) => {
    const f = fixture();
    const input = {
      ...f.input,
      draft: { title: "Edit", detail: { behaviorFamily }, milestones: [] },
    };
    await expect(previewTermActivityRevision(f.db, input)).rejects.toThrow(/delivered/i);
    Object.assign(f.row, { deliveredRevisionId: null, deliveredRevision: null });
    f.row.term.status = "closed";
    await expect(previewTermActivityRevision(f.db, input)).rejects.toThrow(/closed/i);
    expect(f.tx.termActivityRevision.create).not.toHaveBeenCalled();
  },
);

it.each(["meeting", "coursework", "assessment"] as const)(
  "records a past %s milestone correction in a delivered revision without confirmation",
  async (behaviorFamily) => {
    const f = fixture();
    Object.assign(f.row.deliveredRevision, { milestones: [f.milestone] });
    const occursAt = new Date("2000-01-01T12:00Z");
    const input = {
      ...f.input,
      advancePointer: "delivered" as const,
      draft: { title: "Record delivery", detail: { behaviorFamily }, milestones: [
        { ...f.milestone, role: "due" as const, anchorPolicy: "standalone" as const, occursAt },
      ] },
    };
    const preview = await previewTermActivityRevision(f.db, input);
    expect(preview.requiresPastConfirmation).toBe(false);
    await applyTermActivityRevision(f.db, { ...input, previewToken: preview.previewToken, expectedCurrentRevisionId: "d" });
    expect(f.tx.termActivityMilestone.create).toHaveBeenCalledWith({ data: expect.objectContaining({ occursAt }) });
    expect(f.tx.termActivity.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ deliveredRevisionId: "new" }),
    }));
    expect(f.tx.termActivity.updateMany.mock.calls[0][0].data).not.toHaveProperty("plannedRevisionId");
  },
);

it.each([
  ["meeting", "another Term", "other-term", null, "meeting"],
  ["meeting", "archived", "t", new Date(), "meeting"],
  ["coursework", "non-meeting", "t", null, "assessment"],
] as const)("rejects a %s milestone link to an invalid target (%s)", async (behaviorFamily, _reason, termId, archivedAt, linkedFamily) => {
  const f = fixture();
  Object.assign(f.row, { deliveredRevisionId: null, deliveredRevision: null });
  const linked = { id: "linked", termId, archivedAt, activityTypeVersion: { activityType: { behaviorFamily: linkedFamily } } };
  f.tx.termActivity.findUnique.mockImplementation(async ({ where }: any) => where.id === linked.id ? linked : f.row);
  f.tx.termActivity.count = vi.fn(async ({ where }: any) => Number(
    where.id.in.includes(linked.id) && where.termId === linked.termId && where.archivedAt === linked.archivedAt &&
    where.activityTypeVersion.activityType.behaviorFamily === linked.activityTypeVersion.activityType.behaviorFamily,
  ));
  const input = {
    ...f.input,
    draft: { title: "Edit", detail: { behaviorFamily }, milestones: [
      { role: "due" as const, label: "Linked deadline", linkedTermActivityId: linked.id, anchorPolicy: "follow_activity" as const },
    ] },
  };
  await expect(previewTermActivityRevision(f.db, input)).rejects.toBeInstanceOf(DomainInvariantError);
  expect(f.tx.termActivityRevision.create).not.toHaveBeenCalled();
});

it("requires a fresh preview when a milestone becomes past before apply", async () => {
  const f = fixture();
  Object.assign(f.row, { deliveredRevisionId: null, deliveredRevision: null });
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-20T11:59:00Z"));
  const input = {
    ...f.input,
    draft: { ...f.input.draft, milestones: [{ ...f.milestone, role: "due" as const, anchorPolicy: "standalone" as const, label: "Updated" }] },
  };
  try {
    const preview = await previewTermActivityRevision(f.db, input);
    expect(preview.requiresPastConfirmation).toBe(false);
    now.mockReturnValue(Date.parse("2026-11-20T12:01:00Z"));
    await expect(applyTermActivityRevision(f.db, {
      ...input, previewToken: preview.previewToken, expectedCurrentRevisionId: "p", confirmedPast: true,
    })).rejects.toBeInstanceOf(ConcurrencyConflictError);
    expect((await previewTermActivityRevision(f.db, input)).requiresPastConfirmation).toBe(true);
    expect(f.tx.termActivityRevision.create).not.toHaveBeenCalled();
  } finally {
    now.mockRestore();
  }
});

it("binds a milestone preview to the pointer even when both pointers are empty", async () => {
  const f = fixture();
  Object.assign(f.row, { plannedRevisionId: null, plannedRevision: null, deliveredRevisionId: null, deliveredRevision: null });
  const input = {
    ...f.input,
    draft: { ...f.input.draft, milestones: [{ role: "due" as const, label: "Due", anchorPolicy: "standalone" as const, occursAt: new Date("2099-01-01") }] },
  };
  const preview = await previewTermActivityRevision(f.db, input);
  await expect(applyTermActivityRevision(f.db, {
    ...input, advancePointer: "delivered", previewToken: preview.previewToken, expectedCurrentRevisionId: null,
  })).rejects.toBeInstanceOf(ConcurrencyConflictError);
  expect(f.tx.termActivityRevision.create).not.toHaveBeenCalled();
});
