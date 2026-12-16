import { expect, it } from "vitest";
import { parseTermStep, TERM_STEPS, termStepHref } from "./term-step";

it("reads back every step that a link can carry", () => {
  for (const step of TERM_STEPS) {
    expect(parseTermStep(new URL(termStepHref("term", step), "https://example.test").searchParams.get("step") ?? undefined)).toBe(step);
  }
});

it("ignores missing, unknown, and repeated values", () => {
  expect(parseTermStep(undefined)).toBeUndefined();
  expect(parseTermStep("delete")).toBeUndefined();
  expect(parseTermStep(["meetings", "activities"])).toBeUndefined();
});
