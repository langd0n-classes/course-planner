import { describe, expect, it } from "vitest";
import { termActivityRevisionPreviewRequestSchema, termBulkConfirmApplyRequestSchema, termBulkConfirmRequestSchema } from "./redesign-schemas";

const id = "5f0f4f0e-6d1c-4d6e-9f4b-0b9a6c1e2a11";

describe("delivery correction schemas", () => {
  const base = { title: "Lecture", detail: { behaviorFamily: "meeting" as const } };

  it("accepts a carry with a Topic version, level and target meeting", () => {
    const parsed = termActivityRevisionPreviewRequestSchema.safeParse({ ...base, carryForward: [{ topicVersionId: id, action: "introduced", targetTermActivityId: id }] });
    expect(parsed.success).toBe(true);
  });

  it("rejects a carry without a target or with an unknown level", () => {
    expect(termActivityRevisionPreviewRequestSchema.safeParse({ ...base, carryForward: [{ topicVersionId: id, action: "introduced" }] }).success).toBe(false);
    expect(termActivityRevisionPreviewRequestSchema.safeParse({ ...base, carryForward: [{ topicVersionId: id, action: "skipped", targetTermActivityId: id }] }).success).toBe(false);
  });

  it("requires a bulk range that ends on or after its start", () => {
    expect(termBulkConfirmRequestSchema.safeParse({ from: "2026-02-01", to: "2026-02-01" }).success).toBe(true);
    expect(termBulkConfirmRequestSchema.safeParse({ from: "2026-02-02", to: "2026-02-01" }).success).toBe(false);
    expect(termBulkConfirmRequestSchema.safeParse({ from: "Feb 1", to: "2026-02-01" }).success).toBe(false);
    expect(termBulkConfirmApplyRequestSchema.safeParse({ from: "2026-02-01", to: "2026-02-02" }).success).toBe(false);
    expect(termBulkConfirmApplyRequestSchema.safeParse({ from: "2026-02-01", to: "2026-02-02", previewToken: "t" }).success).toBe(true);
  });
});
