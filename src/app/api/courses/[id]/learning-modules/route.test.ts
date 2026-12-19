import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ default: {} }));
const authenticate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/redesign-auth", () => ({ getAuthenticatedInstructor: authenticate }));
const services = vi.hoisted(() => ({
  createLearningModule: vi.fn(),
  getOwnedCourse: vi.fn(),
  listLearningModulesForCourse: vi.fn(),
}));
vi.mock("@/services/redesign", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/redesign")>()),
  ...services,
}));

const courseId = "11111111-1111-4111-8111-111111111111";
const instructorId = "22222222-2222-4222-8222-222222222222";
const context = { params: Promise.resolve({ id: courseId }) };

function createRequest() {
  return new NextRequest(`http://localhost/api/courses/${courseId}/learning-modules`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      stableCode: "MODULE-NEW",
      createdByInstructorId: instructorId,
      version: { title: "New Module" },
    }),
  });
}

describe("POST Course Learning Modules", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authenticate.mockResolvedValue({ id: instructorId });
    services.getOwnedCourse.mockResolvedValue({ id: courseId });
  });

  it("returns the created Learning Module and its first version, as createLearningModule returns them", async () => {
    const version = {
      id: "33333333-3333-4333-8333-333333333333",
      learningModuleId: "44444444-4444-4444-8444-444444444444",
      revision: 1,
      title: "New Module",
      description: null,
      studentDescription: null,
      learningObjectives: [],
      notes: null,
      defaultSequence: null,
      changeSummary: null,
      publishedAt: null,
      topics: [],
      activities: [],
    };
    // createLearningModule returns the Learning Module row itself with its current version attached.
    services.createLearningModule.mockResolvedValue({
      id: version.learningModuleId,
      courseId,
      stableCode: "MODULE-NEW",
      currentVersionId: version.id,
      archivedAt: null,
      currentVersion: version,
    });
    const { POST } = await import("./route");
    const response = await POST(createRequest(), context);
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.learningModule).toEqual({
      id: version.learningModuleId,
      courseId,
      stableCode: "MODULE-NEW",
      currentVersionId: version.id,
      archivedAt: null,
    });
    expect(body.currentVersion).toMatchObject({ id: version.id, revision: 1, title: "New Module" });
  });
});
