import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
  course: { findUnique: vi.fn() },
  activity: { findMany: vi.fn() },
  activityVersionTopicAction: { findMany: vi.fn() },
  courseEffortSize: { findMany: vi.fn() },
  activityVersion: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({
  default: { $transaction: (operation: (client: typeof tx) => unknown) => operation(tx) },
}));
const authenticate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/redesign-auth", () => ({ getAuthenticatedInstructor: authenticate }));

const request = new NextRequest("http://localhost/api/courses/c1/activity-board");
const context = { params: Promise.resolve({ id: "c1" }) };

describe("GET Course Activity board", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authenticate.mockResolvedValue({ id: "i1" });
  });

  it("requires authentication", async () => {
    authenticate.mockResolvedValue(null);
    const { GET } = await import("./route");
    expect((await GET(request, context)).status).toBe(401);
    expect(tx.activity.findMany).not.toHaveBeenCalled();
  });

  it("requires Course ownership before reading board data", async () => {
    tx.course.findUnique.mockResolvedValue(null);
    const { GET } = await import("./route");
    expect((await GET(request, context)).status).toBe(404);
    expect(tx.activity.findMany).not.toHaveBeenCalled();
  });

  it("returns an empty board for an owned Course", async () => {
    tx.course.findUnique.mockResolvedValue({ id: "c1", instructorId: "i1" });
    tx.activity.findMany.mockResolvedValue([]);
    tx.courseEffortSize.findMany.mockResolvedValue([]);
    tx.activityVersion.findMany.mockResolvedValue([{ id: "av-1", activityId: "a-1" }, { id: "av-2", activityId: "a-1" }]);
    const { GET } = await import("./route");
    const response = await GET(request, context);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      activities: [], effortSizes: [], topicIdsByVersionId: {},
      activityIdsByVersionId: { "av-1": "a-1", "av-2": "a-1" },
    });
  });
});
