import { describe, expect, it } from "vitest";
import { resolveSessionMeetingRole } from "./calendar-materialization-service";

const roles = [
  { roleKey: "mon-lecture", label: "Monday lecture", sessionType: "lecture" as const, days: [1] },
  { roleKey: "tue-lecture", label: "Tuesday lecture", sessionType: "lecture" as const, days: [2] },
];
// 2027-02-16 is a Tuesday.
const tuesday = new Date("2027-02-16T00:00:00Z");

describe("resolveSessionMeetingRole on a teaching-day swap date", () => {
  it("keeps the civil weekday when the source gives no effective weekday", () => {
    expect(resolveSessionMeetingRole(roles, { sessionType: "lecture", date: tuesday })).toBe("tue-lecture");
  });

  it("uses the weekday the swapped date followed", () => {
    expect(resolveSessionMeetingRole(roles, { sessionType: "lecture", date: tuesday, effectiveWeekday: 1 })).toBe("mon-lecture");
  });

  it("falls back to the first role of the type when no role meets on that weekday", () => {
    expect(resolveSessionMeetingRole(roles, { sessionType: "lecture", date: tuesday, effectiveWeekday: 5 })).toBe("mon-lecture");
  });
});
