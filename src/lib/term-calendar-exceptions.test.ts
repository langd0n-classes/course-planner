import { expect, it } from "vitest";
import { createMeetingRevisionDetail, createTermActivity, createTermActivityRevision, createTermCalendarException } from "./redesign-fixtures";
import { isTermMeetingCancelled } from "./term-calendar-exceptions";

const activity = createTermActivity();
const revision = createTermActivityRevision({ detail: createMeetingRevisionDetail({ status: "scheduled" }) });
const exception = createTermCalendarException({
  provenance: { termCalendarExceptionPreview: { version: 1, baseSlots: {}, timeZone: "UTC" } },
});

it.each(["canceled", "CANCELLED"])("recognizes %s in the effective meeting record", (status) => {
  const cancelled = { ...revision, detail: createMeetingRevisionDetail({ status }) };
  expect(isTermMeetingCancelled(activity, cancelled)).toBe(true);
  expect(isTermMeetingCancelled({ ...activity, lifecycleState: status }, revision)).toBe(true);
});

it("only applies a matched cancellation to a meeting without recorded delivery", () => {
  expect(isTermMeetingCancelled(activity, revision, { exception, delivered: false })).toBe(true);
  expect(isTermMeetingCancelled(activity, revision, { exception, delivered: true })).toBe(false);
  expect(isTermMeetingCancelled(activity, revision, { exception: { ...exception, provenance: null }, delivered: false })).toBe(false);
  expect(isTermMeetingCancelled(activity, revision, { exception: { ...exception, action: "replace" }, delivered: false })).toBe(false);
  const delivered = { ...revision, detail: createMeetingRevisionDetail({ status: "delivered" }) };
  expect(isTermMeetingCancelled(activity, delivered, { exception, delivered: false })).toBe(false);
});
