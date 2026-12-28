import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DomainInvariantError, NotFoundError, ConcurrencyConflictError } from "@/services/redesign/errors";
const { service, lookup, provision } = vi.hoisted(() => ({ service: vi.fn(), lookup: vi.fn(), provision: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/redesign-auth", () => ({ findAuthenticatedInstructor: lookup, getAuthenticatedInstructor: provision }));
beforeEach(() => { lookup.mockResolvedValue({ id: "i" }); provision.mockResolvedValue({ id: "i" }); });
vi.mock("@/services/redesign", async (original) => ({ ...await original<typeof import("@/services/redesign")>(), previewTermActivityRevision: service }));
it.each([[new NotFoundError("Opaque lookup failure"), 404], [new DomainInvariantError("Validation not found"), 400], [new ConcurrencyConflictError("Lost race"), 409]])("classifies %s by class", async (error, status) => {
  service.mockRejectedValue(error);
  const { POST } = await import("./route");
  const response = await POST(new NextRequest("http://localhost/api/term-activities/a/revision-preview", { method: "POST", body: JSON.stringify({ title: "Edit", detail: { behaviorFamily: "meeting" } }) }), { params: Promise.resolve({ id: "a" }) });
  expect(response.status).toBe(status);
});
it.each(["The milestone template must belong to the base Activity version", "A milestone cannot link to its own Term Activity", "The linked Term Activity must be in the same Term", "A fixed or standalone milestone needs a date"])("returns 400 for %s", async (message) => {
  service.mockRejectedValue(new DomainInvariantError(message));
  const { POST } = await import("./route");
  const response = await POST(new NextRequest("http://localhost/api/term-activities/a/revision-preview", { method: "POST", body: JSON.stringify({ title: "Edit", detail: { behaviorFamily: "meeting" } }) }), { params: Promise.resolve({ id: "a" }) });
  expect(response.status).toBe(400);
});
it("looks the instructor up without provisioning a row, and answers 401 for an account without one", async () => {
  lookup.mockResolvedValue(null);
  provision.mockClear();
  const { POST } = await import("./route");
  const response = await POST(new NextRequest("http://localhost/api/term-activities/a/revision-preview", { method: "POST", body: JSON.stringify({ title: "Edit", detail: { behaviorFamily: "meeting" } }) }), { params: Promise.resolve({ id: "a" }) });
  expect(response.status).toBe(401);
  expect(provision).not.toHaveBeenCalled();
});
