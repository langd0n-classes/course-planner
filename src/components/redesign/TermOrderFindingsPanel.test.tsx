// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TermOrderResult } from "@/lib/term-order-checks";
import TermOrderFindingsPanel from "./TermOrderFindingsPanel";
import { TermActivityLinkProvider } from "./TermActivityLink";

afterEach(cleanup);
const empty: TermOrderResult = {
  findings: [],
  unmappedActionCount: 0,
  undated: { count: 0, items: [] },
};
describe("TermOrderFindingsPanel", () => {
  it("shows a named region and the empty state", () => {
    render(<TermOrderFindingsPanel result={empty} activityLabels={{}} />);
    expect(
      screen.getByRole("region", { name: "Date order checks" }),
    ).toBeTruthy();
    expect(screen.getByText("No order problems found.")).toBeTruthy();
    expect(screen.getByText("0 findings")).toBeTruthy();
  });
  it("lists two findings with sentences, Activity labels, and dates", () => {
    render(
      <TermOrderFindingsPanel
        activityTitles={{ a: "Sketch a map" }} activityLabels={{ a: "Workshop", b: "Introduction" }}
        result={{
          ...empty,
          findings: [
            {
              kind: "practiced_before_introduced",
              topicId: "t",
              termActivityIds: ["a", "b"],
              dates: ["2026-02-01", "2026-02-02"],
              sentence: "Topic t is practiced before it is introduced.",
            },
            {
              kind: "never_introduced",
              topicId: "other",
              termActivityIds: ["a", null],
              dates: ["2026-02-01", null],
              sentence: "Topic other is never introduced.",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("2 findings")).toBeTruthy();
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(
      within(rows[0]).getByText(
        "Topic t is practiced before it is introduced.",
      ),
    ).toBeTruthy();
    expect(rows[0].textContent).toContain("Sketch a map (2026-02-01)");
    expect(rows[0].textContent).toContain("Introduction");
    expect(rows[0].querySelectorAll("time")).toHaveLength(2);
    expect(rows[1].textContent).not.toContain("null");
  });
  it("reports the undated count and incomplete check even with no findings", () => {
    render(
      <TermOrderFindingsPanel
        activityLabels={{}}
        result={{
          ...empty,
          undated: {
            count: 2,
            items: [
              { termActivityId: "a", milestoneId: null },
              { termActivityId: "a", milestoneId: "m" },
            ],
          },
        }}
      />,
    );
    expect(screen.getByText(/2 undated Activities or milestones/)).toBeTruthy();
    expect(screen.getByText(/Check is incomplete/)).toBeTruthy();
  });
});

it("shows singular undated copy, missing labels, milestone totals and unmapped actions", () => {
  render(
    <TermOrderFindingsPanel
      activityLabels={{ a: "Workshop" }}
      result={{
        ...empty,
        unmappedActionCount: 2,
        undated: {
          count: 1,
          items: [{ termActivityId: "missing", milestoneId: "m" }],
        },
        findings: [
          {
            kind: "never_introduced",
            topicId: "t",
            termActivityIds: ["missing", null],
            dates: ["2026-02-01", null],
            sentence: "Never introduced.",
          },
        ],
      }}
    />,
  );
  expect(screen.getByRole("status").textContent).toBe("1 finding");
  expect(screen.getByText(/1 undated Activity or milestone\./)).toBeTruthy();
  expect(screen.getByText(/2 Topic actions could not be checked/)).toBeTruthy();
  const lists = screen.getAllByRole("list");
  expect(lists).toHaveLength(2);
  lists.forEach((list) => expect(list.getAttribute("role")).toBe("list"));
  expect(lists[0].textContent).toContain("missing");
  expect(lists[0].querySelectorAll("time")).toHaveLength(1);
  expect(lists[1].textContent).toContain("missing · undated milestone");
});
it("names each undated object and opens the selected milestone", () => {
  const resolveUndated = vi.fn();
  render(
    <TermOrderFindingsPanel
      activityLabels={{ a: "Workshop" }}
      milestoneLabels={{ m1: "Draft due", m2: "Final due" }}
      resolveUndated={resolveUndated}
      result={{
        ...empty,
        undated: {
          count: 4,
          items: [
            { termActivityId: "a", milestoneId: null },
            { termActivityId: "a", milestoneId: "m1" },
            { termActivityId: "a", milestoneId: "m2" },
            { termActivityId: "b", milestoneId: null },
          ],
        },
      }}
    />,
  );
  expect(screen.getByText("Workshop · Draft due")).toBeInTheDocument();
  expect(screen.getByText("Workshop · Final due")).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Date milestone" })[1]);
  expect(resolveUndated).toHaveBeenCalledWith({ termActivityId: "a", milestoneId: "m2" });
});

it("shows the Activity title for an undated coursework item and opens its dating control", () => {
  const resolveUndated = vi.fn();
  const item = { termActivityId: "a", milestoneId: null };
  render(<TermOrderFindingsPanel
    activityLabels={{ a: "Coursework" }}
    activityTitles={{ a: "Simulation Sensitivity Exercise" }}
    resolveUndated={resolveUndated}
    result={{ ...empty, undated: { count: 1, items: [item] } }}
  />);
  expect(screen.getByText("Simulation Sensitivity Exercise")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Date Activity" }));
  expect(resolveUndated).toHaveBeenCalledWith(item);
});

it("links both Activities of a finding when the workspace can open them", () => {
  const open = vi.fn();
  render(
    <TermActivityLinkProvider open={open}>
      <TermOrderFindingsPanel
        activityLabels={{ a: "Workshop", b: "Introduction" }} activityTitles={{ a: "Sketch a map" }}
        result={{ ...empty, findings: [{
          kind: "practiced_before_introduced", topicId: "t", termActivityIds: ["a", "b"],
          dates: ["2026-02-01", "2026-02-02"], sentence: "Topic t is practiced before it is introduced.",
        }] }}
      />
    </TermActivityLinkProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Introduction" }));
  expect(open).toHaveBeenCalledWith("b", expect.any(HTMLElement));
  fireEvent.click(screen.getByRole("button", { name: "Sketch a map" }));
  expect(open).toHaveBeenCalledWith("a", expect.any(HTMLElement));
  const row = screen.getAllByRole("listitem")[0];
  expect(row.textContent).toContain("Sketch a map (2026-02-01)");
  expect(row.textContent).toContain("Introduction (2026-02-02)");
});
