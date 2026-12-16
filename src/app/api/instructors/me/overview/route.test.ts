import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const { getAuthenticatedInstructor, loadInstructorOverview } = vi.hoisted(() => ({
  getAuthenticatedInstructor: vi.fn(),
  loadInstructorOverview: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/redesign-auth", () => ({ getAuthenticatedInstructor }));
vi.mock("@/services/redesign/home-overview-service", () => ({ loadInstructorOverview }));

import { GET } from "./route";

const request = (query = "") => new NextRequest(`http://localhost/api/instructors/me/overview${query}`);

beforeEach(() => {
  vi.resetAllMocks();
  getAuthenticatedInstructor.mockResolvedValue({ id: "owner" });
  loadInstructorOverview.mockResolvedValue({ courses: [] });
});

it("requires a session before loading the overview", async () => {
  getAuthenticatedInstructor.mockResolvedValue(null);
  expect((await GET(request())).status).toBe(401);
  expect(loadInstructorOverview).not.toHaveBeenCalled();
});

it.each(["", "Mars/Olympus", "+03:00"])("rejects invalid time zone %j", async (zone) => {
  expect((await GET(request(`?timeZone=${encodeURIComponent(zone)}`))).status).toBe(400);
  expect(loadInstructorOverview).not.toHaveBeenCalled();
});

it("loads only the session instructor and passes the browser zone to the service", async () => {
  const result = await GET(request("?timeZone=America%2FNew_York&instructorId=other"));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ courses: [] });
  expect(loadInstructorOverview).toHaveBeenCalledWith(expect.anything(), "owner", "America/New_York");
});
