// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMockBackend } from "@/lib/redesign-api-client";
import type { TermCalendarPreviewResponse, TermDto, TermMeetingPatternDto } from "@/lib/redesign-contract";
import EditCalendarPanel from "./EditCalendarPanel";

const pattern = (id: string, typeVersionId: string, label: string, days: string[], start: string, end: string): TermMeetingPatternDto => ({
  id, termId: "term-1", activityTypeVersionId: typeVersionId, label, daysOfWeek: days,
  startTimeLocal: start, endTimeLocal: end, timeZone: "America/New_York", startsOn: "2027-02-08", endsOn: "2027-05-14",
});

const term: TermDto = {
  id: "term-1", courseId: "course-1", institutionId: "inst", academicCalendarId: "cal", academicCalendarVersionId: "ver-1",
  institutionTermName: "Spring 2027", code: "SP27", name: "Spring 2027", startDate: "2027-02-08", endDate: "2027-05-14",
  meetingPattern: null, status: "active", closedAt: null, clonedFromId: null, archivedAt: null,
  meetingPatterns: [
    pattern("p1", "lec-v1", "Lecture", ["monday"], "09:00", "10:15"),
    pattern("p2", "lab-v1", "Lab", ["tuesday"], "14:00", "15:50"),
  ],
};

const preview = (overrides: Partial<TermCalendarPreviewResponse> = {}): TermCalendarPreviewResponse => ({
  kind: "preview", affectedMeetingCount: 0, previewToken: "token-1", expectedCurrentCalendarSlotCount: 20,
  calendarSlotCandidates: [], conflicts: [], warnings: [],
  affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] },
  scheduleEffects: [{ date: "2027-02-16", label: "Monday schedule", actualWeekday: 2, effectiveWeekday: 1, meets: ["Lecture"], gained: ["Lecture"], skipped: ["Lab"], blockedBy: null }],
  ...overrides,
});

function backend(extra: Record<string, unknown> = {}) {
  const previewTermCalendar = vi.fn<(termId: string, patterns: Array<Record<string, unknown>>) => Promise<TermCalendarPreviewResponse>>(async () => preview());
  const applyTermCalendar = vi.fn<(termId: string, input: { meetingPatterns: unknown[] }) => Promise<{ kind: "applied"; calendarSlotCount: number; warnings: string[] }>>(async () => ({ kind: "applied", calendarSlotCount: 22, warnings: [] }));
  setMockBackend({
    listActivityTypes: async () => [
      { id: "lec", behaviorFamily: "meeting", currentVersionId: "lec-v1", archivedAt: null },
      { id: "lab", behaviorFamily: "meeting", currentVersionId: "lab-v1", archivedAt: null },
      { id: "disc", behaviorFamily: "meeting", currentVersionId: "disc-v1", archivedAt: null },
    ],
    listCourseActivityTypeVersions: async () => [{ activityTypeVersionId: "lec-v1" }, { activityTypeVersionId: "lab-v1" }, { activityTypeVersionId: "disc-v1" }],
    listActivityTypeVersions: async (id: string) => [{ id: `${id}-v1`, activityTypeId: id, revision: 1, label: { lec: "Lecture", lab: "Lab", disc: "Discussion" }[id] }],
    previewTermCalendar, applyTermCalendar, ...extra,
  } as never);
  return { previewTermCalendar, applyTermCalendar };
}

async function open(onApplied = vi.fn()) {
  render(<EditCalendarPanel term={term} onApplied={onApplied} />);
  await screen.findByLabelText("Lecture Mon");
  return onApplied;
}
const previewButton = () => screen.getByRole("button", { name: "Preview calendar changes" });
const applyButton = () => screen.getByRole("button", { name: "Apply calendar changes" });

beforeEach(() => vi.clearAllMocks());
afterEach(() => setMockBackend(null));

