import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createPastDatedTermFixture } from "@/lib/redesign-fixtures";
import { createTermSchema } from "@/lib/redesign-schemas";

const { preview, apply } = vi.hoisted(() => ({ preview: vi.fn(), apply: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/redesign-auth", () => ({ getAuthenticatedInstructor: vi.fn(async () => ({ id: "instructor-1" })) }));
vi.mock("@/services/redesign/term-service", () => ({ previewTermCreation: preview, applyTermCreation: apply }));

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe.each(["mid-flight", "back-test"] as const)("past-dated Term contract and handler: %s", (scenario) => {
  it.each(["preview", "apply"] as const)("accepts %s through Zod and POST", async (mode) => {
    const fixture = createPastDatedTermFixture(scenario);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${fixture.today}T12:00:00Z`));
    const request = { ...fixture.createRequest, mode };
    expect(createTermSchema.safeParse(request).success).toBe(true);
    preview.mockResolvedValue({ calendarSlotCandidates: [], conflicts: [], warnings: [] });
    apply.mockResolvedValue({
      term: { ...request, id: "term-1", startDate: new Date(request.startDate), endDate: new Date(request.endDate),
        status: "planned", closedAt: null, clonedFromId: null, archivedAt: null },
      calendarSlotCount: 40, warnings: [],
    });
    const { POST } = await import("./route");
    const response = await POST(new NextRequest("http://localhost/api/terms", { method: "POST", body: JSON.stringify(request) }));
    expect(response.status).toBe(mode === "preview" ? 200 : 201);
    const body = await response.json();
    expect(body.kind).toBe(mode === "preview" ? "preview" : "applied");
    expect(mode === "preview" ? preview : apply).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      startDate: request.startDate, endDate: request.endDate, instructorId: "instructor-1",
    }));
    if (mode === "apply") {
      expect(body.term.startDate).toBe(request.startDate);
      expect(body.term.endDate).toBe(request.endDate);
    }
  });
});

describe("Term starting plan", () => {
  const sourceTermId = "10101010-1010-4010-8010-101010101010";
  const request = createPastDatedTermFixture("back-test").createRequest;

  it("forwards the earlier Term selection and includes its starting plan in preview", async () => {
    const startingPlan = { previewToken: "reviewed", modules: [] };
    preview.mockResolvedValueOnce({ calendarSlotCandidates: [], conflicts: [], warnings: [], startingPlan });
    const { POST } = await import("./route");
    const response = await POST(new NextRequest("http://localhost/api/terms", {
      method: "POST",
      body: JSON.stringify({ ...request, mode: "preview", startFrom: { kind: "earlier", sourceTermId } }),
    }));
    expect(response.status).toBe(200);
    expect(preview).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      startFrom: { kind: "earlier", sourceTermId },
    }));
    expect(await response.json()).toMatchObject({ startingPlan });
  });

  it("requires a reviewed preview before applying a starting plan", async () => {
    const { POST } = await import("./route");
    const response = await POST(new NextRequest("http://localhost/api/terms", {
      method: "POST",
      body: JSON.stringify({ ...request, mode: "apply", startFrom: { kind: "current" } }),
    }));
    expect(response.status).toBe(400);
    expect(apply).not.toHaveBeenCalled();
  });
});
