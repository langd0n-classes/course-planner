import { describe, expect, it } from "vitest";
import { instantToZonedInput, readZonedInput, zonedInputToInstant, zoneLabel } from "./zoned-time";

const NY = "America/New_York";

describe("zoned datetime-local values", () => {
  it("reads an instant on the Term clock, not the machine clock", () => {
    expect(instantToZonedInput("2027-01-12T15:00:00.000Z", NY)).toBe("2027-01-12T10:00");
    expect(instantToZonedInput("2027-07-12T14:00:00.000Z", NY)).toBe("2027-07-12T10:00");
    expect(instantToZonedInput("2027-01-12T15:00:00.000Z", "Asia/Tokyo")).toBe("2027-01-13T00:00");
  });

  it("round-trips ordinary times exactly, across zones", () => {
    for (const zone of [NY, "UTC", "Asia/Kolkata", "Australia/Lord_Howe", "Pacific/Auckland"]) {
      for (const instant of ["2027-01-12T15:00:00.000Z", "2027-06-12T13:30:00.000Z", "2027-10-31T23:15:00.000Z"]) {
        expect(zonedInputToInstant(instantToZonedInput(instant, zone), zone), `${zone} ${instant}`).toBe(instant);
      }
    }
  });

  it("rejects a time the spring-forward change skips", () => {
    expect(zonedInputToInstant("2027-03-14T02:30", NY)).toBeNull();
    expect(zonedInputToInstant("2027-03-14T03:30", NY)).toBe("2027-03-14T07:30:00.000Z");
    expect(zonedInputToInstant("2027-03-14T01:59", NY)).toBe("2027-03-14T06:59:00.000Z");
  });

  it("takes the first occurrence of a repeated fall-back time and keeps an unchanged second one", () => {
    expect(zonedInputToInstant("2027-11-07T01:30", NY)).toBe("2027-11-07T05:30:00.000Z");
    const second = "2027-11-07T06:30:00.000Z";
    expect(instantToZonedInput(second, NY)).toBe("2027-11-07T01:30");
    expect(readZonedInput("2027-11-07T01:30", second, NY)).toBe(second);
    expect(readZonedInput("2027-11-07T01:45", second, NY)).toBe("2027-11-07T05:45:00.000Z");
  });

  it("rejects text that is not a date and time", () => {
    expect(zonedInputToInstant("", NY)).toBeNull();
    expect(zonedInputToInstant("2027-02-30T10:00", NY)).toBeNull();
    expect(zonedInputToInstant("2027-01-12", NY)).toBeNull();
  });

  it("names the zone beside the time", () => {
    expect(zoneLabel(NY, "2027-01-12T15:00:00.000Z")).toBe("America/New York (EST)");
    expect(zoneLabel(NY, "2027-07-12T14:00:00.000Z")).toBe("America/New York (EDT)");
  });
});
