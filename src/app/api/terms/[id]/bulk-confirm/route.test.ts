import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { findAuthenticatedInstructor, getAuthenticatedInstructor } from "@/lib/redesign-auth";
import { ConcurrencyConflictError, DomainInvariantError } from "@/services/redesign/errors";

const { previewMock, applyMock } = vi.hoisted(() => ({ previewMock: vi.fn(), applyMock: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
vi.mock("@/lib/redesign-auth", () => ({ findAuthenticatedInstructor: vi.fn(), getAuthenticatedInstructor: vi.fn() }));
vi.mock("@/services/redesign/term-bulk-confirm-service", () => ({ previewTermBulkConfirm: previewMock, applyTermBulkConfirm: applyMock }));

const instructor = { id: "i", email: "a@example.edu", name: "A" };
const request = (body: unknown) => new NextRequest("http://localhost/api/terms/t/bulk-confirm", { method: "POST", body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: "t" }) };

describe("bulk confirm routes", () => {
  beforeEach(() => {
    previewMock.mockReset(); applyMock.mockReset();
    vi.mocked(findAuthenticatedInstructor).mockResolvedValue(instructor);
    vi.mocked(getAuthenticatedInstructor).mockResolvedValue(instructor);
  });

  it("answers 401 without a session and 400 for a reversed range", async () => {
    const { POST } = await import("./preview/route");
    vi.mocked(findAuthenticatedInstructor).mockResolvedValueOnce(null);
    expect((await POST(request({ from: "2026-02-01", to: "2026-02-02" }), params)).status).toBe(401);
    expect((await POST(request({ from: "2026-02-03", to: "2026-02-02" }), params)).status).toBe(400);
    expect(previewMock).not.toHaveBeenCalled();
  });

  it("passes the range and instructor to the preview", async () => {
    previewMock.mockResolvedValue({ kind: "preview", meetings: [] });
    const { POST } = await import("./preview/route");
    const response = await POST(request({ from: "2026-02-01", to: "2026-02-02" }), params);
    expect(response.status).toBe(200);
    expect(previewMock).toHaveBeenCalledWith({}, { from: "2026-02-01", to: "2026-02-02", instructorId: "i", termId: "t" });
  });

  it("maps a stale preview to 409 and a closed Term to 400 on apply", async () => {
    const { POST } = await import("./apply/route");
    const body = { from: "2026-02-01", to: "2026-02-02", previewToken: "t" };
    applyMock.mockRejectedValueOnce(new ConcurrencyConflictError("stale"));
    expect((await POST(request(body), params)).status).toBe(409);
    applyMock.mockRejectedValueOnce(new DomainInvariantError("Delivered revisions may only be created for active Terms"));
    expect((await POST(request(body), params)).status).toBe(400);
    expect((await POST(request({ from: "2026-02-01", to: "2026-02-02" }), params)).status).toBe(400);
  });
});
