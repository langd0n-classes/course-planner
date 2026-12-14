/* eslint-disable @typescript-eslint/no-explicit-any -- structural Prisma fixtures */
import { expect, it, vi } from "vitest";
import { applyTermCalendar, previewTermCalendar } from "./academic-calendar-service";

// Spring term Mon 2027-02-08 .. Fri 2027-02-19. Monday 02-15 is a holiday and
// Tuesday 02-16 follows the Monday schedule.
function fixture(opts: { exceptions?: any[] } = {}) {
  const pattern = (type: string, label: string, days: string[], start = "09:00") => ({
    activityTypeVersionId: type, label, daysOfWeek: days, startTimeLocal: start, endTimeLocal: "10:15",
    timeZone: "America/New_York", startsOn: "2027-02-08", endsOn: "2027-02-19",
  });
  const lecture = pattern("lecture", "Lecture", ["monday"]);
  const lab = pattern("lab", "Lab", ["tuesday"], "14:00");
  const events = [
    { id: "hol", eventType: "holiday", startsOn: new Date("2027-02-15"), endsOn: new Date("2027-02-15"), label: "Presidents Day", effectiveWeekday: null },
    { id: "swap", eventType: "teaching_day_swap", startsOn: new Date("2027-02-16"), endsOn: new Date("2027-02-16"), label: "Monday schedule", effectiveWeekday: 1 },
  ];
  let seq = 0;
  let state: any[] = [lecture, lab].map((p, i) => ({ ...p, id: `s${i}` }));
  const tx: any = {
    $queryRaw: vi.fn(async () => []),
    term: { findUnique: async () => ({ id: "t", courseId: "c1", status: "active", startDate: new Date("2027-02-08"), endDate: new Date("2027-02-19"), academicCalendarId: "c", academicCalendarVersionId: "v", course: { instructorId: "i" } }) },
    academicCalendarVersion: { findUnique: async () => ({ id: "v" }) },
    academicCalendarEvent: { findMany: async () => events }, academicCalendarPeriod: { findMany: async () => [] },
    termMeetingPattern: {
      findMany: async () => state.map(p => ({ ...p, startsOn: new Date(p.startsOn), endsOn: new Date(p.endsOn) })),
      deleteMany: vi.fn(async ({ where }: any) => { state = state.filter(p => !where.activityTypeVersionId.in.includes(p.activityTypeVersionId)); }),
      createMany: vi.fn(async ({ data }: any) => { state = [...state, ...data.map((d: any, i: number) => ({ ...d, id: `n${++seq}-${i}`, startsOn: d.startsOn.toISOString().slice(0, 10), endsOn: d.endsOn.toISOString().slice(0, 10) }))]; }),
    },
    activityTypeVersion: { findUnique: async () => ({ activityType: { instructorId: "i", behaviorFamily: "meeting" } }) },
    courseActivityTypeVersion: { findUnique: async () => ({}) },
    termCalendarException: { findMany: async () => opts.exceptions ?? [] },
    termActivity: { findMany: vi.fn(async () => []) },
    session: { findMany: vi.fn(async () => []) },
    calendarSlot: { findMany: async () => [], deleteMany: vi.fn(), createMany: vi.fn(), update: vi.fn() },
  };
  return { tx, db: { $transaction: async (fn: any) => fn(tx) }, input: { instructorId: "i", termId: "t", meetingPatterns: [{ ...lecture, daysOfWeek: ["monday", "wednesday"] }] }, lecture, lab };
}

it("previews what a teaching-day swap gains and skips under the edited patterns", async () => {
  const f = fixture();
  const preview = await previewTermCalendar(f.db, f.input);
  expect(preview.scheduleEffects).toEqual([
    expect.objectContaining({ date: "2027-02-16", actualWeekday: 2, effectiveWeekday: 1, label: "Monday schedule", meets: ["Lecture"], gained: ["Lecture"], skipped: ["Lab"], blockedBy: null }),
  ]);
  // The unedited Lab pattern is merged in, so the swap skips its usual Tuesday meeting.
  expect(preview.calendarSlotCandidates.find(c => c.date === "2027-02-16")?.meetingRoleLabels).toEqual(["Lecture"]);
});

it("keeps the same preview token whether or not schedule effects are shown, and applies only the edited type", async () => {
  const f = fixture();
  const preview = await previewTermCalendar(f.db, f.input);
  await applyTermCalendar(f.db, { ...f.input, previewToken: preview.previewToken, expectedCurrentCalendarSlotCount: 0 });
  expect(f.tx.termMeetingPattern.deleteMany).toHaveBeenCalledWith({ where: { termId: "t", activityTypeVersionId: { in: ["lecture"] } } });
  expect(f.tx.termMeetingPattern.createMany.mock.calls[0][0].data).toHaveLength(1);
});

it("shows a course cancellation on a swap date as no meetings and names the exception", async () => {
  const f = fixture({ exceptions: [{ id: "x1", action: "cancel", targetDate: new Date("2027-02-16"), startsAt: null, calendarSlotId: null, label: "Instructor away", reason: null }] });
  const preview = await previewTermCalendar(f.db, f.input);
  expect(preview.scheduleEffects).toEqual([
    expect.objectContaining({ date: "2027-02-16", blockedBy: "Instructor away, a course exception" }),
  ]);
  expect(preview.calendarSlotCandidates.find(c => c.date === "2027-02-16")?.slotType).toBe("break_day");
});

