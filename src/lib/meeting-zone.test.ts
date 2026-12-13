import { describe, expect, it } from "vitest";
import { resolveMeetingZone, type ZonePattern } from "./meeting-zone";

const LA = "America/Los_Angeles";
const NY = "America/New_York";

function pattern(id: string, overrides: Partial<ZonePattern> = {}): ZonePattern {
  return { id, typeKey: "lecture", daysOfWeek: ["tuesday", "thursday"], startsOn: "2026-02-02", endsOn: "2026-02-27", timeZone: LA, ...overrides };
}

const early = pattern("a");
const late = pattern("b", { daysOfWeek: ["monday", "wednesday"], startsOn: "2026-03-02", endsOn: "2026-03-31", timeZone: NY });
const termTimeZone = "Europe/London";

describe("resolveMeetingZone", () => {
  it("reads a near-midnight instant in the pattern whose weekday and range fit its local date", () => {
    // 06:30Z is Tuesday 22:30 in Los Angeles but Wednesday 01:30 in New York.
    const resolved = resolveMeetingZone({ typeKey: "lecture", patterns: [late, early], termTimeZone, startsAt: "2026-02-04T06:30:00Z" });
    expect(resolved).toEqual({ timeZone: LA, date: "2026-02-03", source: "pattern" });
  });

  it("prefers the pattern that gives the stored date when an instant fits two zones", () => {
    // 2027-02-17T03:30Z: Tuesday 22:30 in New York (a swap day that follows Monday), Wednesday in Auckland.
    const auckland = pattern("a", { daysOfWeek: ["wednesday"], startsOn: "2027-02-07", endsOn: "2027-03-12", timeZone: "Pacific/Auckland" });
    const newYork = pattern("b", { daysOfWeek: ["monday"], startsOn: "2027-02-08", endsOn: "2027-03-12", timeZone: NY });
    const base = { typeKey: "lecture", patterns: [newYork, auckland], termTimeZone, startsAt: "2027-02-17T03:30:00Z", effectiveWeekdays: new Map([["2027-02-16", 0]]) };
    expect(resolveMeetingZone(base)).toEqual({ timeZone: "Pacific/Auckland", date: "2027-02-17", source: "pattern" });
    expect(resolveMeetingZone({ ...base, preferDate: "2027-02-16" })).toEqual({ timeZone: NY, date: "2027-02-16", source: "pattern" });
    // A preference no fitting pattern gives changes nothing.
    expect(resolveMeetingZone({ ...base, preferDate: "2027-02-20" })).toEqual(resolveMeetingZone(base));
  });

  it("uses the pattern whose date range holds the date when zones differ by range", () => {
    // Monday 22:30 in New York is Tuesday 03:30Z. The earlier Los Angeles range has ended.
    const resolved = resolveMeetingZone({ typeKey: "lecture", patterns: [early, late], termTimeZone, startsAt: "2026-03-03T03:30:00Z" });
    expect(resolved).toEqual({ timeZone: NY, date: "2026-03-02", source: "pattern" });
  });

  it("falls back to the first pattern of the type when no pattern fits", () => {
    // Tuesday 23:30 in New York is not a Monday or Wednesday; it is outside the Los Angeles range too.
    const resolved = resolveMeetingZone({ typeKey: "lecture", patterns: [early, late], termTimeZone, startsAt: "2026-03-04T04:30:00Z" });
    expect(resolved).toEqual({ timeZone: LA, date: "2026-03-03", source: "type_fallback" });
  });

  it("falls back to the Term zone for a type with no pattern, or no type", () => {
    expect(resolveMeetingZone({ typeKey: "lab", patterns: [early], termTimeZone, startsAt: "2026-02-04T06:30:00Z" })).toEqual({ timeZone: termTimeZone, date: "2026-02-04", source: "term_fallback" });
    expect(resolveMeetingZone({ typeKey: null, patterns: [early], termTimeZone, date: "2026-02-03" })).toEqual({ timeZone: termTimeZone, date: "2026-02-03", source: "term_fallback" });
  });

  it("resolves a date-only meeting by weekday and range", () => {
    expect(resolveMeetingZone({ typeKey: "lecture", patterns: [early, late], termTimeZone, date: "2026-03-04" })).toMatchObject({ timeZone: NY, source: "pattern" });
  });
});
