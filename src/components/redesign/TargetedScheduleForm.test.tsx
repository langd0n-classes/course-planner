// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { redesignApi } from "@/lib/redesign-api-client";
import { createMeetingRevisionDetail, createTermActivity, createTermActivityMilestone, createTermActivityRevision } from "@/lib/redesign-fixtures";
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
    milestones: undefined,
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

const meetingId = "linked-meeting";
const due = createTermActivityMilestone({
  linkedTermActivityId: meetingId,
  occursAt: "2026-11-01T06:30:00Z",
  timeZone: "America/Chicago",
  anchorPolicy: "follow_activity",
});

function mountMilestones({ authoring = true, milestones = [due], requiresPastConfirmation = false } = {}) {
  const revision = createTermActivityRevision({ milestones });
  const activity = createTermActivity({ plannedRevisionId: revision.id, deliveredRevisionId: null });
  const preview = vi.spyOn(redesignApi, "previewTermActivityRevision").mockResolvedValue({
    kind: "preview", proposedRevision: revision, previewToken: "token",
    expectedCurrentRevisionId: revision.id, requiresPastConfirmation,
    impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] },
  });
  const apply = vi.spyOn(redesignApi, "applyTermActivityRevision").mockResolvedValue({
    kind: "applied", termActivity: activity, revision,
  });
  render(<TargetedScheduleForm candidates={[{ activity, revision }]} mode="milestone"
    initialMilestoneId={milestones[0]?.id}
    linkedMeetings={authoring ? [{ id: meetingId, label: "Workshop · Nov 1" }] : undefined}
    timeZone="America/New_York" todayInTermZone="2026-11-01" onApplied={vi.fn()} />);
  return { preview, apply };
}

it("adds a milestone with a linked meeting and an exact Term-local time", async () => {
  const { preview, apply } = mountMilestones({ milestones: [] });
  fireEvent.change(screen.getByLabelText("Milestone label"), { target: { value: "Submit prototype" } });
  fireEvent.change(screen.getByLabelText("Linked meeting"), { target: { value: meetingId } });
  fireEvent.change(screen.getByLabelText(/Date and time/), { target: { value: "2026-11-03T18:15" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview milestone" }));
  expect(await screen.findByText(/After.*Submit prototype.*Workshop/)).toBeVisible();
  expect(apply).not.toHaveBeenCalled();
  const milestones = [expect.objectContaining({
    role: "due", label: "Submit prototype", linkedTermActivityId: meetingId,
    occursAt: "2026-11-03T23:15:00.000Z", timeZone: "America/New_York", anchorPolicy: "fixed_instant",
  })];
  expect(preview).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ milestones }));
  fireEvent.click(screen.getByRole("button", { name: "Apply milestone" }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ milestones, previewToken: "token" })));
});

it.each([
  ["Milestone label", "Updated label", { label: "Updated label" }],
  ["Role", "review", { role: "review" }],
] as const)("changes %s without changing the saved schedule", async (field, value, changes) => {
  const { apply } = mountMilestones();
  // The instant is the second 01:30 during the Term clock's fall transition.
  expect(screen.getByLabelText(/Date and time/)).toHaveValue("2026-11-01T01:30");
  fireEvent.change(screen.getByLabelText(field), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Preview milestone" }));
  fireEvent.click(await screen.findByRole("button", { name: "Apply milestone" }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    milestones: [expect.objectContaining({ ...due, ...changes })],
  })));
});

it("keeps an existing undated milestone undated", async () => {
  const undated = { ...due, occursAt: null };
  const { apply } = mountMilestones({ milestones: [undated] });
  fireEvent.change(screen.getByLabelText("Milestone label"), { target: { value: "Updated label" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview milestone" }));
  expect(await screen.findByText(/After.*Updated label.*No date/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Apply milestone" }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    milestones: [expect.objectContaining({ ...undated, label: "Updated label" })],
  })));
});

it("previews a past removal, announces it and requires confirmation for each preview", async () => {
  const { preview, apply } = mountMilestones({ requiresPastConfirmation: true });
  const removal = screen.getByRole("button", { name: "Preview removal" });
  fireEvent.click(removal);
  const button = await screen.findByRole("button", { name: "Apply removal" });
  const announcement = screen.getByText("This change affects a milestone time in the past.").closest("[aria-live]");
  expect(announcement).toHaveTextContent(/Remove milestone.*Before.*Due date/);
  expect(announcement).toContainElement(button);
  expect(preview).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ milestones: [] }));
  expect(button).toBeDisabled();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: /confirm/i }));
  expect(button).toBeEnabled();
  fireEvent.click(removal);
  expect(await screen.findByRole("button", { name: "Apply removal" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /confirm/i }));
  fireEvent.click(screen.getByRole("button", { name: "Apply removal" }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    milestones: [], confirmedPast: true,
  })));
});

it("applies a manually dated milestone after confirming its past time", async () => {
  const { apply } = mountMilestones({ authoring: false, milestones: [], requiresPastConfirmation: true });
  fireEvent.change(screen.getByLabelText(/Date and time/), { target: { value: "2026-11-01T09:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview date" }));
  const button = await screen.findByRole("button", { name: "Apply date" });
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /confirm/i }));
  fireEvent.click(button);
  await waitFor(() => expect(apply).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    advancePointer: "planned", confirmedPast: true,
    milestones: [expect.objectContaining({ occursAt: "2026-11-01T14:00:00.000Z" })],
  })));
});

it("shows what a date change adds and removes, and keeps Apply available", async () => {
  const revision = createTermActivityRevision({ title: "Lab", detail: createMeetingRevisionDetail() });
  const activity = createTermActivity({ id: "lab" });
  const finding = (sentence: string) => ({
    kind: "practiced_before_introduced", topicId: "t", topicTitle: "Sampling",
    termActivityIds: ["lab", "lecture"] as [string, string], activityTitles: ["Lab", "Lecture 3"] as [string, string],
    dates: ["2026-02-01", "2026-02-05"] as [string, string], sentence,
  });
  vi.spyOn(redesignApi, "previewTermActivityRevision").mockResolvedValue({
    kind: "preview", proposedRevision: revision, previewToken: "token", expectedCurrentRevisionId: revision.id,
    impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] },
    affects: {
      lostTopicActions: [], modules: [], orderFindings: [finding("Sampling is practiced before it is introduced.")],
      resolvedOrderFindings: [finding("Sampling is assessed before it is introduced.")],
    },
  });
  render(<TargetedScheduleForm candidates={[{ activity, revision }]} mode="meeting" timeZone="America/New_York"
    todayInTermZone="2026-02-03" onApplied={async () => {}} />);
  fireEvent.change(screen.getByLabelText(/Starts at/), { target: { value: "2026-02-04T10:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview date" }));
  const section = await screen.findByRole("region", { name: "Affects" });
  expect(section).toHaveTextContent("Sampling is practiced before it is introduced.");
  expect(section).toHaveTextContent("No longer reported");
  expect(section).toHaveTextContent("Sampling is assessed before it is introduced.");
  expect(screen.getByRole("button", { name: "Apply date" })).toBeEnabled();
});
