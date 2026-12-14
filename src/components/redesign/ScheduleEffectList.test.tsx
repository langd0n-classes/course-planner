// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { TermScheduleEffectDto } from "@/lib/redesign-contract";
import ScheduleEffectList from "./ScheduleEffectList";

const base: TermScheduleEffectDto = {
  date: "2027-02-16", label: "Monday schedule", actualWeekday: 2, effectiveWeekday: 1,
  meets: ["Lecture"], gained: ["Lecture"], skipped: ["Lab"], blockedBy: null,
};
const show = (effect: TermScheduleEffectDto) => render(<ScheduleEffectList effects={[effect]} />);

it("shows an Add as a course override with its final label, not the pattern text", () => {
  show({ ...base, courseOverride: { action: "add", label: "Makeup Lab", movedTo: null } });
  const item = screen.getByRole("listitem");
  expect(item).toHaveTextContent("Makeup Lab, a course override (Add)");
  expect(item).not.toHaveTextContent("adds Lecture");
  expect(item).not.toHaveTextContent("skips the usual");
});

it("shows a Replace as a course override, and says when it moved the usual meeting", () => {
  const { unmount } = show({ ...base, courseOverride: { action: "replace", label: "Review", movedTo: null } });
  expect(screen.getByRole("listitem")).toHaveTextContent("Review, a course override (Replace)");
  unmount();
  show({ ...base, courseOverride: { action: "replace", label: "Moved lab", movedTo: "2027-02-18" } });
  expect(screen.getByRole("listitem")).toHaveTextContent("the usual meeting moved to 2027-02-18 by a course exception (Replace: Moved lab)");
});

it("keeps cancellation and ordinary swap text", () => {
  const { unmount } = show({ ...base, blockedBy: "Instructor away, a course exception", courseOverride: null });
  expect(screen.getByRole("listitem")).toHaveTextContent("no meetings (Instructor away, a course exception)");
  unmount();
  show(base);
  expect(screen.getByRole("listitem")).toHaveTextContent("adds Lecture; skips the usual Lab");
});
