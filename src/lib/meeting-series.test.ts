import { describe, expect, it } from "vitest";
import { formatSeriesLabel, planSeriesNumbers, type SeriesMeetingInput } from "./meeting-series";

function meeting(id: string, overrides: Partial<SeriesMeetingInput> = {}): SeriesMeetingInput {
  return {
    id, seriesKey: "lecture", seriesNumber: null, archived: false,
    sortInstant: "2026-02-03T15:00:00.000Z", moduleSequence: 1, moduleOrdinal: 1, ...overrides,
  };
}
const numbers = (inputs: SeriesMeetingInput[]) =>
  Object.fromEntries([...planSeriesNumbers(inputs)].map(([id, entry]) => [id, entry.number]));

describe("planSeriesNumbers", () => {
  it("numbers an unnumbered series in time order, not module order", () => {
    expect(numbers([
      meeting("late", { sortInstant: "2026-02-10T15:00:00.000Z", moduleSequence: 1 }),
      meeting("early", { sortInstant: "2026-02-03T15:00:00.000Z", moduleSequence: 2 }),
    ])).toEqual({ early: 1, late: 2 });
  });

  it("is deterministic when times tie: module sequence, module ordinal, then id", () => {
    const tied = { sortInstant: "2026-02-03T15:00:00.000Z" };
    const inputs = [
      meeting("c", { ...tied, moduleSequence: 2, moduleOrdinal: 1 }),
      meeting("b", { ...tied, moduleSequence: 1, moduleOrdinal: 2 }),
      meeting("a2", { ...tied, moduleSequence: 1, moduleOrdinal: 1 }),
      meeting("a1", { ...tied, moduleSequence: 1, moduleOrdinal: 1 }),
    ];
    const expected = { a1: 1, a2: 2, b: 3, c: 4 };
    expect(numbers(inputs)).toEqual(expected);
    expect(numbers([...inputs].reverse())).toEqual(expected);
  });

  it("puts undated meetings after dated ones", () => {
    expect(numbers([
      meeting("undated", { sortInstant: null }),
      meeting("dated", { sortInstant: "2027-01-01T00:00:00.000Z" }),
    ])).toEqual({ dated: 1, undated: 2 });
  });

  it("keeps stored numbers and continues after the highest, including a gap left by an archived meeting", () => {
    const plan = planSeriesNumbers([
      meeting("kept", { seriesNumber: 5, sortInstant: "2026-03-01T15:00:00.000Z" }),
      meeting("archived", { seriesNumber: 9, archived: true }),
      meeting("new", { sortInstant: "2026-02-01T15:00:00.000Z" }),
    ]);
    expect(plan.get("kept")).toEqual({ number: 5, tentative: false });
    expect(plan.get("archived")).toEqual({ number: 9, tentative: false });
    expect(plan.get("new")).toEqual({ number: 10, tentative: true });
  });

  it("does not number an archived meeting that has no number", () => {
    expect(planSeriesNumbers([meeting("gone", { archived: true })]).has("gone")).toBe(false);
  });

  it("numbers separate series independently", () => {
    expect(numbers([
      meeting("l1", { seriesKey: "lecture" }),
      meeting("b1", { seriesKey: "lab" }),
      meeting("l2", { seriesKey: "lecture", sortInstant: "2026-02-05T15:00:00.000Z" }),
      meeting("d1", { seriesKey: "discussion" }),
    ])).toEqual({ l1: 1, l2: 2, b1: 1, d1: 1 });
  });

  it("repeats the same result for the same input", () => {
    const inputs = [meeting("a"), meeting("b", { sortInstant: "2026-02-04T15:00:00.000Z" })];
    expect(numbers(inputs)).toEqual(numbers(inputs));
  });
});

describe("formatSeriesLabel", () => {
  it("pads the number and leaves a numberless meeting with its type label", () => {
    expect(formatSeriesLabel("Lec", 7)).toBe("Lec 07");
    expect(formatSeriesLabel("Lec", 12)).toBe("Lec 12");
    expect(formatSeriesLabel("Lec", null)).toBe("Lec");
  });
});
