import { describe, expect, it } from "vitest";
import {
  createCourseworkRevisionDetail,
  createMeetingRevisionDetail,
  createTermActivity,
  createTermActivityMilestone,
  createTermActivityRevision,
} from "@/lib/redesign-fixtures";
import { buildTermCalendarModel, type TermCalendarInput } from "./term-calendar";
import { buildTermWorkload } from "./term-workload";

const effort = (minMinutes: number, maxMinutes = minMinutes) => ({ minMinutes, maxMinutes });
const instant = (day: number) => `2026-02-${String(day).padStart(2, "0")}T15:00:00Z`;

function work(id: string, start: number | null, end: number | null, estimate: ReturnType<typeof effort> | null = effort(60, 90)) {
  const activity = createTermActivity({ id });
  const planned = createTermActivityRevision({
    termActivityId: id, title: id, detail: createCourseworkRevisionDetail(), effectiveEffort: estimate,
    milestones: [
      ...(start === null ? [] : [createTermActivityMilestone({ role: "release", occursAt: instant(start) })]),
      ...(end === null ? [] : [createTermActivityMilestone({ role: "due", occursAt: instant(end) })]),
    ],
  });
  return { activity, planned, delivered: null as typeof planned | null };
}

function meeting(id: string, endsAt: string | null, status = "scheduled") {
  const activity = createTermActivity({ id });
  const planned = createTermActivityRevision({
    termActivityId: id, title: id,
    detail: createMeetingRevisionDetail({ startsAt: instant(5), endsAt, status }),
  });
  return { activity, planned, delivered: null as typeof planned | null };
}

function workload(items: ReturnType<typeof work>[], dates = { start: "2026-02-02", end: "2026-02-15" }, slots: TermCalendarInput["calendarSlots"] = []) {
  const model = buildTermCalendarModel({
    today: "2026-02-01", timeZone: "UTC", termStart: dates.start, termEnd: dates.end,
    meetingPatterns: [], exceptions: [], calendarSlots: slots,
    termActivities: items.map(({ activity }) => activity),
    revisionsByTermActivityId: Object.fromEntries(items.map(({ activity, planned, delivered }) => [activity.id, { planned, delivered }])),
  });
  return buildTermWorkload(model, dates);
}

