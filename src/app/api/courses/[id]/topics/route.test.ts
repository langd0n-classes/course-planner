import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ default: {} }));
const authenticate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/redesign-auth", () => ({ getAuthenticatedInstructor: authenticate }));
const services = vi.hoisted(() => ({
  createTopic: vi.fn(),
  getOwnedCourse: vi.fn(),
  listTopicsForCourse: vi.fn(),
}));
vi.mock("@/services/redesign", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/redesign")>()),
  ...services,
}));

const courseId = "11111111-1111-4111-8111-111111111111";
const instructorId = "22222222-2222-4222-8222-222222222222";
const context = { params: Promise.resolve({ id: courseId }) };

function createRequest() {
  return new NextRequest(`http://localhost/api/courses/${courseId}/topics`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      stableCode: "TOPIC-NEW",
      createdByInstructorId: instructorId,
      version: { title: "New Topic", category: "Methods", description: null, changeSummary: null },
    }),
  });
}

describe("POST Course Topics", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authenticate.mockResolvedValue({ id: instructorId });
    services.getOwnedCourse.mockResolvedValue({ id: courseId });
  });

  it("returns the created Topic and its first version, as createTopic returns them", async () => {
    const version = {
      id: "33333333-3333-4333-8333-333333333333",
      topicId: "44444444-4444-4444-8444-444444444444",
      revision: 1,
      title: "New Topic",
      category: "Methods",
      description: null,
      changeSummary: null,
      publishedAt: null,
    };
    // createTopic returns the Topic row itself with its current version attached.
    services.createTopic.mockResolvedValue({
      id: version.topicId,
      courseId,
      stableCode: "TOPIC-NEW",
      currentVersionId: version.id,
      archivedAt: null,
      currentVersion: version,
    });
    const { POST } = await import("./route");
    const response = await POST(createRequest(), context);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      topic: {
        id: version.topicId,
        courseId,
        stableCode: "TOPIC-NEW",
        currentVersionId: version.id,
        archivedAt: null,
      },
      currentVersion: version,
    });
  });
});