it("rejects a stale preview after a same-type edit with the same dates and a different time", async () => {
  const f = fixture();
  const at = (start: string) => ({ ...f.input, meetingPatterns: [{ ...f.lecture, startTimeLocal: start }] });
  const first = await previewTermCalendar(f.db, at("10:00"));
  const second = await previewTermCalendar(f.db, at("11:00"));
  expect(first.calendarSlotCandidates).toEqual(second.calendarSlotCandidates);
  await applyTermCalendar(f.db, { ...at("11:00"), previewToken: second.previewToken, expectedCurrentCalendarSlotCount: 0 });
  await expect(applyTermCalendar(f.db, { ...at("10:00"), previewToken: first.previewToken, expectedCurrentCalendarSlotCount: 0 })).rejects.toThrow(/Preview token mismatch/);
  const stored = await f.tx.termMeetingPattern.findMany();
  expect(stored.filter((p: any) => p.activityTypeVersionId === "lecture").map((p: any) => p.startTimeLocal)).toEqual(["11:00"]);
});

it("locks the Term row before an apply re-reads the stored patterns", async () => {
  const f = fixture();
  const preview = await previewTermCalendar(f.db, f.input);
  await applyTermCalendar(f.db, { ...f.input, previewToken: preview.previewToken, expectedCurrentCalendarSlotCount: 0 });
  expect(f.tx.$queryRaw).toHaveBeenCalledTimes(1);
});

it("refuses a fresh preview whose expected pattern IDs are not the saved ones, and accepts the saved set or none", async () => {
  const f = fixture();
  await expect(previewTermCalendar(f.db, { ...f.input, expectedPatternIds: ["s0"] })).rejects.toThrow(/saved meeting windows changed/);
  await expect(previewTermCalendar(f.db, { ...f.input, expectedPatternIds: ["s0", "gone"] })).rejects.toThrow(/saved meeting windows changed/);
  await expect(previewTermCalendar(f.db, { ...f.input, expectedPatternIds: ["s1", "s0"] })).resolves.toMatchObject({ kind: "preview" });
  await expect(previewTermCalendar(f.db, f.input)).resolves.toMatchObject({ kind: "preview" });
  // After an apply replaces the Lecture pattern with a new ID, the old list is stale.
  const preview = await previewTermCalendar(f.db, f.input);
  await applyTermCalendar(f.db, { ...f.input, previewToken: preview.previewToken, expectedCurrentCalendarSlotCount: 0 });
  await expect(previewTermCalendar(f.db, { ...f.input, expectedPatternIds: ["s0", "s1"] })).rejects.toThrow(/saved meeting windows changed/);
});

it("reports a course Add on a swap date with its final label instead of the pattern text", async () => {
  const f = fixture({ exceptions: [{ id: "x2", action: "add", targetDate: new Date("2027-02-16"), startsAt: null, calendarSlotId: null, label: "Makeup Lab", reason: null, activityTypeVersionId: "lab" }] });
  const preview = await previewTermCalendar(f.db, f.input);
  expect(preview.scheduleEffects[0]).toMatchObject({ blockedBy: null, courseOverride: { action: "add", label: "Makeup Lab", movedTo: null } });
});

it("reports a course Replace on a swap date, and a Replace that moved the swap date's meeting away", async () => {
  const f = fixture({ exceptions: [{ id: "x3", action: "replace", targetDate: new Date("2027-02-16"), startsAt: null, calendarSlotId: null, label: "Review session", reason: null }] });
  expect((await previewTermCalendar(f.db, f.input)).scheduleEffects[0].courseOverride).toEqual({ action: "replace", label: "Review session", movedTo: null });

  const g = fixture({ exceptions: [{ id: "x4", action: "replace", targetDate: new Date("2027-02-18"), startsAt: null, calendarSlotId: "slot-swap", label: "Moved lab", reason: null }] });
  g.tx.calendarSlot.findMany = async () => [{ id: "slot-swap", date: new Date("2027-02-16") }];
  expect((await previewTermCalendar(g.db, g.input)).scheduleEffects[0].courseOverride).toEqual({ action: "replace", label: "Moved lab", movedTo: "2027-02-18" });
});

it("uses the final label when a Modify follows an Add on a swap date", async () => {
  const targetDate = new Date("2027-02-16");
  const f = fixture({ exceptions: [
    { id: "x5", action: "add", targetDate, startsAt: null, calendarSlotId: null, label: "Makeup Lab", reason: null, activityTypeVersionId: "lab" },
    { id: "x6", action: "modify", targetDate, startsAt: null, calendarSlotId: null, label: "Makeup Lab (room 2)", reason: null },
  ] });
  const preview = await previewTermCalendar(f.db, f.input);
  expect(preview.scheduleEffects[0].courseOverride).toEqual({
    action: "add", label: "Makeup Lab (room 2)", movedTo: null,
  });
});

it("leaves ordinary swaps without an override", async () => {
  const preview = await previewTermCalendar(fixture().db, fixture().input);
  expect(preview.scheduleEffects[0].courseOverride).toBeNull();
});
