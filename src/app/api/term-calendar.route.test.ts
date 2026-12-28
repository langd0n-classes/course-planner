import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getAuthenticatedInstructor } from "@/lib/redesign-auth";
import { CalendarSlotRemovalError, ConcurrencyConflictError, DomainInvariantError, NotFoundError } from "@/services/redesign";

const prismaMock = {
  $transaction: vi.fn(),
};

const serviceMocks = vi.hoisted(() => ({
  previewTermCalendarWithAffects: vi.fn(),
  applyTermCalendar: vi.fn(),
  listTermCalendarExceptions: vi.fn(),
  listAcademicCalendarVersionsForInstructor: vi.fn(),
  createAcademicCalendarVersion: vi.fn(),
  getAcademicCalendarVersionForInstructor: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: prismaMock,
  prisma: prismaMock,
}));

vi.mock("@/lib/redesign-auth", () => ({
  getAuthenticatedInstructor: vi.fn(),
}));

vi.mock("@/services/redesign", async () => {
  const actual = await vi.importActual<typeof import("@/services/redesign")>("@/services/redesign");
  return {
    ...actual,
    ...serviceMocks,
  };
});

const authMock = vi.mocked(getAuthenticatedInstructor);

function instructor() {
  return { id: "10000000-0000-4000-8000-000000000001", email: "alice@example.edu", name: "Alice" };
}

