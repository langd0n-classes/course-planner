import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), createVersion: vi.fn(), findOrCreate: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/redesign-auth", () => ({ getAuthenticatedInstructor: mocks.auth }));
vi.mock("@/services/redesign", async () => {
  const actual = await vi.importActual<typeof import("@/services/redesign")>("@/services/redesign");
  return { ...actual, createAcademicCalendarVersion: mocks.createVersion, findOrCreateInstitutionTerm: mocks.findOrCreate };
});

const params = { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000003" }) };
const post = (body: unknown) => new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => mocks.auth.mockResolvedValue({ id: "instructor-1" }));
afterEach(() => vi.clearAllMocks());

// These strings match YYYY-MM-DD but are not calendar days; a Date built from
// them is invalid (month 13) or rolls into the next month (February 30).
const BAD_DAYS = ["2027-02-30", "2027-13-01", "2027-00-10", "2027-04-31", "2027-02-29", "2027-01-00"];

describe("calendar version publication", () => {
  const event = (startsOn: string, endsOn = startsOn) => ({ eventType: "holiday", startsOn, endsOn, label: "Holiday" });

  it.each(BAD_DAYS)("rejects event date %s before building a Date", async (day) => {
    const { POST } = await import("./academic-calendars/[id]/versions/route");
    const response = await POST(post({ name: "v", academicYear: "2026-2027", events: [event(day)] }), params);
    expect(response.status).toBe(400);
    expect(mocks.createVersion).not.toHaveBeenCalled();
  });

  it("rejects an invalid period end day and an invalid swap day", async () => {
    const { POST } = await import("./academic-calendars/[id]/versions/route");
    const period = { kind: "instructional", label: "Spring", startsOn: "2027-02-01", endsOn: "2027-06-31" };
    expect((await POST(post({ name: "v", academicYear: "y", periods: [period] }), params)).status).toBe(400);
    const swap = { eventType: "teaching_day_swap", startsOn: "2027-02-30", endsOn: "2027-02-30", label: "Swap", effectiveWeekday: 1 };
    expect((await POST(post({ name: "v", academicYear: "y", events: [swap] }), params)).status).toBe(400);
    expect(mocks.createVersion).not.toHaveBeenCalled();
  });

  it("still accepts a leap day and ordinary dates", async () => {
    mocks.createVersion.mockResolvedValue({
      version: { id: "v", academicCalendarId: "c", version: 1, name: "v", academicYear: "y", sourceUri: null, publishedAt: new Date(), archivedAt: null },
      events: [],
      periods: [],
    });
    const { POST } = await import("./academic-calendars/[id]/versions/route");
    const response = await POST(post({ name: "v", academicYear: "y", events: [event("2028-02-29")] }), params);
    expect(response.status).toBe(201);
  });
});

describe("named institution term creation", () => {
  const term = { name: "Spring 2027", instructionalStart: "2027-02-08", instructionalEnd: "2027-04-30" };

  it.each(BAD_DAYS)("rejects instructional start %s", async (day) => {
    const { POST } = await import("./academic-calendars/[id]/terms/route");
    expect((await POST(post({ ...term, instructionalStart: day }), params)).status).toBe(400);
    expect(mocks.findOrCreate).not.toHaveBeenCalled();
  });

  it("rejects invalid finals, break, holiday, and swap days", async () => {
    const { POST } = await import("./academic-calendars/[id]/terms/route");
    const range = { startsOn: "2027-05-01", endsOn: "2027-05-32" };
    expect((await POST(post({ ...term, finals: range }), params)).status).toBe(400);
    expect((await POST(post({ ...term, breaks: [{ label: "Break", ...range }] }), params)).status).toBe(400);
    expect((await POST(post({ ...term, holidays: [{ label: "Day", startsOn: "2027-13-01", endsOn: "2027-13-01" }] }), params)).status).toBe(400);
    expect((await POST(post({ ...term, swaps: [{ date: "2027-02-30", effectiveWeekday: 1 }] }), params)).status).toBe(400);
    expect(mocks.findOrCreate).not.toHaveBeenCalled();
  });
});
