// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import TermAffectsSection from "./TermAffectsSection";
import { TermActivityLinkProvider } from "./TermActivityLink";

const none = { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] };

it("says in one line when nothing is affected", () => {
  render(<TermAffectsSection affects={none} />);
  const section = screen.getByRole("region", { name: "Affects" });
  expect(within(section).getByText("Nothing in the teaching plan is affected.")).toBeInTheDocument();
  expect(within(section).queryByRole("list")).not.toBeInTheDocument();
});

it("lists lost Topic actions, new order findings and the meetings left in a module", () => {
  render(<TermAffectsSection affects={{
    lostTopicActions: [{ topicId: "t", title: "Sampling", actions: ["introduced", "practiced"] }],
    resolvedOrderFindings: [],
    orderFindings: [{ kind: "never_introduced", topicId: "t", topicTitle: "Sampling", termActivityIds: ["a", null], activityTitles: ["Lecture 2", null], dates: ["2026-02-05", null],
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
  const finding = (milestoneId: string) => ({ kind: "due_before_linked_meeting", topicId: null, topicTitle: null, activityTitles: ["Project", "Lecture"] as [string, string], termActivityIds: ["w", "m"] as [string, string], milestoneId,
    dates: ["2026-02-01", "2026-02-03"] as [string, string], sentence: `${milestoneId} is due before its linked meeting.` });
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<TermAffectsSection affects={{ lostTopicActions: [], modules: [], resolvedOrderFindings: [], orderFindings: [finding("d1"), finding("d2")] }} />);
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

const finding = {
  kind: "practiced_before_introduced", topicId: "t", topicTitle: "Sampling",
  termActivityIds: ["early", "intro"] as [string, string], activityTitles: ["Lab 1", "Lecture 3"] as [string, string],
  dates: ["2026-02-01", "2026-02-05"] as [string, string], sentence: "Sampling is practiced before it is introduced.",
};

it("keeps the Topic, both Activity names and their dates visible beside each finding", () => {
  render(<TermAffectsSection affects={{ ...none, orderFindings: [finding] }} />);
  const item = screen.getByText("Sampling is practiced before it is introduced.").closest("li")!;
  expect(item.textContent).toContain("Topic: Sampling");
  expect(item.textContent).toContain("Lab 1 (2026-02-01)");
  expect(item.textContent).toContain("Lecture 3 (2026-02-05)");
  expect(item.querySelectorAll("time")).toHaveLength(2);
});

it("lists the findings the change removes apart from the ones it adds", () => {
  render(<TermAffectsSection affects={{ ...none, resolvedOrderFindings: [finding] }} />);
  const section = screen.getByRole("region", { name: "Affects" });
  expect(within(section).getByText("No longer reported")).toBeInTheDocument();
  expect(within(section).getByText(finding.sentence)).toBeInTheDocument();
  expect(within(section).queryByText(/Nothing in the teaching plan/)).not.toBeInTheDocument();
});

it("links each named Activity when the workspace can open it, and leaves plain text otherwise", () => {
  const open = vi.fn();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<TermActivityLinkProvider open={open}><TermAffectsSection affects={{ ...none, orderFindings: [finding] }} /></TermActivityLinkProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Lab 1" }));
  expect(open).toHaveBeenCalledWith("early", expect.any(HTMLElement));
  expect(screen.getByRole("button", { name: "Lecture 3" })).toBeInTheDocument();
  vi.restoreAllMocks();
  cleanup();
  render(<TermAffectsSection affects={{ ...none, orderFindings: [finding] }} />);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getByText("Lab 1")).toBeInTheDocument();
});

it("asks before a link replaces the open inspector and drops the unapplied preview", () => {
  const open = vi.fn();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<TermActivityLinkProvider open={open}><TermAffectsSection affects={{ ...none, orderFindings: [finding] }} /></TermActivityLinkProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Lab 1" }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Lab 1" }));
  expect(open).toHaveBeenCalledWith("early", expect.any(HTMLElement));
  confirm.mockRestore();
});
