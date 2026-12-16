import { expect, it, vi } from "vitest";

vi.mock("@/components/redesign/TermWorkspacePage", () => ({ default: () => null }));

import TermPage from "./page";

const open = (step?: string) => TermPage({ params: Promise.resolve({ id: "term" }), searchParams: Promise.resolve({ step }) });

it("starts the workspace again for each step of the same Term", async () => {
  const [plain, activities, attention] = [await open(), await open("activities"), await open("attention")];
  expect([plain.props.step, activities.props.step, attention.props.step]).toEqual([undefined, "activities", "attention"]);
  expect(new Set([plain.key, activities.key, attention.key]).size).toBe(3);
});

it("treats an unknown step as none", async () => {
  expect((await open("delete")).key).toBe((await open()).key);
});
