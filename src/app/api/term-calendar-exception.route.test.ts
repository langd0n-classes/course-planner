import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { findAuthenticatedInstructor } from "@/lib/redesign-auth";
import { ConcurrencyConflictError } from "@/services/redesign/errors";
import { applyTermCalendarException, previewTermCalendarException } from "@/services/redesign/term-calendar-exception-service";
import { POST as apply } from "./terms/[id]/calendar-exceptions/apply/route";
import { POST as preview } from "./terms/[id]/calendar-exceptions/preview/route";

vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/redesign-auth", () => ({ findAuthenticatedInstructor: vi.fn() }));
vi.mock("@/services/redesign/term-calendar-exception-service", () => ({
  applyTermCalendarException: vi.fn(), previewTermCalendarException: vi.fn(),
}));

const change = {
  operation: "delete",
  exceptionId: "00000000-0000-4000-8000-000000000001",
};
const state = { expectedState: "a".repeat(64), previewToken: "b".repeat(64) };
const params = { params: Promise.resolve({ id: "term-1" }) };

function request(body: unknown) {
  return new NextRequest("http://localhost/api/terms/term-1/calendar-exceptions", {
    method: "POST", body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(findAuthenticatedInstructor).mockResolvedValue({ id: "instructor-1", email: "alice@example.edu", name: "Alice" });
});

it("previews as a lookup-only authenticated instructor", async () => {
  const result = { ...state, classDays: [], meetings: [], deliveredMeetings: [], milestones: [], pastDates: [], affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] } };
  vi.mocked(previewTermCalendarException).mockResolvedValue(result);
  const response = await preview(request({ change, timeZone: "Pacific/Honolulu" }), params);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(result);
  expect(previewTermCalendarException).toHaveBeenCalledWith(expect.anything(), {
    termId: "term-1", instructorId: "instructor-1", change,
  });
  expect(applyTermCalendarException).not.toHaveBeenCalled();
});

it("requires the preview token and expected state and returns conflicts as 409", async () => {
  expect((await apply(request({ change }), params)).status).toBe(400);
  expect(applyTermCalendarException).not.toHaveBeenCalled();
  vi.mocked(applyTermCalendarException).mockRejectedValue(new ConcurrencyConflictError("The schedule changed"));
  const input = { ...state, change, confirmPast: true };
  expect((await apply(request({ ...input, timeZone: "Pacific/Honolulu" }), params)).status).toBe(409);
  expect(applyTermCalendarException).toHaveBeenCalledWith(expect.anything(), {
    termId: "term-1", instructorId: "instructor-1", ...input,
  });
});

it("reserves exception schedule metadata for the preview service", async () => {
  const response = await preview(request({ change: {
    operation: "create", fields: {
      action: "cancel", targetDate: "2027-06-15",
      provenance: { termCalendarExceptionPreview: { version: 1, baseSlots: {}, timeZone: "UTC" } },
    },
  } }), params);
  expect(response.status).toBe(400);
  expect(previewTermCalendarException).not.toHaveBeenCalled();
});
