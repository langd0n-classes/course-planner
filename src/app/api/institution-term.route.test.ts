import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createTermSchema, findOrCreateInstitutionTermSchema } from "@/lib/redesign-schemas";
import { DomainInvariantError, NotFoundError } from "@/services/redesign";

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  apply: vi.fn(),
  list: vi.fn(),
  findOrCreate: vi.fn(),
  auth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/redesign-auth", () => ({ getAuthenticatedInstructor: mocks.auth }));
vi.mock("@/services/redesign/term-service", () => ({
  previewTermCreation: mocks.preview,
  applyTermCreation: mocks.apply,
}));
vi.mock("@/services/redesign", async () => {
  const actual = await vi.importActual<typeof import("@/services/redesign")>("@/services/redesign");
  return { ...actual, listInstitutionTerms: mocks.list, findOrCreateInstitutionTerm: mocks.findOrCreate };
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const base = {
  courseId: uuid(1),
  institutionId: uuid(2),
  academicCalendarId: uuid(3),
  code: "SP27",
  name: "Spring 2027",
};
const legacy = {
  ...base,
  mode: "preview" as const,
  startDate: "2027-01-19",
  endDate: "2027-05-07",
  meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["Mon"] }] },
};
const shared = {
  ...base,
  mode: "preview" as const,
  institutionTerm: { name: "Spring 2027", academicCalendarVersionId: uuid(9) },
  meetingPatterns: [
    { activityTypeVersionId: uuid(4), label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York" },
  ],
};

beforeEach(() => {
  mocks.auth.mockResolvedValue({ id: "instructor-1" });
});
afterEach(() => vi.clearAllMocks());

describe("createTermSchema", () => {
  it("accepts existing callers that supply saved dates and a role pattern", () => {
    expect(createTermSchema.safeParse(legacy).success).toBe(true);
    expect(createTermSchema.safeParse({ ...legacy, startDate: undefined }).success).toBe(false);
    expect(createTermSchema.safeParse({ ...legacy, meetingPattern: undefined }).success).toBe(false);
  });

  it("accepts an institution term with meeting patterns and no dates", () => {
    expect(createTermSchema.safeParse(shared).success).toBe(true);
    expect(createTermSchema.safeParse({ ...shared, meetingPatterns: undefined }).success).toBe(false);
    expect(createTermSchema.safeParse({ ...base, mode: "apply" }).success).toBe(false);
  });

  it("requires 24-hour start and end times", () => {
    const pattern = shared.meetingPatterns[0]!;
    expect(createTermSchema.safeParse({ ...shared, meetingPatterns: [{ ...pattern, startTimeLocal: "9am" }] }).success).toBe(false);
    expect(createTermSchema.safeParse({ ...shared, meetingPatterns: [{ ...pattern, endTimeLocal: undefined }] }).success).toBe(false);
  });
});

describe("findOrCreateInstitutionTermSchema", () => {
  it("bounds the swap weekday to 0 through 6", () => {
    const term = { name: "Spring 2027", instructionalStart: "2027-02-08", instructionalEnd: "2027-04-30" };
    expect(findOrCreateInstitutionTermSchema.safeParse({ ...term, swaps: [{ date: "2027-02-16", effectiveWeekday: 1 }] }).success).toBe(true);
    expect(findOrCreateInstitutionTermSchema.safeParse({ ...term, swaps: [{ date: "2027-02-16", effectiveWeekday: 7 }] }).success).toBe(false);
  });
});

describe("POST /api/terms with an institution term", () => {
  it("passes the institution term and meeting patterns to preview and returns the calendar source", async () => {
    const source = { name: "Spring 2027", academicCalendarVersionId: uuid(9), version: 3 };
    mocks.preview.mockResolvedValue({
      calendarSlotCandidates: [],
      conflicts: [],
      warnings: [],
      calendarSource: source,
      scheduleEffects: [
        { date: "2027-02-16", label: "Monday", actualWeekday: 2, effectiveWeekday: 1, meets: ["Lecture"], gained: ["Lecture"], skipped: [], blockedBy: null, eventId: "internal" },
      ],
      skippedMeetings: [{ date: "2027-02-15", reason: "blocked by holiday" }],
    });
    const { POST } = await import("./terms/route");
    const response = await POST(new NextRequest("http://localhost/api/terms", { method: "POST", body: JSON.stringify(shared) }));
    expect(response.status).toBe(200);
    expect(mocks.preview).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        instructorId: "instructor-1",
        institutionTerm: shared.institutionTerm,
        meetingPatterns: shared.meetingPatterns,
      }),
    );
    const body = await response.json();
    expect(body.calendarSource).toEqual(source);
    expect(body.scheduleEffects).toEqual([
      expect.not.objectContaining({ eventId: expect.anything() }),
    ]);
    expect(body.skippedMeetings).toEqual([{ date: "2027-02-15", reason: "blocked by holiday" }]);
  });

  it("applies a legacy request without institution fields", async () => {
    mocks.apply.mockResolvedValue({
      term: { ...base, id: "t", startDate: new Date("2027-01-19"), endDate: new Date("2027-05-07"), status: "planned", closedAt: null, clonedFromId: null, archivedAt: null },
      calendarSlotCount: 0,
      warnings: [],
    });
    const { POST } = await import("./terms/route");
    const response = await POST(new NextRequest("http://localhost/api/terms", { method: "POST", body: JSON.stringify({ ...legacy, mode: "apply" }) }));
    expect(response.status).toBe(201);
    expect(mocks.apply).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ startDate: "2027-01-19", endDate: "2027-05-07" }),
    );
    expect(mocks.apply.mock.calls[0]![1].institutionTerm).toBeUndefined();
  });
});

