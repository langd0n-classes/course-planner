// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TermStartingPlanPreview } from "@/lib/redesign-contract";
import { TermActivityLinkProvider } from "./TermActivityLink";
import TermStartingPlanReview from "./TermStartingPlanPreview";

afterEach(cleanup);
const plan = (orderFindings: TermStartingPlanPreview["orderFindings"]): TermStartingPlanPreview => ({
  previewToken: "t", sourceTerm: null, modules: [], activities: [], orderFindings,
  delivery: { changes: [], deliveredOnly: [], archived: [], exceptions: [], slots: [], topicLabels: [], timeZone: "UTC" },
});

it("lists the date-order findings of the plan with the Topic, Activity names and dates", () => {
  render(<TermStartingPlanReview plan={plan([{
    kind: "practiced_before_introduced", topicId: "s", topicTitle: "Sampling", termActivityIds: ["a", "b"],
    activityTitles: ["Lab 1", "Lecture 3"], dates: ["2026-02-02", "2026-02-09"], sentence: "Sampling is practiced before it is introduced.",
  }])} />);
  const section = screen.getByRole("region", { name: "Date order in this plan" });
  expect(within(section).getByText("Sampling is practiced before it is introduced.")).toBeInTheDocument();
  expect(section.textContent).toContain("Topic: Sampling");
  expect(section.textContent).toContain("Lab 1 (2026-02-02)");
  expect(section.textContent).toContain("Lecture 3 (2026-02-09)");
});

it("says so when the plan has no order problems", () => {
  render(<TermStartingPlanReview plan={plan([])} />);
  expect(screen.getByText("No order problems found in this plan.")).toBeInTheDocument();
});

it("does not link Activities that the new Term does not have yet", () => {
  render(<TermActivityLinkProvider open={vi.fn()}><TermStartingPlanReview plan={plan([{
    kind: "never_introduced", topicId: "s", topicTitle: "Sampling", termActivityIds: ["a", null],
    activityTitles: ["Lab 1", null], dates: ["2026-02-02", null], sentence: "Sampling is never introduced.",
  }])} /></TermActivityLinkProvider>);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("gives each preview's headings their own IDs when two are on one page", () => {
  render(<><TermStartingPlanReview plan={plan([])} /><TermStartingPlanReview plan={plan([])} /></>);
  const ids = screen.getAllByRole("region").map((region) => region.getAttribute("aria-labelledby"));
  expect(new Set(ids).size).toBe(4);
  for (const id of ids) expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
});
