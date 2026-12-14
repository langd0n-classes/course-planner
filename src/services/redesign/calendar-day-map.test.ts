import { describe, expect, it } from "vitest";
import {
  buildBaseCalendar,
  describeSwapEffects,
  type DayMapEvent,
  type DayMapPattern,
} from "./calendar-day-map";

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const range = { startDate: d("2027-02-08"), endDate: d("2027-02-26") };

// 2027-02-15 is a Monday (holiday); Tuesday 2027-02-16 follows Monday's schedule.
const events: DayMapEvent[] = [
  { id: "hol", eventType: "holiday", startsOn: d("2027-02-15"), endsOn: d("2027-02-15"), label: "Presidents Day" },
  { id: "swap", eventType: "teaching_day_swap", startsOn: d("2027-02-16"), endsOn: d("2027-02-16"), label: "Monday schedule", effectiveWeekday: 1 },
];

function pattern(label: string, day: string): DayMapPattern {
  return {
    activityTypeVersionId: `type-${label}`,
    label,
    daysOfWeek: [day],
    startsOn: "2027-02-08",
    endsOn: "2027-02-26",
  };
}

const mondayCourse = pattern("Monday course", "monday");
const tuesdayCourse = pattern("Tuesday course", "tuesday");

function classDays(patterns: DayMapPattern[]) {
  const { dayMap } = buildBaseCalendar({ ...range, events, periods: [], patterns });
  return [...dayMap.values()].filter((slot) => slot.slotType === "class_day").map((slot) => slot.date);
}

describe("teaching-day swaps in shared calendar matching", () => {
  it("schedules the Monday course and skips the Tuesday course when Tuesday follows Monday", () => {
    expect(classDays([mondayCourse])).toEqual(["2027-02-08", "2027-02-16", "2027-02-22"]);
    expect(classDays([tuesdayCourse])).toEqual(["2027-02-09", "2027-02-23"]);
  });

  it("keeps the actual date on the slot and records the swap as provenance", () => {
    const { dayMap } = buildBaseCalendar({ ...range, events, periods: [], patterns: [mondayCourse] });
    const swapped = dayMap.get("2027-02-16");
    expect(swapped).toMatchObject({
      date: "2027-02-16",
      slotType: "class_day",
      academicCalendarEventId: "swap",
      label: "Monday course class day (follows monday schedule)",
    });
    expect(swapped?.provenance).toContainEqual(
      expect.objectContaining({ referenceId: "swap", detail: expect.stringContaining("teaching_day_swap") }),
    );
  });

  it("leaves a holiday as a holiday and reports the blocked Monday meeting", () => {
    const { dayMap, conflicts } = buildBaseCalendar({ ...range, events, periods: [], patterns: [mondayCourse] });
    expect(dayMap.get("2027-02-15")?.slotType).toBe("holiday");
    expect(conflicts).toContainEqual(expect.objectContaining({ code: "meeting_day_blocked", date: "2027-02-15" }));
  });

  it("describes what each course gains or skips on a swap date", () => {
    const { swaps } = buildBaseCalendar({ ...range, events, periods: [], patterns: [] });
    const effects = describeSwapEffects(swaps, [mondayCourse, tuesdayCourse], new Map());
    expect(effects).toEqual([
      expect.objectContaining({
        date: "2027-02-16",
        actualWeekday: 2,
        effectiveWeekday: 1,
        gained: ["Monday course"],
        skipped: ["Tuesday course"],
        meets: ["Monday course"],
      }),
    ]);
  });

  it("matches dates the same way with no swaps", () => {
    const { dayMap } = buildBaseCalendar({ ...range, events: [], periods: [], patterns: [mondayCourse] });
    expect([...dayMap.keys()]).toEqual(["2027-02-08", "2027-02-15", "2027-02-22"]);
  });

  it("flags two swaps that disagree on one date", () => {
    const { conflicts } = buildBaseCalendar({
      ...range,
      periods: [],
      patterns: [],
      events: [
        ...events,
        { id: "swap2", eventType: "teaching_day_swap", startsOn: d("2027-02-16"), endsOn: d("2027-02-16"), label: "Friday", effectiveWeekday: 5 },
      ],
    });
    expect(conflicts).toContainEqual(expect.objectContaining({ code: "teaching_day_swap_conflict", date: "2027-02-16" }));
  });
});