describe("term calendar and academic calendar routes", () => {
  beforeEach(() => {
    authMock.mockReset();
    authMock.mockResolvedValue(instructor());
    Object.values(serviceMocks).forEach((mock) => mock.mockReset());
  });

  it("returns 401 when unauthenticated", async () => {
    authMock.mockResolvedValue(null);
    const { POST } = await import("./terms/[id]/calendar/preview/route");
    const response = await POST(
      new NextRequest("http://localhost/api/terms/term-1/calendar/preview", {
        method: "POST",
        body: JSON.stringify({ meetingPatterns: [] }),
      }),
      { params: Promise.resolve({ id: "term-1" }) },
    );
    expect(response.status).toBe(401);
  });

  it("returns 400 for invalid preview payloads", async () => {
    const { POST } = await import("./terms/[id]/calendar/preview/route");
    const response = await POST(
      new NextRequest("http://localhost/api/terms/term-1/calendar/preview", {
        method: "POST",
        body: JSON.stringify({ meetingPatterns: [{ activityTypeVersionId: "not-a-uuid" }] }),
      }),
      { params: Promise.resolve({ id: "term-1" }) },
    );
    expect(response.status).toBe(400);
  });

  it("passes the expected pattern IDs to the service and maps a stale list to 409", async () => {
    const { ConcurrencyConflictError } = await import("@/services/redesign");
    const { POST } = await import("./terms/[id]/calendar/preview/route");
    const ids = ["10000000-0000-4000-8000-000000000002"];
    serviceMocks.previewTermCalendarWithAffects.mockRejectedValue(new ConcurrencyConflictError("The saved meeting windows changed since they were loaded"));
    const response = await POST(
      new NextRequest("http://localhost/api/terms/term-1/calendar/preview", {
        method: "POST",
        body: JSON.stringify({ meetingPatterns: [], expectedPatternIds: ids }),
      }),
      { params: Promise.resolve({ id: "term-1" }) },
    );
    expect(response.status).toBe(409);
    expect(serviceMocks.previewTermCalendarWithAffects).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ expectedPatternIds: ids }));
  });

  it("returns the teaching-day swap effects with a term calendar preview", async () => {
    const effect = { date: "2027-02-16", label: "Monday schedule", actualWeekday: 2, effectiveWeekday: 1, meets: ["Lecture"], gained: ["Lecture"], skipped: ["Lab"], blockedBy: null, eventId: "internal" };
    serviceMocks.previewTermCalendarWithAffects.mockResolvedValue({
      kind: "preview", affectedMeetingCount: 0, previewToken: "tok", expectedCurrentCalendarSlotCount: 0,
      calendarSlotCandidates: [], conflicts: [], warnings: [], scheduleEffects: [effect],
      affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] },
    });
    const { POST } = await import("./terms/[id]/calendar/preview/route");
    const response = await POST(
      new NextRequest("http://localhost/api/terms/term-1/calendar/preview", { method: "POST", body: JSON.stringify({ meetingPatterns: [] }) }),
      { params: Promise.resolve({ id: "term-1" }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.affects).toEqual({ lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] });
    expect(body.scheduleEffects).toEqual([{ date: "2027-02-16", label: "Monday schedule", actualWeekday: 2, effectiveWeekday: 1, meets: ["Lecture"], gained: ["Lecture"], skipped: ["Lab"], blockedBy: null }]);
  });

  it("returns 404 for cross-instructor term calendar preview", async () => {
    serviceMocks.previewTermCalendarWithAffects.mockRejectedValue(new NotFoundError("Term not found"));
    const { POST } = await import("./terms/[id]/calendar/preview/route");
    const response = await POST(
      new NextRequest("http://localhost/api/terms/term-1/calendar/preview", {
        method: "POST",
        body: JSON.stringify({
          meetingPatterns: [
            {
              activityTypeVersionId: "10000000-0000-4000-8000-000000000010",
              daysOfWeek: ["monday"],
              startTimeLocal: "09:00",
              endTimeLocal: "10:00",
              timeZone: "America/New_York",
              startsOn: "2027-03-01",
              endsOn: "2027-03-12",
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "term-1" }) },
    );
    expect(response.status).toBe(404);
  });

  it("returns conflict on apply preview-token mismatch", async () => {
    serviceMocks.applyTermCalendar.mockRejectedValue(new ConcurrencyConflictError("Preview token mismatch"));
    const { POST } = await import("./terms/[id]/calendar/apply/route");
    const response = await POST(
      new NextRequest("http://localhost/api/terms/term-1/calendar/apply", {
        method: "POST",
        body: JSON.stringify({
          previewToken: "token-1",
          expectedCurrentCalendarSlotCount: 1,
          meetingPatterns: [
            {
              activityTypeVersionId: "10000000-0000-4000-8000-000000000010",
              daysOfWeek: ["monday"],
              startTimeLocal: "09:00",
              endTimeLocal: "10:00",
              timeZone: "America/New_York",
              startsOn: "2027-03-01",
              endsOn: "2027-03-12",
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "term-1" }) },
    );
    expect(response.status).toBe(409);
  });

  it("lists saved term calendar exceptions", async () => {
    serviceMocks.listTermCalendarExceptions.mockResolvedValue([
      {
        id: "exception-1",
        termId: "term-1",
        action: "cancel",
        activityTypeVersionId: null,
        calendarSlotId: null,
        targetDate: new Date("2027-03-03T00:00:00.000Z"),
        startsAt: null,
        endsAt: null,
        label: "Storm day",
        reason: "Weather",
        provenance: null,
      },
    ]);
    const { GET } = await import("./terms/[id]/calendar-exceptions/route");
    const listResponse = await GET(new NextRequest("http://localhost/api/terms/term-1/calendar-exceptions"), {
      params: Promise.resolve({ id: "term-1" }),
    });
    expect(listResponse.status).toBe(200);

    expect(await listResponse.json()).toMatchObject({ exceptions: [{ id: "exception-1", label: "Storm day" }] });
  });

  it("directs all legacy writes to preview and apply", async () => {
    const { POST } = await import("./terms/[id]/calendar-exceptions/route");
    const { PATCH, DELETE } = await import("./terms/[id]/calendar-exceptions/[exceptionId]/route");
    const path = "/api/terms/term-1/calendar-exceptions";
    for (const [method, handler] of [["POST", POST], ["PATCH", PATCH], ["DELETE", DELETE]] as const) {
      const url = method === "POST" ? path : path + "/exception-1";
      const response = await handler(new NextRequest("http://localhost" + url, {
        method,
        body: method === "DELETE" ? undefined : JSON.stringify({ action: "cancel", targetDate: "2027-03-03", label: "Storm day" }),
      }), { params: Promise.resolve({ id: "term-1", exceptionId: "exception-1" }) });
      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body.error).toContain(path + "/preview");
      expect(body.error).toContain(path + "/apply");
    }
  });

  it("lists and creates academic calendar versions", async () => {
    serviceMocks.listAcademicCalendarVersionsForInstructor.mockResolvedValue([
      {
        id: "version-1",
        academicCalendarId: "calendar-1",
        version: 1,
        name: "2026-2027",
        academicYear: "2026-2027",
        sourceUri: null,
        publishedAt: new Date("2026-01-01T00:00:00.000Z"),
        archivedAt: null,
      },
    ]);
    serviceMocks.createAcademicCalendarVersion.mockResolvedValue({
      version: {
        id: "version-2",
        academicCalendarId: "calendar-1",
        version: 2,
        name: "2026-2027 Revised",
        academicYear: "2026-2027",
        sourceUri: null,
        publishedAt: new Date("2026-07-15T00:00:00.000Z"),
        archivedAt: null,
      },
      events: [],
      periods: [],
    });

    const { GET, POST } = await import("./academic-calendars/[id]/versions/route");
    const listResponse = await GET(new NextRequest("http://localhost/api/academic-calendars/calendar-1/versions"), {
      params: Promise.resolve({ id: "calendar-1" }),
    });
    expect(listResponse.status).toBe(200);

    const createResponse = await POST(
      new NextRequest("http://localhost/api/academic-calendars/calendar-1/versions", {
        method: "POST",
        body: JSON.stringify({ name: "2026-2027 Revised", academicYear: "2026-2027" }),
      }),
      { params: Promise.resolve({ id: "calendar-1" }) },
    );
    expect(createResponse.status).toBe(201);
  });
});

describe.each(["preview", "apply"] as const)("calendar %s error classes", (mode) => {
  it.each([
    [new NotFoundError("Term not found"), 404],
    [new NotFoundError("Missing resource"), 404],
    [new DomainInvariantError("Invalid meeting pattern"), 404],
    [new CalendarSlotRemovalError("Cannot remove calendar date 2027-03-01: 1 affected meetings"), 409],
  ])("preserves status for %s", async (error, status) => {
    authMock.mockResolvedValue(instructor());
    serviceMocks[mode === "apply" ? "applyTermCalendar" : "previewTermCalendarWithAffects"].mockRejectedValue(error);
    const { POST } = mode === "apply" ? await import("./terms/[id]/calendar/apply/route") : await import("./terms/[id]/calendar/preview/route");
    const response = await POST(new NextRequest("http://localhost/api/calendar", {
      method: "POST", body: JSON.stringify({ meetingPatterns: [], previewToken: "token", expectedCurrentCalendarSlotCount: 0 }),
    }), { params: Promise.resolve({ id: "term" }) });
    expect(response.status).toBe(status);
    if (error instanceof CalendarSlotRemovalError) expect(JSON.stringify(await response.json())).toContain("2027-03-01");
  });
});
