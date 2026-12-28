// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createTermActivity, createTermActivityMilestone, createTermActivityRevision } from "@/lib/redesign-fixtures";
import { WorkItemInspector } from "./WorkItemInspector";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("lists dated and undated milestones, focuses the label and protects unsaved edits", async () => {
  const due = createTermActivityMilestone({ id: "due", label: "Submit work", occursAt: "2026-02-06T02:00:00Z" });
  const review = createTermActivityMilestone({ id: "review", role: "review", label: "Review draft", occursAt: null });
  const revision = createTermActivityRevision({ milestones: [due, review], topicActions: [] });
  const activity = createTermActivity({ plannedRevisionId: revision.id, deliveredRevisionId: null });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<WorkItemInspector activity={activity} revision={revision} delivered={false} timeZone="America/New_York"
    topicLabels={new Map()} learningModuleLabels={new Map()} onClose={vi.fn()}
    milestoneEditor={{ meetings: [], today: "2026-02-05", onApplied: vi.fn() }} />);

  await screen.findByText(/No materials linked/);
  const dueEdit = screen.getByRole("button", { name: "Edit milestone Submit work" });
  const reviewEdit = screen.getByRole("button", { name: "Edit milestone Review draft" });
  expect(within(dueEdit.closest("li")!).getByText(/Submit work.*9:00 PM EST/)).toBeVisible();
  expect(within(reviewEdit.closest("li")!).getByText(/Review draft.*No date/)).toBeVisible();

  fireEvent.click(dueEdit);
  const label = screen.getByLabelText("Milestone label");
  expect(label).toHaveFocus();
  fireEvent.change(label, { target: { value: "Unsaved update" } });
  fireEvent.click(reviewEdit);
  expect(confirm).toHaveBeenCalledOnce();
  expect(label).toHaveValue("Unsaved update");
  expect(dueEdit).toHaveAttribute("aria-expanded", "true");

  fireEvent.click(reviewEdit);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(reviewEdit).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByLabelText("Milestone label")).toHaveValue("Review draft");
  expect(screen.getByLabelText("Milestone label")).toHaveFocus();
});
