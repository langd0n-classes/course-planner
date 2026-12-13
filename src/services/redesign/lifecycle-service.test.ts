/* eslint-disable @typescript-eslint/no-explicit-any -- structural Prisma test doubles */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConcurrencyConflictError } from "./errors";
import { transitionTermLifecycle } from "./lifecycle-service";
import { assignTermMeetingNumbers } from "./meeting-series-service";

vi.mock("./meeting-series-service", () => ({ assignTermMeetingNumbers: vi.fn(async () => ({ assigned: 0 })) }));

const calls: string[] = [];
function db(status: "planned" | "active" | "closed", updateCount = 1) {
  const tx = {
    $queryRaw: async () => { calls.push("lock"); return [{ id: "term-1" }]; },
    term: {
      findUnique: async () => (calls.push("read"), { id: "term-1", status, closedAt: null, course: { instructorId: "instructor-1" } }),
      updateMany: async () => ({ count: updateCount }),
    },
  };
  return { $transaction: async <T>(fn: (tx: any) => Promise<T>) => fn(tx) };
}
const run = (status: "planned" | "active" | "closed", transition: "activate" | "close" | "reopen", updateCount?: number) =>
  transitionTermLifecycle(db(status, updateCount), { instructorId: "instructor-1", termId: "term-1", transition, expectedStatus: status });

describe("meeting numbers and Term lifecycle", () => {
  beforeEach(() => { vi.mocked(assignTermMeetingNumbers).mockClear(); calls.length = 0; });

  it("locks the Term row before it reads the lifecycle state", async () => {
    await run("planned", "activate");
    expect(calls).toEqual(["lock", "read"]);
  });

  it("makes the planned numbers durable when a Term is activated", async () => {
    await run("planned", "activate");
    expect(assignTermMeetingNumbers).toHaveBeenCalledWith(expect.anything(), "term-1");
  });

  it("numbers meetings that were adopted without a number when a closed Term is reopened", async () => {
    await run("closed", "reopen");
    expect(assignTermMeetingNumbers).toHaveBeenCalledTimes(1);
  });

  it("does not number anything when a Term closes", async () => {
    await run("active", "close");
    expect(assignTermMeetingNumbers).not.toHaveBeenCalled();
  });

  it("does not number anything when the status race is lost", async () => {
    await expect(run("planned", "activate", 0)).rejects.toBeInstanceOf(ConcurrencyConflictError);
    expect(assignTermMeetingNumbers).not.toHaveBeenCalled();
  });

  it("reports a unique-number violation as a conflict the caller can retry", async () => {
    vi.mocked(assignTermMeetingNumbers).mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    await expect(run("planned", "activate")).rejects.toBeInstanceOf(ConcurrencyConflictError);
  });
});
