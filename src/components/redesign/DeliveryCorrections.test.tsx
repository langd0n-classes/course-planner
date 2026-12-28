// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setMockBackend } from "@/lib/redesign-api-client";
import type { TermActivityRevisionPreviewRequest } from "@/lib/redesign-contract";
import { createMeetingRevisionDetail, createTermActivity, createTermActivityRevision, createTermActivityRevisionTopicAction } from "@/lib/redesign-fixtures";
import { buildTermWorkspaceModel } from "@/lib/term-calendar";
import ActiveTermDailyDriver from "./ActiveTermDailyDriver";

const today = "2027-02-10";
const meetingIds = ["past", "next", "later"] as const;
const starts = { past: "2027-02-03T15:00:00Z", next: "2027-02-11T15:00:00Z", later: "2027-02-18T15:00:00Z" };

function build(delivered: Partial<Record<(typeof meetingIds)[number], Parameters<typeof createTermActivityRevision>[0]>> = {}) {
  const activities = meetingIds.map((id, index) => createTermActivity({
    id, adoptedLabel: "Lecture", termLearningModuleId: null, ordinal: index + 1, plannedRevisionId: `plan-${id}`,
    deliveredRevisionId: delivered[id] ? `delivered-${id}` : null, activityTypeVersionId: "type", lifecycleState: null,
  }));
  const revisions = Object.fromEntries(meetingIds.map((id) => {
    const make = (revisionId: string, extra: Parameters<typeof createTermActivityRevision>[0] = {}) => createTermActivityRevision({
      id: revisionId, termActivityId: id, title: `Lecture ${id}`, summary: null, milestones: [],
      detail: createMeetingRevisionDetail({ startsAt: starts[id], endsAt: starts[id].replace("15:00", "16:00") }),
      topicActions: [
        createTermActivityRevisionTopicAction({ id: `${id}-a`, topicVersionId: "topic-a", action: "introduced" }),
        createTermActivityRevisionTopicAction({ id: `${id}-b`, topicVersionId: "topic-b", action: "practiced" }),
      ],
      ...extra,
    });
    return [id, { planned: make(`plan-${id}`), delivered: delivered[id] ? make(`delivered-${id}`, delivered[id]) : null }];
  }));
  const calendar = buildTermWorkspaceModel({
    term: { startDate: "2027-01-01", endDate: "2027-05-01" }, today, timeZone: "UTC", calendarSlots: [], exceptions: [],
    termActivities: activities, revisionsByTermActivityId: revisions,
  });
  return { activities, revisions, calendar };
}

const previewResult = (overrides: object = {}) => ({
  kind: "preview" as const, previewToken: "token", expectedCurrentRevisionId: "plan-past",
  proposedRevision: createTermActivityRevision(), impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] }, ...overrides,
});

function renderDriver(options: Parameters<typeof build>[0] = {}, props: Partial<Parameters<typeof ActiveTermDailyDriver>[0]> = {}) {
  const { activities, revisions, calendar } = build(options);
  const onApplied = vi.fn(async () => undefined);
  render(<ActiveTermDailyDriver calendar={calendar} termActivities={activities} revisionsByTermActivityId={revisions}
    today={today} timeZone="UTC" calendarSlots={[]} learningModuleLabels={new Map()}
    topicLabels={new Map([["topic-a", "Sampling"], ["topic-b", "Inference"]])} onApplied={onApplied} {...props} />);
  return { onApplied };
}

const pick = (name: string) => fireEvent.change(screen.getByLabelText("Meeting to correct"), { target: { value: name } });
const lastRequest = (mock: ReturnType<typeof vi.fn>) => (mock.mock.calls as unknown as [string, TermActivityRevisionPreviewRequest][])[0];

afterEach(() => { setMockBackend(null); vi.clearAllMocks(); });

describe("choosing the meeting to correct", () => {
  it("opens on the next meeting and lists the others, past ones marked", () => {
    renderDriver();
    const select = screen.getByLabelText("Meeting to correct") as HTMLSelectElement;
    expect(select.value).toBe("next");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Lecture 01 · 2027-02-03 · awaiting confirmation", "Lecture 02 · 2027-02-11", "Lecture 03 · 2027-02-18",
    ]);
  });

  it("previews a correction for the chosen past meeting, not the next one", async () => {
    const previewTermActivityRevision = vi.fn(async () => previewResult());
    setMockBackend({ previewTermActivityRevision });
    renderDriver();
    pick("past");
    fireEvent.click(screen.getByRole("button", { name: "Preview cancellation" }));
    await waitFor(() => expect(previewTermActivityRevision).toHaveBeenCalled());
    expect(lastRequest(previewTermActivityRevision)[0]).toBe("past");
  });

  it("follows the meeting the parent chooses, such as one opened from the calendar", () => {
    renderDriver({}, { correctionTargetId: "later" });
    expect((screen.getByLabelText("Meeting to correct") as HTMLSelectElement).value).toBe("later");
  });

  it("offers coverage only after the meeting has been held", () => {
    renderDriver();
    expect(screen.getByText("Coverage can be recorded once the meeting has been held.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Preview coverage" })).toBeNull();
    pick("past");
    expect(screen.getByRole("button", { name: "Preview coverage" })).toBeVisible();
  });

  it("groups the corrections by task under labelled groups", () => {
    renderDriver();
    for (const name of ["What was covered", "Cancel or move", "Topic actions", "Confirm as planned"]) {
      expect(screen.getByRole("group", { name })).toBeVisible();
    }
  });
});

