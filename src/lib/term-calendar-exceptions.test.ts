import { expect, it } from "vitest";
import { createMeetingRevisionDetail, createTermActivity, createTermActivityRevision, createTermCalendarException } from "./redesign-fixtures";
import { isTermMeetingCancelled } from "./term-calendar-exceptions";
import { buildTermWorkspaceModel } from "./term-calendar";

const date = "2025-03-17";
const activity = createTermActivity({ deliveredRevisionId: null });
const revision = createTermActivityRevision({ detail: createMeetingRevisionDetail({
  startsAt: `${date}T14:00:00Z`, endsAt: `${date}T15:00:00Z`,
}) });
const exception = createTermCalendarException({
  targetDate: date, activityTypeVersionId: activity.activityTypeVersionId,
  provenance: { termCalendarExceptionPreview: { version: 1, baseSlots: {}, timeZone: "UTC" } },
});

it.each(["canceled", "CANCELLED"])("recognizes %s in the effective meeting record", (status) => {
  const cancelled = { ...revision, detail: createMeetingRevisionDetail({ status }) };
  expect(isTermMeetingCancelled(activity, cancelled)).toBe(true);
  expect(isTermMeetingCancelled({ ...activity, lifecycleState: status }, revision)).toBe(true);
});

it("only applies a matched cancellation to a meeting without recorded delivery", () => {
  const delivered = { ...revision, detail: createMeetingRevisionDetail({ status: "delivered", startsAt: `${date}T14:00:00Z` }) };
  const project = (rule: typeof exception, planned = revision, delivery: typeof revision | null = null) =>
    buildTermWorkspaceModel({
      term: { startDate: date, endDate: date },
      today: date, timeZone: "UTC", calendarSlots: [], exceptions: [rule],
      termActivities: [activity],
      revisionsByTermActivityId: { [activity.id]: { planned, delivered: delivery } },
    }).meetings[0].state;
  expect(project(exception)).toBe("cancelled");
  expect(project(exception, revision, revision)).toBe("delivered");
  expect(project(exception, delivered)).toBe("delivered");
  expect(project({ ...exception, provenance: null })).toBe("planned");
  expect(project({ ...exception, action: "replace" })).toBe("planned");
});
