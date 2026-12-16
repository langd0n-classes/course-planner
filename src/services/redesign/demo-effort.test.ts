import { expect, it, vi } from "vitest";
import { seedDemoEffort } from "./demo-effort";
it("loads three student sizes, two kinds and estimates including a parts total", async () => {
  const sizes = vi.fn();
  const kinds = vi.fn(async () => ({ id: "kind" }));
  const update = vi.fn();
  const parts = vi.fn();
  await seedDemoEffort(
    {
      courseEffortSize: { createMany: sizes },
      courseEffortPartKind: { create: kinds },
      activityVersion: {
        findMany: async () => [
          { id: "phases", courseworkDetail: {}, activity: { stableCode: "ACT-OPEN-PRACTICE" } },
          { id: "cw", courseworkDetail: {}, activity: { stableCode: "ACT-TEAM-PROJECT" } },
          { id: "exam", assessmentDetail: {}, activity: { stableCode: "ACT-CHECK-01" } },
        ],
      },
      $executeRaw: update,
      activityVersionEffortPart: { createMany: parts },
    },
    "c",
  );
  expect(sizes.mock.calls[0][0].data).toMatchObject([
    { label: "Small", scale: "student", minMinutes: 30, maxMinutes: 45 },
    { label: "Medium", minMinutes: 60, maxMinutes: 120 },
    { label: "Large", minMinutes: 180, maxMinutes: 300 },
  ]);
  expect(kinds).toHaveBeenCalledTimes(2);
  expect(update.mock.calls.map(([query]) => [query.sql.match(/UPDATE (\w+)/)?.[1], query.values])).toEqual([
    ["coursework_activity_versions", ["cw", 180, 300]],
    ["assessment_activity_versions", ["exam", 15, 25]],
  ]);
  expect(parts.mock.calls[0][0].data).toHaveLength(2);
});