describe("Term workload", () => {
  it("assigns the entire estimate to a window inside one week", () => {
    const { weeks } = workload([work("Project", 3, 5)]);
    expect(weeks[0]).toMatchObject({ workEffort: effort(60, 90), total: effort(60, 90), openItems: [{ share: effort(60, 90) }] });
    expect(weeks[1].workEffort).toEqual(effort(0));
  });

  it("splits by inclusive days across two weeks, including the weekend", () => {
    const { weeks } = workload([work("Project", 6, 10)]);
    expect(weeks.map((week) => week.workEffort)).toEqual([effort(36, 54), effort(24, 36)]);
  });

  it("counts a one-day window even on Sunday", () => {
    expect(workload([work("Project", 8, 8)]).weeks[0].workEffort).toEqual(effort(60, 90));
  });

  it("marks shared days and identifies participants even when one has no size", () => {
    const { weeks } = workload([work("Project", 3, 5), work("Lab", 5, 6, null), work("Quiz", 8, 8)]);
    expect(weeks[0].hasOverlap).toBe(true);
    expect(weeks[0].overlappingItems.map(({ title }) => title)).toEqual(["Project", "Lab"]);
  });

  it("does not mark different days in the same week as overlapping", () => {
    expect(workload([work("Project", 3, 4), work("Lab", 5, 6)]).weeks[0].hasOverlap).toBe(false);
  });

  it("sums effective meeting durations and lists cancelled meetings separately", () => {
    const held = meeting("Held", "2026-02-05T16:00:00Z");
    held.delivered = { ...held.planned, detail: createMeetingRevisionDetail({ startsAt: instant(5), endsAt: "2026-02-05T16:30:00Z" }) };
    const week = workload([held, meeting("Cancelled", "2026-02-05T17:00:00Z", "canceled"), work("Project", 3, 5)]).weeks[0];
    expect(week.inClassMinutes).toBe(90);
    expect(week.total).toEqual(effort(150, 180));
    expect(week.cancelledDays).toEqual([expect.objectContaining({ title: "Cancelled" })]);
  });

  it("lists a meeting without an end time and excludes it from the total", () => {
    expect(workload([meeting("Open meeting", null)]).weeks[0]).toMatchObject({
      inClassMinutes: 0, meetingsWithoutDuration: [{ title: "Open meeting" }], total: effort(0),
    });
  });

  it("lists windowed work without an estimate and sized work without dates", () => {
    const { weeks, undatedItems } = workload([work("Unsized", 7, 10, null), work("Undated", null, null)]);
    expect(weeks.map((week) => week.notSized.map(({ title }) => title))).toEqual([["Unsized"], ["Unsized"]]);
    expect(weeks.every((week) => week.total.maxMinutes === 0 && !week.notDated.length)).toBe(true);
    expect(undatedItems.map(({ title }) => title)).toEqual(["Undated"]);
  });

  it("lists even an unsized due-only item in its due week as not dated", () => {
    const { weeks, undatedItems } = workload([work("Due only", null, 9, null)]);
    expect(weeks[0].notDated).toEqual([]);
    expect(weeks[1].notDated).toMatchObject([{ title: "Due only" }]);
    expect(weeks[1].total).toEqual(effort(0));
    expect(undatedItems).toEqual([]);
  });

  it("lists an unsized due-only item with an unset due date once for the Term", () => {
    const item = work("Undated quiz", null, null, null);
    item.planned.milestones = [createTermActivityMilestone({ role: "due", occursAt: null })];
    const { weeks, undatedItems } = workload([item]);
    expect(weeks.every((week) => !week.notDated.length)).toBe(true);
    expect(undatedItems).toMatchObject([{ title: "Undated quiz" }]);
  });

  it("keeps fractional shares when adding weekly effort", () => {
    const week = workload([work("A", 8, 10, effort(1, 4)), work("B", 8, 10, effort(1, 4))]).weeks[0];
    expect(week.openItems.map(({ share }) => share)).toEqual([effort(1 / 3, 4 / 3), effort(1 / 3, 4 / 3)]);
    expect(week.workEffort).toEqual(effort(2 / 3, 8 / 3));
  });

  it.each([
    { start: 1, end: 3, weekly: [effort(40, 60), effort(0)], outside: effort(20, 30) },
    { start: 14, end: 17, weekly: [effort(0), effort(30, 45)], outside: effort(30, 45) },
    { start: 16, end: 18, weekly: [effort(0), effort(0)], outside: effort(60, 90) },
    { start: 1, end: 16, weekly: [effort(26.25, 39.375), effort(26.25, 39.375)], outside: effort(7.5, 11.25) },
  ])("accounts for outside effort for a window from February $start to $end", ({ start, end, weekly, outside }) => {
    const result = workload([work("Project", start, end)]);
    expect(result.weeks.map((week) => week.total)).toEqual(weekly);
    expect(result).toMatchObject({
      outsideItems: [{ window: { title: "Project" }, share: outside }],
    });
    if (start > 15) {
      expect(result.weeks.flatMap(({ openItems }) => openItems)).toEqual([]);
      expect(result.undatedItems).toEqual([]);
    }
  });

  it("adds unrounded in-Term and outside shares to the full estimate", () => {
    const estimate = effort(1, 4);
    const { weeks, outsideItems } = workload(
      [work("Project", 6, 17, estimate)],
      { start: "2026-02-07", end: "2026-02-09" },
    );
    const outside = outsideItems[0].share;
    const inside = weeks.map(({ openItems }) => openItems[0].share!);

    expect(outside.minMinutes).toBeCloseTo(3 / 4);
    expect(outside.maxMinutes).toBeCloseTo(3);
    expect(inside.reduce((sum, share) => sum + share.minMinutes, outside.minMinutes)).toBeCloseTo(estimate.minMinutes);
    expect(inside.reduce((sum, share) => sum + share.maxMinutes, outside.maxMinutes)).toBeCloseTo(estimate.maxMinutes);
  });

  it("lists a zero-length meeting with meetings without a duration", () => {
    expect(workload([meeting("Zero-length meeting", instant(5))]).weeks[0]).toMatchObject({
      meetingsWithoutDuration: [{ title: "Zero-length meeting" }], total: effort(0),
    });
  });

  it("includes partial first and last weeks and counts only Term dates", () => {
    const { weeks } = workload([work("Project", 2, 15, effort(140))], { start: "2026-02-05", end: "2026-02-11" });
    expect(weeks.map((week) => [week.weekStart, week.workEffort])).toEqual([
      ["2026-02-02", effort(40)], ["2026-02-09", effort(30)],
    ]);
  });
});