describe("EditCalendarPanel", () => {
  it("links to meeting Activity Type creation when the Course has no meeting types", async () => {
    backend({ listActivityTypes: async () => [] });
    render(<EditCalendarPanel term={{ ...term, meetingPatterns: [] }} onApplied={vi.fn()} />);
    const link = await screen.findByRole("link", { name: "Add a meeting Activity Type" });
    expect(link).toHaveAttribute("href", "/courses/course-1#new-activity-type");
  });

  it("opens with the stored patterns and offers a type without a pattern", async () => {
    backend();
    await open();
    expect(screen.getByLabelText("Lecture Mon")).toBeChecked();
    expect(screen.getByLabelText("Lecture start time")).toHaveValue("09:00");
    expect(screen.getByLabelText("Lab Tue")).toBeChecked();
    expect(screen.getByLabelText("Lab end time")).toHaveValue("15:50");
    expect(screen.getByLabelText("Discussion Mon")).not.toBeChecked();
    expect(screen.getByLabelText("Lecture time zone")).toHaveValue("America/New_York");
    expect(screen.getByLabelText("Lab time zone")).toHaveValue("America/New_York");
    expect(previewButton()).toBeDisabled();
    expect(applyButton()).toBeDisabled();
  });

  it("preserves a saved window without an end time when its zone changes", async () => {
    const { previewTermCalendar } = backend();
    render(<EditCalendarPanel term={{
      ...term,
      meetingPatterns: [{ ...term.meetingPatterns![0], daysOfWeek: ["mon"], endTimeLocal: null }],
    }} onApplied={vi.fn()} />);
    expect(await screen.findByLabelText("Lecture Mon")).toBeChecked();
    fireEvent.change(screen.getByLabelText("Lecture time zone"), { target: { value: "America/Chicago" } });
    fireEvent.click(previewButton());
    await waitFor(() => expect(previewTermCalendar).toHaveBeenCalledWith(
      "term-1",
      [expect.objectContaining({ daysOfWeek: ["monday"], endTimeLocal: null, timeZone: "America/Chicago" })],
      ["p1"],
    ));
    expect(await screen.findByText(/Mon 09:00 \(America\/New_York\)/)).toBeInTheDocument();
  });

  it("shows what the change does to the Term's date order", async () => {
    const { previewTermCalendar } = backend();
    previewTermCalendar.mockResolvedValue(preview({ affects: { lostTopicActions: [], resolvedOrderFindings: [], modules: [], orderFindings: [{
      kind: "assessed_before_introduced", topicId: "t", topicTitle: "Sampling", termActivityIds: ["exam", "intro"], activityTitles: ["Exam", "Lecture"],
      dates: ["2027-02-15", "2027-02-22"], sentence: "Sampling is assessed before it is introduced.",
    }] } }));
    await open();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    fireEvent.click(previewButton());
    const result = await screen.findByRole("region", { name: "Calendar change preview" });
    expect(within(within(result).getByRole("region", { name: "Affects" })).getByText("Sampling is assessed before it is introduced.")).toBeInTheDocument();
  });

  it("previews only the edited pattern, shows swap effects, then applies the previewed patterns and refreshes", async () => {
    const { previewTermCalendar, applyTermCalendar } = backend();
    const onApplied = await open();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    expect(previewButton()).toBeEnabled();
    expect(applyButton()).toBeDisabled();
    fireEvent.click(previewButton());
    const expected = [{
      activityTypeVersionId: "lec-v1", label: "Lecture", daysOfWeek: ["monday", "wednesday"], startTimeLocal: "09:00",
      endTimeLocal: "10:15", timeZone: "America/New_York", startsOn: "2027-02-08", endsOn: "2027-05-14",
    }];
    await waitFor(() => expect(previewTermCalendar).toHaveBeenCalledWith("term-1", expected, ["p1", "p2"]));
    const result = await screen.findByRole("region", { name: "Calendar change preview" });
    expect(within(result).getByText(/2027-02-16 \(Tuesday\) follows the Monday schedule/)).toBeInTheDocument();
    expect(within(result).getByText(/adds Lecture; skips the usual Lab/)).toBeInTheDocument();
    fireEvent.click(applyButton());
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(applyTermCalendar).toHaveBeenCalledWith("term-1", { previewToken: "token-1", expectedCurrentCalendarSlotCount: 20, meetingPatterns: expected });
  });

  it("adds a pattern for a type with none, over the term's dates", async () => {
    const { previewTermCalendar } = backend();
    await open();
    fireEvent.click(screen.getByLabelText("Discussion Fri"));
    fireEvent.change(screen.getByLabelText("Discussion start time"), { target: { value: "13:00" } });
    fireEvent.change(screen.getByLabelText("Discussion end time"), { target: { value: "13:50" } });
    fireEvent.click(previewButton());
    await waitFor(() => expect(previewTermCalendar).toHaveBeenCalled());
    expect(previewTermCalendar.mock.calls[0]![1]).toEqual([expect.objectContaining({
      activityTypeVersionId: "disc-v1", daysOfWeek: ["friday"], startsOn: "2027-02-08", endsOn: "2027-05-14",
    })]);
  });

  it("changes the time zone of one pattern and leaves an unrelated type alone", async () => {
    const { previewTermCalendar } = backend();
    await open();
    fireEvent.change(screen.getByLabelText("Lab time zone"), { target: { value: "America/Chicago" } });
    fireEvent.click(previewButton());
    await waitFor(() => expect(previewTermCalendar).toHaveBeenCalled());
    expect(previewTermCalendar.mock.calls[0]![1].map((p) => [p.activityTypeVersionId, p.timeZone])).toEqual([["lab-v1", "America/Chicago"]]);
  });

  it("edits one of two saved windows by pattern ID and submits the full set for that version, keeping other zones", async () => {
    const windowed: TermDto = {
      ...term,
      meetingPatterns: [
        { ...pattern("w1", "lec-v1", "Lecture", ["monday"], "09:00", "10:15"), startsOn: "2027-02-08", endsOn: "2027-03-12" },
        { ...pattern("w2", "lec-v1", "Lecture", ["wednesday"], "11:00", "12:15"), timeZone: "America/Los_Angeles", startsOn: "2027-03-15", endsOn: "2027-05-14" },
        { ...pattern("p2", "lab-v1", "Lab", ["tuesday"], "14:00", "15:50"), timeZone: "America/Chicago" },
      ],
    };
    const { previewTermCalendar, applyTermCalendar } = backend();
    render(<EditCalendarPanel term={windowed} onApplied={vi.fn()} />);
    await screen.findByLabelText("Lecture (2027-02-08 to 2027-03-12) Mon");
    expect(screen.getByLabelText("Lecture (2027-03-15 to 2027-05-14) time zone")).toHaveValue("America/Los_Angeles");
    expect(screen.getByLabelText("Lab time zone")).toHaveValue("America/Chicago");
    fireEvent.change(screen.getByLabelText("Lecture (2027-02-08 to 2027-03-12) start time"), { target: { value: "09:30" } });
    fireEvent.click(previewButton());
    await waitFor(() => expect(previewTermCalendar).toHaveBeenCalled());
    const sent = previewTermCalendar.mock.calls[0]![1];
    expect(sent.map((p) => [p.activityTypeVersionId, p.startsOn, p.endsOn, p.startTimeLocal, p.timeZone])).toEqual([
      ["lec-v1", "2027-02-08", "2027-03-12", "09:30", "America/New_York"],
      ["lec-v1", "2027-03-15", "2027-05-14", "11:00", "America/Los_Angeles"],
    ]);
    const result = await screen.findByRole("region", { name: "Calendar change preview" });
    expect(within(result).getByText(/was Mon 09:00–10:15 \(America\/New_York\), now Mon 09:30–10:15 \(America\/New_York\)/)).toBeInTheDocument();
    fireEvent.click(applyButton());
    await waitFor(() => expect(applyTermCalendar).toHaveBeenCalled());
    expect(applyTermCalendar.mock.calls[0]![1].meetingPatterns).toEqual(sent);
  });

  it("shows before and after details for a weekday change and a singular meeting count", async () => {
    backend({ previewTermCalendar: vi.fn(async () => preview({ affectedMeetingCount: 1 })) });
    await open();
    fireEvent.click(screen.getByLabelText("Lecture Mon"));
    fireEvent.click(screen.getByLabelText("Lecture Thu"));
    fireEvent.click(previewButton());
    const result = await screen.findByRole("region", { name: "Calendar change preview" });
    expect(within(result).getByText(/was Mon 09:00–10:15 \(America\/New_York\), now Thu 09:00–10:15 \(America\/New_York\)/)).toBeInTheDocument();
    expect(within(result).getByText(/1 meeting sits on a date that would be removed\./)).toBeInTheDocument();
  });

  it("treats an edit after the preview as stale", async () => {
    backend();
    await open();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    fireEvent.click(previewButton());
    await screen.findByRole("region", { name: "Calendar change preview" });
    expect(applyButton()).toBeEnabled();
    fireEvent.click(screen.getByLabelText("Lecture Fri"));
    expect(applyButton()).toBeDisabled();
    expect(screen.getByText(/You changed the pattern after this preview/)).toBeInTheDocument();
  });

  it("blocks apply on a conflict but only reports a holiday-skipped meeting", async () => {
    const { applyTermCalendar } = backend({
      previewTermCalendar: vi.fn(async () => preview({
        conflicts: [
          { code: "meeting_day_blocked", date: "2027-02-15", meetingRoleKey: "lec-v1", message: "Lecture skipped on 2027-02-15: Presidents Day" },
        ],
      })),
    });
    await open();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    fireEvent.click(previewButton());
    await screen.findByText(/Lecture skipped on 2027-02-15/);
    expect(applyButton()).toBeEnabled();

    setMockBackend({
      previewTermCalendar: vi.fn(async () => preview({
        affectedMeetingCount: 2,
        conflicts: [{ code: "referenced_slots_removed", date: "2027-02-10", meetingRoleKey: null, message: "Cannot remove calendar date 2027-02-10: 2 affected meetings, 0 calendar exceptions, 0 Sessions." }],
      })),
      applyTermCalendar,
    } as never);
    fireEvent.click(screen.getByLabelText("Lecture Fri"));
    fireEvent.click(previewButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot remove calendar date 2027-02-10");
    expect(applyButton()).toBeDisabled();
  });

  it("requires a fresh preview when the Term changed since the preview", async () => {
    const applyTermCalendar = vi.fn(async () => { throw Object.assign(new Error("Preview token mismatch"), { status: 409 }); });
    const { previewTermCalendar } = backend({ applyTermCalendar });
    const onApplied = await open();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    fireEvent.click(previewButton());
    await screen.findByRole("region", { name: "Calendar change preview" });
    fireEvent.click(applyButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("The Term changed since this preview. Preview again.");
    expect(onApplied).not.toHaveBeenCalled();
    expect(applyButton()).toBeDisabled();
    fireEvent.click(previewButton());
    await waitFor(() => expect(previewTermCalendar).toHaveBeenCalledTimes(2));
    expect(applyButton()).toBeEnabled();
  });

  it("shows a refused apply that names removed dates", async () => {
    backend({ applyTermCalendar: vi.fn(async () => { throw Object.assign(new Error("Cannot remove calendar date 2027-02-10: 1 affected meetings"), { status: 409 }); }) });
    await open();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    fireEvent.click(previewButton());
    await screen.findByRole("region", { name: "Calendar change preview" });
    fireEvent.click(applyButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot remove calendar date 2027-02-10");
  });

  it("does not drop an emptied row of a stored pattern silently", async () => {
    const { previewTermCalendar } = backend();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Clear Lab meeting pattern" }));
    expect(screen.getByText(/A saved meeting pattern can be changed but not removed here/)).toBeInTheDocument();
    expect(previewButton()).toBeDisabled();
    expect(previewTermCalendar).not.toHaveBeenCalled();
  });

  it("hides the preview and disables Apply once an extra row is incomplete or a saved row is emptied", async () => {
    backend();
    await open();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    fireEvent.click(previewButton());
    await screen.findByRole("region", { name: "Calendar change preview" });
    expect(applyButton()).toBeEnabled();
    fireEvent.click(screen.getByLabelText("Discussion Mon"));
    expect(applyButton()).toBeDisabled();
    expect(previewButton()).toBeDisabled();
    expect(screen.queryByRole("region", { name: "Calendar change preview" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Discussion Mon"));
    expect(screen.getByRole("region", { name: "Calendar change preview" })).toBeInTheDocument();
    expect(applyButton()).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Clear Lab meeting pattern" }));
    expect(applyButton()).toBeDisabled();
    expect(screen.queryByRole("region", { name: "Calendar change preview" })).not.toBeInTheDocument();
  });

  it("offers a reload that names the discarded edits when the saved windows changed", async () => {
    const previewTermCalendar = vi.fn(async () => { throw Object.assign(new Error("The saved meeting windows changed since they were loaded"), { status: 409 }); });
    backend({ previewTermCalendar });
    const onReload = vi.fn();
    render(<EditCalendarPanel term={term} onApplied={vi.fn()} onReload={onReload} />);
    await screen.findByLabelText("Lecture Mon");
    expect(screen.queryByRole("button", { name: /Reload saved windows/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    fireEvent.click(previewButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("out of date");
    expect(previewButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reload saved windows and discard my edits" }));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Lecture Wed")).not.toBeChecked();
    expect(screen.queryByRole("button", { name: /Reload saved windows/ })).not.toBeInTheDocument();
  });

  it("previews with Enter from a field", async () => {
    const { previewTermCalendar } = backend();
    await open();
    fireEvent.click(screen.getByLabelText("Lecture Wed"));
    fireEvent.submit(screen.getByRole("form", { name: "Edit calendar" }));
    await waitFor(() => expect(previewTermCalendar).toHaveBeenCalled());
  });

  it("falls back to the stored patterns' types when course types fail to load", async () => {
    backend({ listActivityTypes: async () => { throw new Error("down"); } });
    await open();
    expect(screen.getByLabelText("Lab Tue")).toBeChecked();
    expect(screen.queryByLabelText("Discussion Mon")).toBeNull();
  });
});
