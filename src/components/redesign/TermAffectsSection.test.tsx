// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import TermAffectsSection from "./TermAffectsSection";

const none = { lostTopicActions: [], orderFindings: [], modules: [] };

it("says in one line when nothing is affected", () => {
  render(<TermAffectsSection affects={none} />);
  const section = screen.getByRole("region", { name: "Affects" });
  expect(within(section).getByText("Nothing in the teaching plan is affected.")).toBeInTheDocument();
  expect(within(section).queryByRole("list")).not.toBeInTheDocument();
});

it("lists lost Topic actions, new order findings and the meetings left in a module", () => {
  render(<TermAffectsSection affects={{
    lostTopicActions: [{ topicId: "t", title: "Sampling", actions: ["introduced", "practiced"] }],
    orderFindings: [{ kind: "never_introduced", topicId: "t", termActivityIds: ["a", null], dates: ["2026-02-05", null],
      sentence: "Sampling is practiced or assessed but is never introduced in this Term." }],
    modules: [
      { termLearningModuleId: "m", title: "Foundations", meetingsBefore: 3, meetingsAfter: 2 },
      { termLearningModuleId: "n", title: "Inference", meetingsBefore: 2, meetingsAfter: 1 },
      { termLearningModuleId: "o", title: "Wrap-up", meetingsBefore: 1, meetingsAfter: 0 },
    ],
  }} />);
  const section = screen.getByRole("region", { name: "Affects" });
  expect(within(section).getByText("Sampling loses its only Introduced and Practiced actions.")).toBeInTheDocument();
  expect(within(section).getByText("Sampling is practiced or assessed but is never introduced in this Term.")).toBeInTheDocument();
  expect(within(section).getByText("Foundations: 2 meetings left (from 3).")).toBeInTheDocument();
  expect(within(section).getByText("Inference: 1 meeting left (from 2).")).toBeInTheDocument();
  expect(within(section).getByText("Wrap-up: 0 meetings left (from 1).")).toBeInTheDocument();
  expect(within(section).queryByText(/Nothing in the teaching plan/)).not.toBeInTheDocument();
});

it("labels each region with its own heading when two previews are open", () => {
  render(<><TermAffectsSection affects={none} /><TermAffectsSection affects={none} /></>);
  const regions = screen.getAllByRole("region", { name: "Affects" });
  expect(regions).toHaveLength(2);
  const ids = regions.map((region) => region.getAttribute("aria-labelledby"));
  expect(new Set(ids).size).toBe(2);
  for (const id of ids) expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
});

it("keeps two warnings about the same Topic and Activities apart when their deadlines differ", () => {
  const finding = (milestoneId: string) => ({ kind: "due_before_linked_meeting", topicId: null, termActivityIds: ["w", "m"] as [string, string], milestoneId,
    dates: ["2026-02-01", "2026-02-03"] as [string, string], sentence: `${milestoneId} is due before its linked meeting.` });
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<TermAffectsSection affects={{ lostTopicActions: [], modules: [], orderFindings: [finding("d1"), finding("d2")] }} />);
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});