describe("/api/academic-calendars/[id]/terms", () => {
  const params = { params: Promise.resolve({ id: uuid(3) }) };
  const body = { name: "Spring 2027", instructionalStart: "2027-02-08", instructionalEnd: "2027-04-30" };

  it("requires authentication", async () => {
    mocks.auth.mockResolvedValue(null);
    const { GET, POST } = await import("./academic-calendars/[id]/terms/route");
    expect((await GET(new NextRequest("http://localhost/x"), params)).status).toBe(401);
    expect((await POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params)).status).toBe(401);
  });

  it("lists the terms of a calendar", async () => {
    mocks.list.mockResolvedValue([{ name: "Spring 2027" }]);
    const { GET } = await import("./academic-calendars/[id]/terms/route");
    const response = await GET(new NextRequest("http://localhost/x"), params);
    expect(await response.json()).toEqual({ terms: [{ name: "Spring 2027" }] });
    expect(mocks.list).toHaveBeenCalledWith(expect.anything(), "instructor-1", uuid(3));
  });

  it("returns 201 when it creates a term and 200 when it finds one", async () => {
    const { POST } = await import("./academic-calendars/[id]/terms/route");
    mocks.findOrCreate.mockResolvedValueOnce({ term: { name: "Spring 2027" }, created: true });
    expect((await POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params)).status).toBe(201);
    mocks.findOrCreate.mockResolvedValueOnce({ term: { name: "Spring 2027" }, created: false });
    expect((await POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params)).status).toBe(200);
  });

  it("answers a non-member the same way as a missing calendar", async () => {
    const { GET, POST } = await import("./academic-calendars/[id]/terms/route");
    mocks.list.mockRejectedValue(new DomainInvariantError("Term Institution must be valid for the Instructor"));
    expect((await GET(new NextRequest("http://localhost/x"), params)).status).toBe(404);
    mocks.findOrCreate.mockRejectedValue(new DomainInvariantError("Term Institution must be valid for the Instructor"));
    expect((await POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params)).status).toBe(404);
    mocks.findOrCreate.mockRejectedValue(new NotFoundError("Academic Calendar not found"));
    expect((await POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params)).status).toBe(404);
  });

  it("reports invalid dates as a bad request", async () => {
    const { POST } = await import("./academic-calendars/[id]/terms/route");
    mocks.findOrCreate.mockRejectedValue(new DomainInvariantError("Instructional end must be on or after the start"));
    expect((await POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params)).status).toBe(400);
  });
});
