// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { isValidTimeZone } from "@/lib/time-zone";
import type { ActivityTypeDto, ActivityTypeVersionDto } from "@/lib/redesign-contract";
import { meetingTypeOptions } from "./CourseWorkspacePage";
import MeetingPatternFields, {
  buildMeetingPatterns,
  emptyPatternRow,
  patternsComplete,
  type MeetingPatternRows,
} from "./MeetingPatternFields";

const TYPES = [{ activityTypeVersionId: "lec-v1", label: "Lecture" }];

describe("meeting pattern rows", () => {
  it("rejects a row with times but no day, and a row with a day but no times", () => {
    expect(patternsComplete(TYPES, { "lec-v1": { days: [], start: "09:00", end: "10:00" } })).toBe(false);
    expect(patternsComplete(TYPES, { "lec-v1": { days: ["Mon"], start: "", end: "" } })).toBe(false);
    expect(patternsComplete(TYPES, { "lec-v1": { days: ["Mon"], start: "10:00", end: "09:00" } })).toBe(false);
    expect(patternsComplete(TYPES, { "lec-v1": { days: ["Mon"], start: "09:00", end: "10:00" } })).toBe(true);
  });

  it("never builds a pattern from a partial row", () => {
    expect(buildMeetingPatterns(TYPES, { "lec-v1": { days: [], start: "09:00", end: "10:00" } }, "UTC")).toEqual([]);
    expect(buildMeetingPatterns(TYPES, { "lec-v1": { days: ["Sat", "Sun"], start: "09:00", end: "10:00" } }, "UTC")[0]).toMatchObject({
      daysOfWeek: ["saturday", "sunday"],
    });
  });

  it("offers all seven weekdays and clears a started row", () => {
    function Harness() {
      const [rows, setRows] = useState<MeetingPatternRows>({ "lec-v1": { days: ["Sun"], start: "09:00", end: "10:00" } });
      return <MeetingPatternFields types={TYPES} rows={rows} timeZone="America/New_York" onChange={setRows} />;
    }
    render(<Harness />);
    for (const day of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      expect(screen.getByLabelText(`Lecture ${day}`)).toBeInTheDocument();
    }
    expect(screen.getByLabelText("Lecture Sun")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Clear Lecture meeting pattern" }));
    expect(screen.getByLabelText("Lecture Sun")).not.toBeChecked();
    expect(screen.getByLabelText("Lecture start time")).toHaveValue("");
    expect(screen.queryByRole("button", { name: /Clear Lecture/ })).toBeNull();
  });

  it("flags a half-entered row", () => {
    render(<MeetingPatternFields types={TYPES} rows={{ "lec-v1": { ...emptyPatternRow(), start: "09:00" } }} timeZone="UTC" onChange={() => {}} />);
    expect(screen.getByText(/Choose at least one day for these times, or clear this row/)).toBeInTheDocument();
  });
});

describe("time zone names", () => {
  it("accepts named zones with digits and rejects numeric offsets", () => {
    for (const zone of ["Etc/GMT+5", "Etc/GMT-14", "EST5EDT", "America/Port-au-Prince", "America/Argentina/Buenos_Aires", "UTC"]) {
      expect(isValidTimeZone(zone), zone).toBe(true);
    }
    for (const zone of ["+05:00", "-0500", "+05", "UTC+5", "05:00", ""]) {
      expect(isValidTimeZone(zone), zone).toBe(false);
    }
  });
});

describe("meeting type choices for a course", () => {
  const type = (id: string, current: string, family: ActivityTypeDto["behaviorFamily"] = "meeting"): ActivityTypeDto =>
    ({ id, behaviorFamily: family, currentVersionId: current, archivedAt: null } as ActivityTypeDto);
  const version = (id: string, typeId: string, revision: number, label: string): ActivityTypeVersionDto =>
    ({ id, activityTypeId: typeId, revision, label, description: null, changeSummary: null, publishedAt: null });

  it("offers only enabled versions, including a pinned older one, and not an unenabled current one", () => {
    const versions = new Map([["t1", [version("t1-v1", "t1", 1, "Lecture"), version("t1-v2", "t1", 2, "Class meeting")]]]);
    const pinnedOlder = meetingTypeOptions([type("t1", "t1-v2")], versions, new Set(["t1-v1"]));
    expect(pinnedOlder).toEqual([{ activityTypeVersionId: "t1-v1", label: "Lecture" }]);
    const both = meetingTypeOptions([type("t1", "t1-v2")], versions, new Set(["t1-v1", "t1-v2"]));
    expect(both.map((option) => option.choiceLabel)).toEqual(["Class meeting (revision 2, current)", "Lecture (revision 1)"]);
    expect(both.map((option) => option.label)).toEqual(["Class meeting", "Lecture"]);
    expect(meetingTypeOptions([type("t1", "t1-v2")], versions, new Set())).toEqual([]);
  });

  it("skips non-meeting and archived types", () => {
    const versions = new Map([["t2", [version("t2-v1", "t2", 1, "Quiz")]], ["t3", [version("t3-v1", "t3", 1, "Old")]]]);
    const archived = { ...type("t3", "t3-v1"), archivedAt: "2026-01-01T00:00:00.000Z" } as ActivityTypeDto;
    expect(meetingTypeOptions([type("t2", "t2-v1", "assessment"), archived], versions, new Set(["t2-v1", "t3-v1"]))).toEqual([]);
  });

  it("shows a focus ring on the weekday pill when its checkbox has focus", () => {
    render(<MeetingPatternFields types={[{ activityTypeVersionId: "t", label: "Lecture" }]} rows={{}} timeZone="UTC" onChange={() => {}} />);
    expect(screen.getByLabelText("Lecture Mon").closest("label")?.className).toContain("focus-within:outline");
  });
});
