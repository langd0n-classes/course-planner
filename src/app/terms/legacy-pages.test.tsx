// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type ImpactReport } from "@/lib/api-client";
import ImpactPage from "./[id]/impact/page";
import TermsPage from "./page";

const { route, redirect } = vi.hoisted(() => ({ route: { id: "term-1" }, redirect: vi.fn() }));
vi.mock("next/navigation", () => ({ useParams: () => route, redirect }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function report(termId: string): ImpactReport {
  return {
    termId,
    errors: [],
    warnings: [],
    info: [{ type: "info", message: `Report for ${termId}` }],
    summary: {
      totalSkills: 0, totalSessions: 0, totalCoverageEntries: 0,
      errorCount: 0, warningCount: 0, infoCount: 1,
    },
  };
}

describe("legacy page loading", () => {
  beforeEach(() => { route.id = "term-1"; });
  afterEach(() => { vi.restoreAllMocks(); });

  it("shows loading on initial fetch and manual refresh", async () => {
    const initial = deferred<ImpactReport>();
    const refresh = deferred<ImpactReport>();
    const getReport = vi.spyOn(api, "getTermImpact")
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(refresh.promise);
    render(<ImpactPage />);
    expect(screen.getByText("Loading impact report...")).toBeInTheDocument();
    await act(async () => { initial.resolve(report("term-1")); });
    expect(screen.getByText("Report for term-1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Refresh Report" }));
    expect(screen.getByText("Loading impact report...")).toBeInTheDocument();
    await act(async () => { refresh.resolve(report("refreshed")); });
    expect(screen.getByText("Report for refreshed")).toBeInTheDocument();
    expect(getReport).toHaveBeenCalledTimes(2);
  });

  it("resets loading on navigation and ignores late results for the previous term", async () => {
    const initial = deferred<ImpactReport>();
    const oldRefresh = deferred<ImpactReport>();
    const next = deferred<ImpactReport>();
    vi.spyOn(api, "getTermImpact")
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(oldRefresh.promise)
      .mockReturnValueOnce(next.promise);
    const view = render(<ImpactPage />);
    await act(async () => { initial.resolve(report("term-1")); });
    fireEvent.click(screen.getByRole("button", { name: "Refresh Report" }));

    route.id = "term-2";
    view.rerender(<ImpactPage />);
    expect(screen.getByText("Loading impact report...")).toBeInTheDocument();
    await act(async () => { next.resolve(report("term-2")); });
    await act(async () => { oldRefresh.resolve(report("term-1")); });
    expect(screen.getByText("Report for term-2")).toBeInTheDocument();
    expect(screen.queryByText("Report for term-1")).not.toBeInTheDocument();
  });

  it("redirects the legacy list to the redesigned course and Term list", () => {
    TermsPage();
    expect(redirect).toHaveBeenCalledWith("/#home-courses");
  });
});
