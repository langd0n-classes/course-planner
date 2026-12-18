// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { redesignApi } from "@/lib/redesign-api-client";
import { createMeetingRevisionDetail, createTermActivity, createTermActivityRevision } from "@/lib/redesign-fixtures";
import TargetedScheduleForm from "./TargetedScheduleForm";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  ["2026-02-02", true],
  ["2026-02-04", false],
] as const)("previews placement on %s in the selected meeting zone", async (date, past) => {
  const candidates = ["east", "west"].map((id) => ({
    activity: createTermActivity({ id }),
    revision: createTermActivityRevision({ title: id, detail: createMeetingRevisionDetail() }),
  }));
  const west = candidates[1];
  const preview = vi.spyOn(redesignApi, "previewTermActivityRevision").mockResolvedValue({
    kind: "preview", proposedRevision: west.revision,
    previewToken: "token", expectedCurrentRevisionId: "revision",
    impact: { issues: [], topicActionDuplicates: [], calendarConflicts: past ? [] : [{ code: "overlap", date, meetingRoleKey: null, message: "Meeting overlaps another event." }] },
  });
  const apply = vi.spyOn(redesignApi, "applyTermActivityRevision").mockResolvedValue(
    { kind: "applied", termActivity: west.activity, revision: west.revision },
  );
  render(<TargetedScheduleForm candidates={candidates} mode="meeting" timeZone="America/New_York"
    todayInTermZone="2026-02-03" meetingTimeZone={({ id }) => id === "west" ? "America/Los_Angeles" : "America/New_York"}
    onApplied={async () => {}} />);
  fireEvent.change(screen.getByLabelText("Meeting"), { target: { value: "west" } });
  fireEvent.change(screen.getByLabelText(/Starts at/), { target: { value: `${date}T10:00` } });
  fireEvent.click(screen.getByRole("button", { name: "Preview date" }));
  const button = await screen.findByRole("button", { name: "Apply date" });
  expect(preview).toHaveBeenCalledWith("west", expect.objectContaining({
    detail: expect.objectContaining({ startsAt: `${date}T18:00:00.000Z` }),
  }));
  if (past) {
    expect(screen.getByText("This date is in the past. Applying records it as scheduled on that date.")).toBeVisible();
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /confirm/i }));
  } else {
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Meeting overlaps another event.")).toBeVisible();
  }
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
});
