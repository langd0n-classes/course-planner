import { expect, it, vi } from "vitest";
import { loadTermCalendarState } from "./term-affects-service";
import { withEmptyAffectsRows } from "./term-affects-test-doubles";

const term = {
  id: "term", courseId: "course", startDate: new Date("2026-02-01"), endDate: new Date("2026-02-28"),
  institutionId: "inst", academicCalendarId: "cal", academicCalendarVersionId: null,
};

it("reads the Term's calendar exceptions in the order the Term workspace lists them", async () => {
  const findMany = vi.fn(async () => []);
  const tx = withEmptyAffectsRows({ termCalendarException: { findMany } } as never);
  await loadTermCalendarState(tx, term, new Date("2026-02-01T12:00:00Z"));
  // A move must precede a later cancellation on the date it moves onto, as it does in the workspace.
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    orderBy: [{ targetDate: "asc" }, { startsAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  }));
});

it("resolves the Term zone from the Institution when the Term has no meeting pattern", async () => {
  const tx = withEmptyAffectsRows({ institution: { findUnique: async () => ({ timeZone: "Pacific/Auckland" }) } } as never);
  const { timeZone } = await loadTermCalendarState(tx, term, new Date("2026-02-01T12:00:00Z"));
  expect(timeZone).toBe("Pacific/Auckland");
});