describe("recording what was covered", () => {
  async function previewNotCovered(selectCarry: boolean) {
    const previewTermActivityRevision = vi.fn(async () => previewResult({ requiresPastConfirmation: true }));
    setMockBackend({ previewTermActivityRevision });
    renderDriver();
    pick("past");
    const row = screen.getByRole("group", { name: "Sampling · I · Introduced" });
    fireEvent.click(within(row).getByRole("radio", { name: "Not covered" }));
    if (selectCarry) fireEvent.change(screen.getByLabelText("Carry Sampling to"), { target: { value: "later" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview coverage" }));
    await screen.findByText("Review delivery correction");
    return previewTermActivityRevision;
  }

  it("marks the Topic action not covered on the delivered record and leaves the rest covered", async () => {
    const preview = await previewNotCovered(false);
    const request = lastRequest(preview)[1];
    expect(request.carryForward).toBeUndefined();
    expect(request.advancePointer).toBe("delivered");
    expect(request.topicActions).toEqual([
      expect.objectContaining({ topicVersionId: "topic-a", provenance: { delivery: { coverage: "not_covered" } } }),
      expect.objectContaining({ topicVersionId: "topic-b", provenance: null }),
    ]);
  });

  it("offers only later meetings that can take the action, and sends the carry with the preview", async () => {
    const previewTermActivityRevision = vi.fn(async () => previewResult());
    setMockBackend({ previewTermActivityRevision });
    renderDriver();
    pick("past");
    fireEvent.click(within(screen.getByRole("group", { name: "Sampling · I · Introduced" })).getByRole("radio", { name: "Not covered" }));
    const carry = screen.getByLabelText("Carry Sampling to");
    expect(within(carry).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Do not carry", "Lecture 02 · 2027-02-11", "Lecture 03 · 2027-02-18",
    ]);
    fireEvent.change(carry, { target: { value: "later" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview coverage" }));
    await screen.findByText("Review delivery correction");
    expect(lastRequest(previewTermActivityRevision)[1].carryForward).toEqual([{ topicVersionId: "topic-a", action: "introduced", targetTermActivityId: "later" }]);
    expect(screen.getByText("Sampling (I · Introduced) will be planned on Lecture 03 · 2027-02-18.")).toBeVisible();
  });

  it("does not offer a delivered meeting as a carry target", () => {
    renderDriver({ later: {} });
    pick("past");
    fireEvent.click(within(screen.getByRole("group", { name: "Sampling · I · Introduced" })).getByRole("radio", { name: "Not covered" }));
    expect(within(screen.getByLabelText("Carry Sampling to")).getAllByRole("option").map((option) => option.textContent))
      .toEqual(["Do not carry", "Lecture 02 · 2027-02-11"]);
  });

  it("shows a recorded not covered action as not covered", () => {
    renderDriver({ past: { topicActions: [
      createTermActivityRevisionTopicAction({ id: "d-a", topicVersionId: "topic-a", action: "introduced", provenance: { delivery: { coverage: "not_covered", carriedTo: "later" } } }),
    ] } });
    pick("past");
    const row = screen.getByRole("group", { name: "Sampling · I · Introduced" });
    expect(within(row).getByRole("radio", { name: "Not covered" })).toBeChecked();
    expect((screen.getByLabelText("Carry Sampling to") as HTMLSelectElement).value).toBe("later");
  });

  it("holds Apply until the past change is confirmed, then sends the confirmation", async () => {
    const applyTermActivityRevision = vi.fn(async () => ({
      kind: "applied" as const, termActivity: createTermActivity({ id: "past" }), revision: createTermActivityRevision({ title: "Lecture past" }),
    }));
    const previewTermActivityRevision = await previewNotCovered(true);
    setMockBackend({ previewTermActivityRevision, applyTermActivityRevision });
    const apply = screen.getByRole("button", { name: "Apply correction" });
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /already happened/ }));
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    await waitFor(() => expect(applyTermActivityRevision).toHaveBeenCalled());
    expect(lastRequest(applyTermActivityRevision)[1]).toMatchObject({ confirmedPast: true, previewToken: "token", advancePointer: "delivered" });
    expect(lastRequest(applyTermActivityRevision)[1].carryForward).toHaveLength(1);
  });

  it("does not ask for a confirmation when the server does not require one", async () => {
    setMockBackend({ previewTermActivityRevision: vi.fn(async () => previewResult()) });
    renderDriver();
    fireEvent.click(screen.getByRole("button", { name: "Preview cancellation" }));
    expect(await screen.findByRole("button", { name: "Apply correction" })).toBeEnabled();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("confirming meetings as planned", () => {
  const result = {
    kind: "preview" as const, previewToken: "bulk-token",
    meetings: [{ termActivityId: "past", title: "Lecture past", label: "Lecture 1", date: "2027-02-03" }],
    skipped: [{ termActivityId: "x", title: "Lecture x", label: "Lecture 0", date: "2027-02-02", reason: "cancelled" as const }],
    affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] },
  };

  it("previews the range, lists each meeting and skipped one, and applies with the preview token", async () => {
    const previewTermBulkConfirm = vi.fn(async () => result);
    const applyTermBulkConfirm = vi.fn(async () => ({ kind: "applied" as const, confirmed: result.meetings }));
    setMockBackend({ previewTermBulkConfirm, applyTermBulkConfirm });
    const { onApplied } = renderDriver();
    fireEvent.change(screen.getByLabelText("Confirm from"), { target: { value: "2027-02-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview confirm as planned" }));
    const review = await screen.findByRole("group", { name: "Review confirmation" });
    expect(previewTermBulkConfirm).toHaveBeenCalledWith(expect.any(String), { from: "2027-02-01", to: today });
    expect(within(review).getByText("Lecture 1 · 2027-02-03 · Lecture past")).toBeVisible();
    expect(within(review).getByText("Lecture 0 · 2027-02-02 · cancelled")).toBeVisible();
    expect(within(review).getByRole("region", { name: "Affects" })).toBeVisible();
    fireEvent.click(within(review).getByRole("button", { name: "Confirm meetings" }));
    await waitFor(() => expect(applyTermBulkConfirm).toHaveBeenCalledWith(expect.any(String), { from: "2027-02-01", to: today, previewToken: "bulk-token" }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(screen.getByText("Confirmed 1 meeting as planned.")).toBeInTheDocument();
  });

  it("needs both dates and an ordered range before it asks the server", () => {
    const previewTermBulkConfirm = vi.fn();
    setMockBackend({ previewTermBulkConfirm });
    renderDriver();
    fireEvent.click(screen.getByRole("button", { name: "Preview confirm as planned" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the first and last date.");
    fireEvent.change(screen.getByLabelText("Confirm from"), { target: { value: "2027-03-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview confirm as planned" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The last date must not be before the first date.");
    expect(previewTermBulkConfirm).not.toHaveBeenCalled();
  });

  it("does not offer Confirm meetings when nothing needs confirmation", async () => {
    setMockBackend({ previewTermBulkConfirm: vi.fn(async () => ({ ...result, meetings: [], skipped: [] })) });
    renderDriver();
    fireEvent.change(screen.getByLabelText("Confirm from"), { target: { value: "2027-02-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview confirm as planned" }));
    expect(await screen.findByText("No meeting in this range needs confirmation.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm meetings" })).toBeDisabled();
  });
});

describe("showing not covered actions", () => {
  const notCovered = (carriedTo?: string) => [
    createTermActivityRevisionTopicAction({ id: "n-a", topicVersionId: "topic-a", action: "introduced", provenance: { delivery: { coverage: "not_covered", ...(carriedTo ? { carriedTo } : {}) } } }),
    createTermActivityRevisionTopicAction({ id: "n-b", topicVersionId: "topic-b", action: "practiced" }),
  ];

  it("tags a not covered action on Today", () => {
    renderDriver({ next: { topicActions: notCovered() } });
    expect(screen.getByText("Sampling · introduced · not covered")).toBeVisible();
    expect(screen.getByText("Inference · practiced")).toBeVisible();
  });

  it("says in Changed from plan that an action was not covered and where it went", () => {
    renderDriver({ next: { topicActions: notCovered("later") } });
    expect(screen.getByText("Sampling introduction not covered in Lecture next, carried to Lecture 03 · 2027-02-18")).toBeVisible();
  });

  it("gives the bulk review focus when it opens", async () => {
    setMockBackend({ previewTermBulkConfirm: vi.fn(async () => ({
      kind: "preview" as const, previewToken: "t", meetings: [], skipped: [], affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] },
    })) });
    renderDriver();
    fireEvent.change(screen.getByLabelText("Confirm from"), { target: { value: "2027-02-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview confirm as planned" }));
    const review = await screen.findByRole("group", { name: "Review confirmation" });
    await waitFor(() => expect(document.activeElement).toBe(review));
  });
});

describe("changing a carried action back to covered", () => {
  it("warns that the planned copy stays on the later meeting", async () => {
    setMockBackend({ previewTermActivityRevision: vi.fn(async () => previewResult()) });
    renderDriver({ past: { topicActions: [
      createTermActivityRevisionTopicAction({ id: "d-a", topicVersionId: "topic-a", action: "introduced", provenance: { delivery: { coverage: "not_covered", carriedTo: "later" } } }),
    ] } });
    pick("past");
    expect(screen.getByLabelText("Carry Sampling to")).toBeDisabled();
    fireEvent.click(within(screen.getByRole("group", { name: "Sampling · I · Introduced" })).getByRole("radio", { name: "Covered" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview coverage" }));
    expect(await screen.findByText(/Sampling \(I · Introduced\) was carried to Lecture 03 · 2027-02-18\. This change does not remove the planned copy/)).toBeVisible();
  });
});
