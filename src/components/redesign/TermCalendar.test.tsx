// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMockBackend } from "@/lib/redesign-api-client";
import type { ArtifactDto, CalendarSlotDto, CourseDto, TermDto, TermMeetingPatternDto } from "@/lib/redesign-contract";
import { createCourseworkRevisionDetail, createTermActivityMilestone, createMeetingRevisionDetail, createTermActivity, createTermActivityRevision, createTermActivityRevisionTopicAction } from "@/lib/redesign-fixtures";
import TermCalendar from "./TermCalendar";

const ZONE = "America/New_York";
const LECTURE = "type-lecture";
const LAB = "type-lab";

const course = { id: "course-1", number: "DS 100", title: "Data Science" } as CourseDto;

function term(overrides: Partial<TermDto> = {}): TermDto {
  const patterns: TermMeetingPatternDto[] = [LECTURE, LAB].map((type) => ({
    id: `p-${type}`, termId: "term-1", activityTypeVersionId: type, label: type === LAB ? "Lab" : "Lecture",
    daysOfWeek: type === LAB ? ["tuesday"] : ["tuesday", "thursday"], startTimeLocal: "10:00", endTimeLocal: "11:00",
    timeZone: ZONE, startsOn: "2026-02-02", endsOn: "2026-03-31",
  }));
  return {
    id: "term-1", courseId: "course-1", institutionId: "i", academicCalendarId: "c", code: "SP26", name: "Spring 2026",
    startDate: "2026-02-02", endDate: "2026-03-31", meetingPattern: null, meetingPatterns: patterns, status: "active",
    closedAt: null, clonedFromId: null, archivedAt: null, ...overrides,
  };
}

const slots: CalendarSlotDto[] = ["2026-02-03", "2026-02-05", "2026-02-10", "2026-02-12"].map((date) => ({
  id: `slot-${date}`, termId: "term-1", academicCalendarEventId: null, date, slotType: "class_day", label: null,
  source: null, instructionalCapacity: "normal", capacitySource: "baseline", capacityReason: null,
}));

/** `number` is the stored series number; every lecture has module ordinal 1, so a label cannot come from it. */
function lecture(id: string, number: number | null, date: string, status = "scheduled", delivered = false) {
  const planned = createTermActivityRevision({
    id: `${id}-p`, termActivityId: id, title: `Intro ${number}`, summary: "Bring the worked examples.", milestones: [], topicActions: [],
    detail: createMeetingRevisionDetail({ startsAt: `${date}T15:00:00Z`, endsAt: `${date}T16:15:00Z`, status }),
  });
  const deliveredRevision = delivered ? { ...planned, id: `${id}-d`, revision: 2 } : null;
  return {
    activity: createTermActivity({ id, activityTypeVersionId: LECTURE, adoptedLabel: "Lecture", ordinal: 1, meetingSeriesId: "series-lecture", seriesNumber: number, lifecycleState: null, plannedRevisionId: planned.id, deliveredRevisionId: deliveredRevision?.id ?? null }),
    pair: { planned, delivered: deliveredRevision },
  };
}

type Meetings = ReturnType<typeof lecture>[];

function defaultMeetings(): Meetings {
  return [lecture("l6", 6, "2026-02-03"), lecture("l7", 7, "2026-02-05", "canceled"), lecture("l8", 8, "2026-02-10")];
}

function calendarElement(options: { today: string; term?: TermDto; onApplied?: () => Promise<void>; meetings?: Meetings; slots?: CalendarSlotDto[]; teachingDaySwaps?: NonNullable<CalendarSlotDto["teachingDaySwap"]>[] }) {
  const meetings = options.meetings ?? defaultMeetings();
  return (
    <TermCalendar
      term={options.term ?? term()}
      course={course}
      siblingTerms={[term()]}
      today={options.today}
      timeZone={ZONE}
      calendarSlots={options.slots ?? slots}
      teachingDaySwaps={options.teachingDaySwaps}
      exceptions={[]}
      termActivities={meetings.map((meeting) => meeting.activity)}
      revisionsByTermActivityId={Object.fromEntries(meetings.map((meeting) => [meeting.activity.id, meeting.pair]))}
      learningModuleLabels={new Map([["work-module", "Data analysis"]])}
      topicLabels={new Map([["work-topic", "Sampling"]])}
      onApplied={options.onApplied ?? (async () => {})}
    />
  );
}

async function renderCalendar(options: { today: string; term?: TermDto; onApplied?: () => Promise<void>; meetings?: Meetings; slots?: CalendarSlotDto[]; teachingDaySwaps?: NonNullable<CalendarSlotDto["teachingDaySwap"]>[] }) {
  const view = render(calendarElement(options));
  await act(async () => {});
  return view;
}

beforeEach(() => {
  setMockBackend({ listArtifactsForTopicVersion: vi.fn(async () => []) });
});
afterEach(() => {
  cleanup();
  setMockBackend(null);
});

describe("times in the Term's zone, not the browser's", () => {
  const originalZone = process.env.TZ;
  beforeEach(() => { process.env.TZ = "Pacific/Honolulu"; });
  afterEach(() => { if (originalZone === undefined) delete process.env.TZ; else process.env.TZ = originalZone; });

  async function openInspector() {
    const preview = vi.fn(async () => ({ previewToken: "tok", expectedCurrentRevisionId: "l6-p", impact: { issues: [], topicActionDuplicates: [] } }));
    setMockBackend({ listArtifactsForTopicVersion: vi.fn(async () => []), previewTermActivityRevision: preview as never });
    await renderCalendar({ today: "2026-02-04" });
    fireEvent.click(within(screen.getByRole("region", { name: "Tue, Feb 3" })).getByRole("button", { name: /Lecture 06/ }));
    await act(async () => {});
    return { preview, dialog: screen.getByRole("dialog", { name: "Intro 6" }) };
  }

  it("runs the test with a browser zone that differs from the Term zone", () => {
    expect(new Date("2026-02-03T15:00:00Z").getHours()).toBe(5);
  });

  it("shows the start and end in the Term zone with the zone beside the inputs", async () => {
    const { dialog } = await openInspector();
    expect((within(dialog).getByLabelText("Meeting start") as HTMLInputElement).value).toBe("2026-02-03T10:00");
    expect((within(dialog).getByLabelText("Meeting end") as HTMLInputElement).value).toBe("2026-02-03T11:15");
    expect(within(dialog).getByTestId("meeting-start-zone").textContent).toBe("America/New York (EST)");
    expect(within(dialog).getByTestId("meeting-end-zone").textContent).toBe("America/New York (EST)");
  });

  it("previews an unchanged time as the exact recorded instants", async () => {
    const { dialog, preview } = await openInspector();
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview move" }));
    await waitFor(() => expect(preview).toHaveBeenCalled());
    const detail = (preview.mock.calls[0] as unknown as [string, { detail: { startsAt: string; endsAt: string; calendarSlotId: string | null } }])[1].detail;
    expect(detail).toMatchObject({ startsAt: "2026-02-03T15:00:00.000Z", endsAt: "2026-02-03T16:15:00.000Z", calendarSlotId: "slot-2026-02-03" });
  });

  it("reads an edited time on the Term clock", async () => {
    const { dialog, preview } = await openInspector();
    fireEvent.change(within(dialog).getByLabelText("Meeting start"), { target: { value: "2026-02-05T13:00" } });
    fireEvent.change(within(dialog).getByLabelText("Meeting end"), { target: { value: "2026-02-05T14:15" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview move" }));
    await waitFor(() => expect(preview).toHaveBeenCalled());
    const detail = (preview.mock.calls[0] as unknown as [string, { detail: { startsAt: string; endsAt: string; calendarSlotId: string | null } }])[1].detail;
    expect(detail).toMatchObject({ startsAt: "2026-02-05T18:00:00.000Z", endsAt: "2026-02-05T19:15:00.000Z", calendarSlotId: "slot-2026-02-05" });
  });

  it("refuses a time the spring-forward change skips", async () => {
    const { dialog, preview } = await openInspector();
    fireEvent.change(within(dialog).getByLabelText("Meeting start"), { target: { value: "2026-03-08T02:30" } });
    fireEvent.change(within(dialog).getByLabelText("Meeting end"), { target: { value: "2026-03-08T03:30" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview move" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/America\/New York \(EST\)/);
    expect(preview).not.toHaveBeenCalled();
  });
});

describe("Topics link, weekend dates, and focus after delivery", () => {
  it("links Topics to the course Topics browser", async () => {
    await renderCalendar({ today: "2026-02-04" });
    expect(screen.getByRole("link", { name: "Topics" }).getAttribute("href")).toBe("/courses/course-1#topics");
  });

  it("shows an explicit weekend date picked in Whole term", async () => {
    await renderCalendar({ today: "2026-01-10", term: term({ status: "planned" }) });
    fireEvent.click(screen.getByRole("button", { name: /^Sat, Feb 7/ }));
    expect(screen.getByRole("button", { name: "Work week", pressed: true })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Sat, Feb 7" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Mon, Feb 2" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Sun, Feb 8" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("region", { name: "Mon, Feb 9" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByRole("region", { name: "Mon, Jan 26" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Sat, Feb 7" })).toBeNull();
  });

  it("still opens the coming work week when today is a weekend", async () => {
    await renderCalendar({ today: "2026-02-07" });
    expect(screen.getByRole("region", { name: "Mon, Feb 9" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Sat, Feb 7" })).toBeNull();
  });

  async function deliverFromAttention(moveTo: string | null) {
    const preview = vi.fn(async () => ({ previewToken: "tok", expectedCurrentRevisionId: "l6-p", impact: { issues: [], topicActionDuplicates: [] } }));
    const apply = vi.fn(async () => ({}));
    setMockBackend({ listArtifactsForTopicVersion: vi.fn(async () => []), previewTermActivityRevision: preview as never, applyTermActivityRevision: apply as never });
    let rerender: (meetings: Meetings) => void = () => {};
    const onApplied = vi.fn(async () => {
      // The reload brings back the meeting as delivered, on its own date or on a later one.
      const delivered = lecture("l6", 6, moveTo ?? "2026-02-03", "scheduled", true);
      rerender([delivered, lecture("l7", 7, "2026-02-05", "canceled"), lecture("l8", 8, "2026-02-10")]);
    });
    const view = await renderCalendar({ today: "2026-02-04", onApplied });
    rerender = (meetings) => view.rerender(calendarElement({ today: "2026-02-04", onApplied, meetings }));
    const attention = within(screen.getByRole("region", { name: "Needs attention" }));
    const trigger = attention.getByRole("button", { name: /Lecture 06/ });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm delivery" }));
    await screen.findByText(/adds a delivered revision/i);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    return trigger;
  }

  it("returns focus to the meeting's calendar entry when the attention item that opened it is gone", async () => {
    const trigger = await deliverFromAttention(null);
    expect(trigger.isConnected).toBe(false);
    const entry = within(screen.getByRole("region", { name: "Tue, Feb 3" })).getByRole("button", { name: /Lecture 06/ });
    await waitFor(() => expect(document.activeElement).toBe(entry));
  });

  it("returns focus to the calendar heading when the meeting is no longer on screen", async () => {
    const trigger = await deliverFromAttention("2026-03-03");
    expect(trigger.isConnected).toBe(false);
    expect(screen.queryByRole("button", { name: /Lecture 06/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Spring 2026" })));
  });
});

describe("TermCalendar", () => {
  it("starts on Work week on a phone and respects an explicit Whole term choice", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 47.99rem)" }));
    try {
      await renderCalendar({ today: "2026-01-10", term: term({ status: "planned" }) });
      expect(screen.getByRole("button", { name: "Work week", pressed: true })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Whole term" }));
      expect(screen.getByRole("region", { name: "February 2026" })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens an upcoming Term on Whole term with every month and no Student view toggle", async () => {
    await renderCalendar({ today: "2026-01-10", term: term({ status: "planned" }) });
    expect(screen.getByRole("button", { name: "Whole term", pressed: true })).toBeTruthy();
    expect(screen.getByRole("region", { name: "February 2026" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "March 2026" })).toBeTruthy();
    expect(screen.queryByText(/student view/i)).toBeNull();
  });

  it("opens an active Term on Friday on the current work week", async () => {
    await renderCalendar({ today: "2026-02-06" });
    expect(screen.getByRole("button", { name: "Work week", pressed: true })).toBeTruthy();
    for (const label of ["Mon, Feb 2", "Tue, Feb 3", "Wed, Feb 4", "Thu, Feb 5", "Fri, Feb 6"]) {
      expect(screen.getByRole("region", { name: label })).toBeTruthy();
    }
    expect(screen.queryByRole("region", { name: "Mon, Feb 9" })).toBeNull();
  });

  it("shows Friday and the following week in Rolling days and keeps the selected date across views", async () => {
    await renderCalendar({ today: "2026-02-06" });
    fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
    fireEvent.change(screen.getByLabelText("Rolling days duration"), { target: { value: "10" } });
    expect(screen.getByRole("region", { name: "Fri, Feb 6" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Fri, Feb 13" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Work week" }));
    expect(screen.getByRole("region", { name: "Mon, Feb 2" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("region", { name: "Mon, Feb 9" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByRole("region", { name: "Mon, Feb 2" })).toBeTruthy();
  });

  it("shows the scheduled lecture and the missing lab on the same day", async () => {
    await renderCalendar({ today: "2026-02-02" });
    const day = screen.getByRole("region", { name: "Tue, Feb 3" });
    expect(within(day).getByText("Lecture 06")).toBeTruthy();
    expect(within(day).getByText(/no lab scheduled/i)).toBeTruthy();
  });

  it("keeps a cancelled meeting's number and date and does not renumber the next lecture", async () => {
    await renderCalendar({ today: "2026-02-02" });
    const thursday = screen.getByRole("region", { name: "Thu, Feb 5" });
    expect(within(thursday).getByText("Lecture 07")).toBeTruthy();
    expect(within(thursday).getByText("Cancelled")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(within(screen.getByRole("region", { name: "Tue, Feb 10" })).getByText("Lecture 08")).toBeTruthy();
  });

  it("shows a tentative number before the Term is activated and marks it as tentative", async () => {
    await renderCalendar({
      today: "2026-02-02",
      term: term({ status: "planned" }),
      meetings: [lecture("a", null, "2026-02-05"), lecture("b", null, "2026-02-03")],
    });
    fireEvent.click(screen.getByRole("button", { name: "Work week" }));
    const tuesday = screen.getByRole("region", { name: "Tue, Feb 3" });
    expect(within(tuesday).getByText("Lecture 01")).toBeTruthy();
    expect(within(tuesday).getByText("tentative")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Thu, Feb 5" })).getByText("Lecture 02")).toBeTruthy();
  });

  it("flags a past meeting that is awaiting confirmation and lists it for attention", async () => {
    await renderCalendar({ today: "2026-02-04" });
    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(within(attention).getByText("Awaiting confirmation")).toBeTruthy();
    expect(within(attention).getByRole("button", { name: /Lecture 06/ })).toBeTruthy();
  });

  it("opens an accessible inspector, closes on Escape, and returns focus to the event", async () => {
    await renderCalendar({ today: "2026-02-04" });
    const event = within(screen.getByRole("region", { name: "Tue, Feb 3" })).getByRole("button", { name: /Lecture 06/ });
    event.focus();
    fireEvent.click(event);
    const dialog = screen.getByRole("dialog", { name: "Intro 6" });
    expect(within(dialog).getByText("Bring the worked examples.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Confirm delivery" })).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(event));
  });

  it("confirms delivery through preview and apply, as a delivered revision", async () => {
    const preview = vi.fn(async () => ({ previewToken: "tok", expectedCurrentRevisionId: null, impact: { issues: [], topicActionDuplicates: [] } }));
    const apply = vi.fn(async () => ({}));
    setMockBackend({ listArtifactsForTopicVersion: vi.fn(async () => []), previewTermActivityRevision: preview as never, applyTermActivityRevision: apply as never });
    const onApplied = vi.fn(async () => {});
    const meetings = defaultMeetings();
    meetings[0].pair.planned.milestones = [createTermActivityMilestone()];
    await renderCalendar({ today: "2026-02-04", onApplied, meetings });
    fireEvent.click(within(screen.getByRole("region", { name: "Tue, Feb 3" })).getByRole("button", { name: /Lecture 06/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delivery" }));
    await screen.findByText(/adds a delivered revision/i);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(apply).toHaveBeenCalled());
    expect(preview).toHaveBeenCalledWith("l6", expect.objectContaining({ advancePointer: "delivered", milestones: undefined }));
    expect(apply).toHaveBeenCalledWith("l6", expect.objectContaining({ advancePointer: "delivered", previewToken: "tok", milestones: undefined }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("holds Apply on a past meeting change until it is confirmed, and shows what the change affects", async () => {
    const preview = vi.fn(async () => ({
      previewToken: "tok", expectedCurrentRevisionId: null, requiresPastConfirmation: true, impact: { issues: [], topicActionDuplicates: [] },
      affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] },
    }));
    const apply = vi.fn(async () => ({}));
    setMockBackend({ listArtifactsForTopicVersion: vi.fn(async () => []), previewTermActivityRevision: preview as never, applyTermActivityRevision: apply as never });
    await renderCalendar({ today: "2026-02-04" });
    fireEvent.click(within(screen.getByRole("region", { name: "Tue, Feb 3" })).getByRole("button", { name: /Lecture 06/ }));
    fireEvent.click(screen.getByRole("button", { name: "Mark cancelled" }));
    await screen.findByText(/adds a delivered revision/i);
    expect(screen.getByText("Nothing in the teaching plan is affected.")).toBeTruthy();
    const applyButton = screen.getByRole("button", { name: "Apply" });
    expect((applyButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /already happened/ }));
    fireEvent.click(applyButton);
    await waitFor(() => expect(apply).toHaveBeenCalledWith("l6", expect.objectContaining({ confirmedPast: true, previewToken: "tok" })));
  });

  it("marks a not covered Topic action on the meeting card and in the inspector", async () => {
    setMockBackend({ listArtifactsForTopicVersion: vi.fn(async () => []) });
    const meetings = defaultMeetings();
    meetings[2].pair.planned.topicActions = [createTermActivityRevisionTopicAction({
      id: "nc", topicVersionId: "topic-a", action: "introduced", provenance: { delivery: { coverage: "not_covered" } },
    })];
    await renderCalendar({ today: "2026-02-04", meetings });
    const next = screen.getByRole("region", { name: "Today or next meeting" });
    expect(within(next).getByText(/\(not covered\)/)).toBeTruthy();
    fireEvent.click(within(next).getAllByRole("button")[0]);
    expect(await screen.findByText("· not covered")).toBeTruthy();
  });

  it("surfaces the next meeting with its notes and controls for phones", async () => {
    await renderCalendar({ today: "2026-02-04" });
    const card = screen.getByRole("region", { name: "Today or next meeting" });
    expect(within(card).getByText(/Next meeting/)).toBeTruthy();
    expect(within(card).getByText("Bring the worked examples.")).toBeTruthy();
    expect(within(card).getByRole("button", { name: /delivery controls/i })).toBeTruthy();
  });
});

describe("explicit weekend selection", () => {
  it("survives view switches and clears on Today", async () => {
    await renderCalendar({ today: "2026-01-10", term: term({ status: "planned" }) });
    fireEvent.click(screen.getByRole("button", { name: /^Sat, Feb 7/ }));
    expect(screen.getByRole("region", { name: "Sat, Feb 7" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
    fireEvent.click(screen.getByRole("button", { name: "Work week" }));
    expect(screen.getByRole("region", { name: "Mon, Feb 2" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Sat, Feb 7" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Sun, Feb 8" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.queryByRole("region", { name: "Sat, Feb 7" })).toBeNull();
  });

  it("clears on Today from Whole term", async () => {
    await renderCalendar({ today: "2026-02-04", term: term({ status: "planned" }) });
    fireEvent.click(screen.getByRole("button", { name: /^Sat, Feb 7/ }));
    fireEvent.click(screen.getByRole("button", { name: "Whole term" }));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByRole("button", { name: "Work week", pressed: true })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Sat, Feb 7" })).toBeNull();
    expect(screen.getByRole("region", { name: "Wed, Feb 4" })).toBeTruthy();
  });
});

describe("inspector focus around the review panel", () => {
  async function openLecture() {
    setMockBackend({
      listArtifactsForTopicVersion: vi.fn(async () => []),
      previewTermActivityRevision: vi.fn(async () => ({ previewToken: "tok", expectedCurrentRevisionId: "l6-p", impact: { issues: [], topicActionDuplicates: [] } })) as never,
    });
    await renderCalendar({ today: "2026-02-04" });
    fireEvent.click(within(screen.getByRole("region", { name: "Tue, Feb 3" })).getByRole("button", { name: /Lecture 06/ }));
    await act(async () => {});
    return screen.getByRole("dialog", { name: "Intro 6" });
  }

  it.each([
    ["Confirm delivery", "Confirm delivery"],
    ["Mark cancelled", "Mark cancelled"],
    ["Preview move", "Preview move"],
  ])("focuses the review panel after %s and returns focus to that control on Keep editing", async (name, label) => {
    const dialog = await openLecture();
    const control = within(dialog).getByRole("button", { name });
    control.focus();
    fireEvent.click(control);
    const review = await within(dialog).findByRole("group", { name: "Review delivery change" });
    await waitFor(() => expect(document.activeElement).toBe(review));
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: label })));
  });
});

describe("teaching-day swap on the Term calendar", () => {
  // Tuesday 2026-02-10 follows Monday's schedule. The course meets Monday only.
  const swapSlots: CalendarSlotDto[] = ["2026-02-09", "2026-02-10", "2026-02-11"].map((date) => ({
    id: `slot-${date}`, termId: "term-1", academicCalendarEventId: date === "2026-02-10" ? "event-swap" : null, date,
    effectiveWeekday: date === "2026-02-10" ? 1 : new Date(`${date}T12:00:00Z`).getUTCDay(),
    teachingDaySwap: date === "2026-02-10"
      ? { sourceEventId: "event-swap", actualDate: date, actualWeekday: 2, effectiveWeekday: 1, label: "Monday schedule" }
      : null,
    slotType: "class_day", label: null, source: null, instructionalCapacity: "normal", capacitySource: "baseline", capacityReason: null,
  }));
  const mondayOnly = term({
    meetingPatterns: [{ id: "p-mon", termId: "term-1", activityTypeVersionId: LECTURE, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "10:00", endTimeLocal: "11:00", timeZone: ZONE, startsOn: "2026-02-02", endsOn: "2026-03-31" }],
  });

  it("puts the missing Monday lecture in the Tuesday date cell and labels the swap", async () => {
    await renderCalendar({ today: "2026-02-10", term: mondayOnly, slots: swapSlots, meetings: [lecture("l1", 1, "2026-02-09")] });
    const tuesday = screen.getByRole("region", { name: "Tue, Feb 10" });
    expect(within(tuesday).getByText("Follows Monday schedule")).toBeTruthy();
    expect(within(tuesday).getByText(/no lecture scheduled/i)).toBeTruthy();
    expect(within(tuesday).getByText(/no lecture scheduled \(10:00\)/i)).toBeTruthy();
    // The unswapped Wednesday expects nothing, and the Monday meeting is not a gap.
    expect(within(screen.getByRole("region", { name: "Wed, Feb 11" })).queryByText(/no lecture scheduled/i)).toBeNull();
    expect(within(screen.getByRole("region", { name: "Mon, Feb 9" })).queryByText(/no lecture scheduled/i)).toBeNull();
  });

  it("fills the swap-date gap with a lecture held on that Tuesday", async () => {
    await renderCalendar({ today: "2026-02-10", term: mondayOnly, slots: swapSlots, meetings: [lecture("l1", 1, "2026-02-09"), lecture("l2", 2, "2026-02-10")] });
    const tuesday = screen.getByRole("region", { name: "Tue, Feb 10" });
    expect(within(tuesday).queryByText(/no lecture scheduled/i)).toBeNull();
    expect(within(tuesday).getByRole("button", { name: /Lec(ture)? 0?2\b/ })).toBeTruthy();
  });
});

describe("a time that fits two pattern zones", () => {
  // 2026-02-17T03:30Z is Monday Feb 16 22:30 in New York and Tuesday Feb 17 16:30 in Auckland.
  const zonePattern = (id: string, day: string, timeZone: string): TermMeetingPatternDto => ({
    id, termId: "term-1", activityTypeVersionId: LECTURE, label: "Lecture", daysOfWeek: [day],
    startTimeLocal: "10:00", endTimeLocal: "11:00", timeZone, startsOn: "2026-02-02", endsOn: "2026-03-31",
  });
  // The Auckland pattern sorts first, so a move with no date preference lands on Tuesday.
  const twoZones = term({ meetingPatterns: [zonePattern("p-a", "tuesday", "Pacific/Auckland"), zonePattern("p-z", "monday", ZONE)] });
  const twoSlots: CalendarSlotDto[] = ["2026-02-16", "2026-02-17"].map((date) => ({ ...slots[0]!, id: `slot-${date}`, date }));
  const held = () => {
    const entry = lecture("l1", 1, "2026-02-16");
    entry.pair.planned!.detail = createMeetingRevisionDetail({ startsAt: "2026-02-17T03:30:00Z", endsAt: "2026-02-17T04:30:00Z", status: "scheduled", calendarSlotId: "slot-2026-02-16" });
    return entry;
  };

  it("sends the slot of the date the instructor typed", async () => {
    const preview = vi.fn(async () => ({ previewToken: "tok", expectedCurrentRevisionId: "l1-p", impact: { issues: [], topicActionDuplicates: [] } }));
    setMockBackend({ listArtifactsForTopicVersion: vi.fn(async () => []), previewTermActivityRevision: preview as never });
    await renderCalendar({ today: "2026-02-16", term: twoZones, slots: twoSlots, meetings: [held()] });
    fireEvent.click(within(screen.getByRole("region", { name: "Mon, Feb 16" })).getByRole("button", { name: /Lecture/ }));
    await act(async () => {});
    const dialog = screen.getByRole("dialog");
    expect((within(dialog).getByLabelText("Meeting start") as HTMLInputElement).value).toBe("2026-02-16T22:30");
    fireEvent.change(within(dialog).getByLabelText("Meeting start"), { target: { value: "2026-02-16T22:45" } });
    fireEvent.change(within(dialog).getByLabelText("Meeting end"), { target: { value: "2026-02-16T23:45" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview move" }));
    await waitFor(() => expect(preview).toHaveBeenCalled());
    const detail = (preview.mock.calls[0] as unknown as [string, { detail: { startsAt: string; calendarSlotId: string | null } }])[1].detail;
    expect(detail).toMatchObject({ startsAt: "2026-02-17T03:45:00.000Z", calendarSlotId: "slot-2026-02-16" });
  });
});

describe("a pinned swap that disagrees with the slot's swap", () => {
  it("labels the date with the pinned swap's weekday", async () => {
    // The slot says Monday's schedule; the pinned calendar says Wednesday's.
    const stale: CalendarSlotDto[] = slots.map((entry) => entry.date === "2026-02-10"
      ? { ...entry, teachingDaySwap: { sourceEventId: "old", actualDate: "2026-02-10", actualWeekday: 2, effectiveWeekday: 1, label: "Monday schedule" } }
      : entry);
    const pinned = { sourceEventId: "new", actualDate: "2026-02-10", actualWeekday: 2, effectiveWeekday: 3, label: "Wednesday schedule" };
    await renderCalendar({ today: "2026-02-09", slots: stale, teachingDaySwaps: [pinned] });
    const tuesday = screen.getByRole("region", { name: "Tue, Feb 10" });
    expect(within(tuesday).getByText("Follows Wednesday schedule")).toBeTruthy();
    expect(within(tuesday).queryByText("Follows Monday schedule")).toBeNull();
  });
});

describe("calendar work windows", () => {
  const release = createTermActivityMilestone({ role: "release", occursAt: "2026-02-05T15:00:00Z" });
  const phase = createTermActivityMilestone({ role: "phase_release", label: "Analysis opens", occursAt: "2026-02-06T15:00:00Z" });
  const due = createTermActivityMilestone({ role: "due", occursAt: "2026-02-10T15:00:00Z" });
  function coursework(id: string, title: string, milestones: typeof release[]) {
    const item = lecture(id, null, "2026-02-05");
    return {
      ...item,
      pair: { ...item.pair, planned: { ...item.pair.planned, title, detail: createCourseworkRevisionDetail(), milestones } },
    };
  }

  async function renderWindows() {
    await renderCalendar({ today: "2026-02-04", meetings: [
      coursework("project", "Data project", [release, phase, due]),
      coursework("draft", "Draft exercise", [release]),
    ] });
  }

  it("shows a named, clipped bar in Work week and Rolling days", async () => {
    await renderWindows();
    const band = screen.getByRole("region", { name: "Work windows" });
    const bar = within(band).getByRole("button", { name: "Data project · Lecture Continues after Analysis opens, starts Thu, Feb 5, due Tue, Feb 10. Open details." });
    expect(bar.style.gridColumn).toBe("4 / 6");
    expect(within(bar).getByText("Continues after")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
    expect(bar.style.gridColumn).toBe("2 / 8");
    expect(within(bar).queryByText("Continues after")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Tue, Feb 10" })).getByText("Due date", { exact: false })).toBeTruthy();
  });

  it("provides a stacked list with dates and phases at the calendar breakpoint", async () => {
    await renderWindows();
    const list = within(screen.getByRole("region", { name: "Work windows" })).getByRole("list", { name: "Visible work windows" });
    expect(list.classList.contains("md:hidden")).toBe(true);
    const item = within(list).getByRole("listitem");
    expect(within(item).getByRole("button", {
      name: "Data project · Lecture Starts Thu, Feb 5 · Due Tue, Feb 10 Continues after this range Analysis opens · Fri, Feb 6. Open details.",
    })).toBeTruthy();
    expect(item?.textContent).toContain("Data project");
    expect(item?.textContent).toContain("Starts Thu, Feb 5");
    expect(item?.textContent).toContain("Due Tue, Feb 10");
    expect(item?.textContent).toContain("Analysis opens · Fri, Feb 6");
  });

  it("ends a Work week bar on Friday without a continuation when the window ends on a weekend", async () => {
    const saturday = createTermActivityMilestone({ role: "due", occursAt: "2026-02-07T15:00:00Z" });
    await renderCalendar({ today: "2026-02-04", meetings: [coursework("project", "Data project", [release, saturday])] });
    const band = screen.getByRole("region", { name: "Work windows" });
    const bar = within(band).getByRole("button", { name: /^Data project · Lecture, starts Thu, Feb 5, due Sat, Feb 7\. Open details\.$/ });
    expect(bar.style.gridColumn).toBe("4 / 6");
    expect(within(bar).queryByText("Continues after")).toBeNull();
    const item = within(within(band).getByRole("list", { name: "Visible work windows" })).getByRole("listitem");
    expect(item.textContent).not.toContain("Continues after this range");
    // Rolling days shows the weekend, so the same window ends on a visible day there too.
    fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
    expect(within(bar).queryByText("Continues after")).toBeNull();
  });

  it("does not point before Monday when the window began on the weekend before", async () => {
    const sunday = createTermActivityMilestone({ role: "release", occursAt: "2026-02-01T15:00:00Z" });
    await renderCalendar({ today: "2026-02-04", meetings: [coursework("project", "Data project", [sunday, due])] });
    const bar = within(screen.getByRole("region", { name: "Work windows" })).getAllByRole("button", { name: /^Data project/ })
      .find((button) => button.dataset.eventKey?.startsWith("window-bar:"))!;
    expect(bar.style.gridColumn).toBe("1 / 6");
    expect(within(bar).queryByText("Continues before")).toBeNull();
  });

  it("keeps a review that falls on the start day and a phase release that falls on the due day", async () => {
    const startReview = createTermActivityMilestone({ id: "r", role: "review", label: "Early review", occursAt: "2026-02-05T18:00:00Z" });
    const dueDay = createTermActivityMilestone({ id: "p", role: "phase_release", label: "Late phase", occursAt: "2026-02-10T12:00:00Z" });
    await renderCalendar({ today: "2026-02-04", meetings: [coursework("project", "Data project", [release, startReview, dueDay, due])] });
    const list = within(screen.getByRole("region", { name: "Work windows" })).getByRole("list", { name: "Visible work windows" });
    expect(list.textContent).toContain("Early review · Thu, Feb 5");
    expect(list.textContent).toContain("Late phase · Tue, Feb 10");
    fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
    const bar = within(screen.getByRole("region", { name: "Work windows" })).getAllByRole("button", { name: /^Data project · Lecture.*Early review.*Late phase/ })
      .find((button) => button.dataset.eventKey?.startsWith("window-bar:"))!;
    expect(within(bar).getByText("Early review")).toBeTruthy();
    expect(within(bar).getByText("Late phase", { exact: false })).toBeTruthy();
  });

  it("gives each Activity Type its own color, in a stable order that does not depend on the page", async () => {
    const typed = (id: string, typeId: string) => {
      const item = coursework(id, `Work ${typeId}`, [release, due]);
      return { ...item, activity: { ...item.activity, activityTypeId: typeId, activityTypeVersionId: `${typeId}-v1` } };
    };
    const ids = ["t-a", "t-b", "t-c", "t-d", "t-e", "t-f", "t-g"];
    // Declared in reverse so that order of arrival is not the color order.
    await renderCalendar({ today: "2026-02-04", meetings: [...ids].reverse().map((typeId) => typed(`w-${typeId}`, typeId)) });
    const list = within(screen.getByRole("region", { name: "Work windows" })).getByRole("list", { name: "Visible work windows" });
    const colors = ids.map((typeId) => {
      const button = within(list).getByRole("button", { name: new RegExp(`^Work ${typeId} `) });
      return [...button.classList].find((name) => name.startsWith("bg-"))!;
    });
    expect(new Set(colors).size).toBe(7);
    // A fresh render gives the same assignment.
    cleanup();
    await renderCalendar({ today: "2026-02-04", meetings: ids.map((typeId) => typed(`w-${typeId}`, typeId)) });
    const again = within(screen.getByRole("region", { name: "Work windows" })).getByRole("list", { name: "Visible work windows" });
    expect(ids.map((typeId) => [...within(again).getByRole("button", { name: new RegExp(`^Work ${typeId} `) }).classList]
      .find((name) => name.startsWith("bg-")))).toEqual(colors);
  });

  it("keeps each type's color when the instructor pages forward and only some types are in view", async () => {
    const typed = (id: string, typeId: string, milestones: ReturnType<typeof createTermActivityMilestone>[]) => {
      const item = coursework(id, `Work ${typeId}`, milestones);
      return { ...item, activity: { ...item.activity, activityTypeId: typeId, activityTypeVersionId: `${typeId}-v1` } };
    };
    const shortDue = createTermActivityMilestone({ role: "due", occursAt: "2026-02-06T15:00:00Z" });
    // t-a ends this week; t-b runs into next week, so only t-b is in view after paging.
    await renderCalendar({ today: "2026-02-04", meetings: [typed("w-a", "t-a", [release, shortDue]), typed("w-b", "t-b", [release, due])] });
    const colorOf = (typeId: string) => {
      const list = within(screen.getByRole("region", { name: "Work windows" })).getByRole("list", { name: "Visible work windows" });
      return [...within(list).getByRole("button", { name: new RegExp(`^Work ${typeId} `) }).classList].find((name) => name.startsWith("bg-"));
    };
    const first = { a: colorOf("t-a"), b: colorOf("t-b") };
    expect(first.a).not.toBe(first.b);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(colorOf("t-b")).toBe(first.b);
  });

  it("shows the list below the md breakpoint and the bars from it", async () => {
    await renderWindows();
    const band = within(screen.getByRole("region", { name: "Work windows" }));
    expect(band.getByRole("list", { name: "Visible work windows" }).className).toContain("md:hidden");
    const bar = band.getByRole("button", { name: /^Data project · Lecture Continues after/ });
    expect(bar.parentElement!.className).toMatch(/\bhidden\b.*\bmd:grid\b/);
  });

  it("lists the reason for a missing due date and keeps Whole term unchanged", async () => {
    await renderWindows();
    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(within(attention).getByRole("button", {
      name: "Draft exercise · No dated due milestone, starts Thu, Feb 5. Open details.",
    })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Whole term" }));
    expect(screen.queryByRole("region", { name: "Work windows" })).toBeNull();
    expect(within(attention).getByText(/Draft exercise/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Tue, Feb 10.*1 milestone/ })).toBeTruthy();
  });
});

describe("calendar workload", () => {
  async function renderWorkload(includeOutside = false) {
    const work = (id: string, start: string | null, end: string | null, sized: boolean) => {
      const item = lecture(id, null, "2026-02-05");
      const milestones = [
        ...(start ? [createTermActivityMilestone({ id: `${id}-release`, role: "release", occursAt: start })] : []),
        ...(end ? [createTermActivityMilestone({ id: `${id}-due`, role: "due", occursAt: end })] : []),
      ];
      return {
        ...item,
        pair: { ...item.pair, planned: {
          ...item.pair.planned, title: id, detail: createCourseworkRevisionDetail(), milestones,
          effectiveEffort: sized ? { minMinutes: 60, maxMinutes: 120 } : null,
        } },
      };
    };
    await renderCalendar({ today: "2026-02-04", meetings: [
      lecture("meeting", 1, "2026-02-05"),
      work("Project", "2026-02-05T15:00:00Z", "2026-02-10T15:00:00Z", true),
      work("Unsized exercise", "2026-02-05T15:00:00Z", "2026-02-06T15:00:00Z", false),
      work("Dated quiz", null, "2026-02-10T15:00:00Z", true),
      work("Undated assignment", null, null, true),
      ...(includeOutside ? [
        work("Before term", "2026-01-29T15:00:00Z", "2026-01-30T15:00:00Z", true),
        work("Earlier work", "2026-01-05T15:00:00Z", "2026-01-09T15:00:00Z", true),
        work("Spanning term start", "2026-02-01T15:00:00Z", "2026-02-02T15:00:00Z", true),
      ] : []),
    ] });
  }

  it("labels the Whole term weekly total and overlapping work", async () => {
    await renderWorkload();
    fireEvent.click(screen.getByRole("button", { name: "Whole term" }));
    const week = within(screen.getByRole("group", { name: "Workload for Mon, Feb 2" }));
    expect(week.getByText("1 h 55 min to 2 h 35 min")).toBeTruthy();
    expect(week.getByText("Overlapping work")).toBeTruthy();
  });

  it("shows Work week and Rolling days panels with shares and missing work lists", async () => {
    await renderWorkload();
    fireEvent.click(screen.getByRole("button", { name: "Workload" }));
    const first = within(screen.getByRole("region", { name: "Workload for Mon, Feb 2" }));
    expect(first.getByText("1 h 15 min")).toBeTruthy();
    expect(first.getByText("40 min to 1 h 20 min this week · 1 h to 2 h full estimate")).toBeTruthy();
    expect(first.getByRole("button", {
      name: "Unsized exercise, starts Thu, Feb 5, due Fri, Feb 6. Open details.",
    })).toBeTruthy();
    expect(first.getByText("Overlapping work", { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
    const second = within(screen.getByRole("region", { name: "Workload for Mon, Feb 9" }));
    expect(second.getByRole("button", { name: "Dated quiz, due Tue, Feb 10. Open details." })).toBeTruthy();
    expect(screen.getAllByText("Undated assignment")).toHaveLength(1);
  });

  it("shows a sized window and its milestones before the Term with Workload off", async () => {
    await renderWorkload(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));

    expect(screen.getByRole("button", { name: "Workload" }).getAttribute("aria-pressed")).toBe("false");
    const windows = within(screen.getByRole("region", { name: "Work windows" }));
    expect(windows.getByRole("button", { name: "Before term · Lecture, starts Thu, Jan 29, due Fri, Jan 30. Open details." })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Thu, Jan 29" })).getByText("release")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Fri, Jan 30" })).getByText("due")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Effort outside this Term" })).toBeNull();
  });

  it("limits the outside effort list to overlapping windows in Work week and Rolling days", async () => {
    await renderWorkload(true);
    const name = "Effort outside this Term";
    fireEvent.click(screen.getByRole("button", { name: "Workload" }));

    let list = within(screen.getByRole("region", { name })).getAllByRole("listitem");
    expect(list).toHaveLength(1);
    expect(list[0].textContent).toContain("Spanning term start");
    expect(list[0].textContent).toContain("30 min to 1 h");

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    list = within(screen.getByRole("region", { name })).getAllByRole("listitem");
    expect(list).toHaveLength(1);
    expect(list[0].textContent).toContain("Before term");
    expect(list[0].textContent).toContain("Thu, Jan 29 – Fri, Jan 30");
    expect(list[0].textContent).toContain("1 h to 2 h");

    fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
    list = within(screen.getByRole("region", { name })).getAllByRole("listitem");
    expect(list).toHaveLength(2);
    expect(list.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Before term"),
      expect.stringContaining("Spanning term start"),
    ]);
  });

  it("opens the item from outside-Term effort and restores focus to that button", async () => {
    await renderWorkload(true);
    fireEvent.click(screen.getByRole("button", { name: "Whole term" }));
    const outside = within(screen.getByRole("region", { name: "Effort outside this Term" }));
    const button = outside.getByRole("button", {
      name: "Before term, starts Thu, Jan 29, due Fri, Jan 30. Open details.",
    });
    fireEvent.click(button);
    const dialog = within(screen.getByRole("dialog", { name: "Before term" }));
    expect(dialog.getByText("Planned revision")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("lists all outside effort in Whole term", async () => {
    await renderWorkload(true);
    fireEvent.click(screen.getByRole("button", { name: "Whole term" }));
    const list = within(screen.getByRole("region", { name: "Effort outside this Term" }));
    expect(list.getAllByRole("listitem")).toHaveLength(3);
    expect(list.getByText("Earlier work")).toBeTruthy();
    expect(list.getByText("Before term")).toBeTruthy();
    expect(list.getByText("Spanning term start")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sun, Feb 1: 1 milestone" })).toBeTruthy();
  });

  it("keeps the selected date and view when opening and closing Workload", async () => {
    await renderWorkload();
    fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const day = screen.getByRole("region", { name: "Wed, Feb 11" });
    const toggle = screen.getByRole("button", { name: "Workload" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("region", { name: "Workload for Mon, Feb 9" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("region", { name: "Wed, Feb 11" })).toBe(day);
    expect(screen.getByRole("button", { name: "Rolling days" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("opening work details", () => {
  const milestone = createTermActivityMilestone({
    id: "due", role: "due", label: "Submit work", occursAt: "2026-02-06T02:00:00Z", timeZone: "America/Los_Angeles",
  });
  const undated = createTermActivityMilestone({ id: "review", role: "review", label: "Review draft", occursAt: null });
  const project = lecture("work", null, "2026-02-05");
  const planned = {
    ...project.pair.planned, title: "Planned project",
    detail: createCourseworkRevisionDetail(),
  };
  const delivered = {
    ...planned, id: "work-d", title: "Delivered project",
    milestones: [createTermActivityMilestone({ id: "release", role: "release", occursAt: "2026-02-04T15:00:00Z" }), milestone, undated],
    effectiveEffort: { minMinutes: 60, maxMinutes: 120 },
  };
  const work = { activity: { ...project.activity, adoptedLabel: "Project", deliveredRevisionId: delivered.id }, pair: { planned, delivered } };

  it.each(["bar", "rolling", "list", "milestone", "attention", "weekly workload", "undated workload"] as const)(
    "opens from %s and returns focus",
    async (surface) => {
      const revision = {
        ...delivered,
        milestones: surface === "attention" ? delivered.milestones.slice(0, 1)
          : surface === "undated workload" ? [undated] : delivered.milestones,
      };
      await renderCalendar({ today: "2026-02-04", meetings: [{ ...work, pair: { planned, delivered: revision } }] });
      if (surface.includes("workload")) fireEvent.click(screen.getByRole("button", { name: "Workload" }));
      if (surface === "rolling") fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
      const scope = surface === "list" ? screen.getByRole("list", { name: "Visible work windows" })
        : screen.getByRole("region", { name: surface === "milestone" ? "Thu, Feb 5"
          : surface === "attention" ? "Needs attention"
          : surface === "weekly workload" ? "Workload for Mon, Feb 2"
          : surface === "undated workload" ? "Term workload without dates" : "Work windows" });
      const name = {
        bar: "Delivered project · Project, starts Wed, Feb 4, due Thu, Feb 5. Open details.",
        rolling: "Delivered project · Project, starts Wed, Feb 4, due Thu, Feb 5. Open details.",
        list: "Delivered project · Project Starts Wed, Feb 4 · Due Thu, Feb 5. Open details.",
        milestone: "due · Submit work, Delivered project, Thu, Feb 5. Open details.",
        attention: "Delivered project · No dated due milestone, starts Wed, Feb 4. Open details.",
        "weekly workload": "Delivered project, starts Wed, Feb 4, due Thu, Feb 5. Open details.",
        "undated workload": "Delivered project, no dates. Open details.",
      }[surface];
      const button = within(scope).getByRole("button", { name });
      const rangeLabel = within(screen.getByRole("toolbar", { name: "Calendar controls" })).getByText(/Feb .+2026/).textContent;
      const view = screen.getAllByRole("button", { pressed: true });
      for (const keyboard of [false, true]) {
        if (keyboard) {
          button.focus();
          // jsdom does not synthesize the native button click for keyboard activation.
          fireEvent.keyDown(button, { key: "Enter" });
          fireEvent.click(button, { detail: 0 });
        } else {
          fireEvent.click(button, { detail: 1 });
        }
        await act(async () => {});
        const dialog = within(screen.getByRole("dialog", { name: "Delivered project" }));
        expect(dialog.getByText("Delivered revision")).toBeTruthy();
        expect(dialog.getByText("1 h to 2 h")).toBeTruthy();
        if (revision.milestones.includes(undated)) expect(dialog.getByText(/Review draft.*No date/)).toBeTruthy();
        if (revision.milestones.includes(milestone)) expect(dialog.getByText(/Submit work.*6:00 PM.*PST/)).toBeTruthy();
        const close = dialog.getByRole("button", { name: "Close" });
        expect(document.activeElement).toBe(close);
        fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
        expect(document.activeElement).toBe(close);
        fireEvent.keyDown(close, { key: "Escape" });
        await waitFor(() => expect(document.activeElement).toBe(button));
        expect(within(screen.getByRole("toolbar", { name: "Calendar controls" })).getByText(/Feb .+2026/).textContent).toBe(rangeLabel);
        expect(screen.getAllByRole("button", { pressed: true })).toEqual(view);
      }
    },
  );

  it("shows the complete window, phases, module, Topic action, summary, and linked materials", async () => {
    const revision = {
      ...delivered, summary: "Compare the samples.",
      milestones: [
        delivered.milestones[0]!,
        createTermActivityMilestone({ id: "phase", role: "phase_release", label: "Analysis opens", occursAt: "2026-02-05T15:00:00Z" }),
        { ...milestone, occursAt: "2026-02-07T02:00:00Z" },
        undated,
      ],
      topicActions: [createTermActivityRevisionTopicAction({ topicVersionId: "work-topic" })],
    };
    const artifact: ArtifactDto = {
      id: "worksheet", parentType: "topic_version", learningModuleVersionId: null, topicVersionId: "work-topic",
      sessionId: null, assessmentId: null, artifactType: "handout", sourceType: "external_uri", title: "Worksheet",
      uri: "https://example.com/worksheet", filename: null, mimeType: null, generatorKey: null, generatedAt: null,
      metadata: null, archivedAt: null,
    };
    let finishLoading!: (artifacts: ArtifactDto[]) => void;
    const pendingMaterials = new Promise<ArtifactDto[]>((resolve) => { finishLoading = resolve; });
    const load = vi.fn(() => pendingMaterials);
    setMockBackend({ listArtifactsForTopicVersion: load });
    await renderCalendar({ today: "2026-02-04", meetings: [{
      activity: { ...work.activity, termLearningModuleId: "work-module" },
      pair: { planned, delivered: revision },
    }] });
    fireEvent.click(within(screen.getByRole("list", { name: "Visible work windows" }))
      .getByRole("button", { name: /Delivered project.*Open details/ }));
    const dialog = within(screen.getByRole("dialog", { name: "Delivered project" }));
    expect(dialog.getByText("Project")).toBeTruthy();
    expect(dialog.getByText("Data analysis")).toBeTruthy();
    expect(dialog.getByText("Starts Wed, Feb 4")).toBeTruthy();
    expect(dialog.getByText("Due Fri, Feb 6")).toBeTruthy();
    expect(within(dialog.getByRole("list", { name: "Phases" })).getByText("Analysis opens · Thu, Feb 5")).toBeTruthy();
    expect(dialog.getByText(/P · Practiced/)).toBeTruthy();
    expect(dialog.getByText(/Sampling/)).toBeTruthy();
    expect(dialog.getByText("Compare the samples.")).toBeTruthy();
    const close = dialog.getByRole("button", { name: "Close" });
    expect(dialog.getByText("Loading materials…")).toBeTruthy();
    expect(document.activeElement).toBe(close);
    expect(fireEvent.keyDown(close, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(close);

    finishLoading([artifact]);
    const link = await dialog.findByRole("link", { name: "Worksheet" });
    expect(link.getAttribute("href")).toBe(artifact.uri);
    expect(load).toHaveBeenCalledWith("work-topic");
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(link);
    expect(fireEvent.keyDown(link, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(close);
  });

  it.each([true, false])("restores focus after a work bar disappears (dated marker remains: %s)", async (markerRemains) => {
    const options = { today: "2026-02-04", meetings: [work] };
    const { rerender } = await renderCalendar(options);
    const trigger = within(screen.getByRole("region", { name: "Work windows" }))
      .getAllByRole("button", { name: /Delivered project.*Open details/ }).at(-1)!;
    fireEvent.click(trigger);
    await act(async () => {});
    rerender(calendarElement({ ...options, meetings: [{
      ...work, pair: { planned, delivered: { ...delivered, milestones: markerRemains ? [milestone] : [] } },
    }] }));
    expect(trigger.isConnected).toBe(false);
    const fallback = markerRemains
      ? screen.getByRole("button", { name: /Submit work.*Delivered project.*Open details/ })
      : screen.getByRole("heading", { level: 1, name: "Spring 2026" });
    expect(fallback.getAttribute("data-event-activity-id")).toBe(markerRemains ? work.activity.id : null);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.activeElement).toBe(fallback));
  });

  it("shows a due-only planned item with no effort or Topics", async () => {
    const load = vi.fn(async () => []);
    setMockBackend({ listArtifactsForTopicVersion: load });
    await renderCalendar({ today: "2026-02-04", meetings: [{
      ...work, pair: { planned: { ...planned, milestones: [milestone], effectiveEffort: null }, delivered: null },
    }] });
    fireEvent.click(screen.getByRole("button", { name: /Planned project.*Open details/i }));
    await act(async () => {});
    const dialog = within(screen.getByRole("dialog", { name: "Planned project" }));
    expect(dialog.getByText("Planned revision")).toBeTruthy();
    expect(dialog.getByText(/No dated start milestone/)).toBeTruthy();
    expect(dialog.getByText("Not sized")).toBeTruthy();
    expect(dialog.getByText("No Topic actions recorded.")).toBeTruthy();
    expect(dialog.getByText("No materials linked to this item’s Topics.")).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
  });

  it("uses the Term clock for a legacy milestone with an invalid zone", async () => {
    await renderCalendar({ today: "2026-02-04", meetings: [{
      ...work, pair: { planned: { ...planned, milestones: [
        { ...milestone, timeZone: "obsolete-zone" },
      ] }, delivered: null },
    }] });
    fireEvent.click(screen.getByRole("button", { name: /Planned project.*Open details/i }));
    await act(async () => {});
    expect(within(screen.getByRole("dialog")).getByText(/Submit work.*Thu, Feb 5.*9:00 PM.*EST/)).toBeTruthy();
  });

  it("announces the title and date only once when both appear in the milestone label", async () => {
    const label = "Submit work · Thu, Feb 5";
    await renderCalendar({ today: "2026-02-04", meetings: [{
      ...work, pair: { planned: { ...planned, title: "Submit work", milestones: [{ ...milestone, label }] }, delivered: null },
    }] });
    expect(screen.getByRole("button", { name: "due · Submit work · Thu, Feb 5. Open details." })).toBeTruthy();
  });

  it("opens the meeting inspector from a milestone owned by a dated meeting", async () => {
    const item = lecture("owner", 1, "2026-02-05");
    await renderCalendar({ today: "2026-02-04", meetings: [{
      ...item, pair: { ...item.pair, planned: { ...item.pair.planned, milestones: [milestone] } },
    }] });
    const day = within(screen.getByRole("region", { name: "Thu, Feb 5" }));
    const meeting = day.getByRole("button", { name: /Lecture 01/ });
    const marker = day.getByRole("button", { name: "due · Submit work, Intro 1, Thu, Feb 5. Open details." });
    expect(marker.getAttribute("data-event-activity-id")).toBe(meeting.getAttribute("data-event-activity-id"));
    fireEvent.click(marker);
    await act(async () => {});
    expect(within(screen.getByRole("dialog", { name: "Intro 1" })).getByText("Delivery")).toBeTruthy();
  });
});

it("expands the remaining attention gaps without changing the calendar view", async () => {
  await renderCalendar({ today: "2026-02-04", meetings: [], slots: Array.from({ length: 20 }, (_, i) => ({
    ...slots[0], id: `many-${i}`, date: `2026-02-${String(i + 3).padStart(2, "0")}`,
  })), term: term({ meetingPatterns: [] }) });
  const attention = screen.getByRole("region", { name: "Needs attention" });
  fireEvent.click(within(attention).getByRole("button", { name: /more gaps/ }));
  expect(within(attention).getAllByText(/No meeting on/)).toHaveLength(20);
  expect(screen.getByLabelText("Work week calendar")).toBeVisible();
});

it.each(["active", "closed"] as const)("keeps coverage available for a Term with status %s and switches to workload without moving the selected week", (status) => {
  const view = calendarElement({ today: "2026-02-04", term: term({ status }) });
  render({ ...view, props: { ...view.props, coverage: {
    topics: [{ id: "sampling", title: "Sampling", gaps: ["Never practiced"], events: [
      { date: "2026-02-10", activityId: "l8", action: "introduced", title: "Intro 8" },
    ] }], uncovered: 0, fullyCovered: 0, assessments: [],
  } } });
  fireEvent.click(screen.getByRole("button", { name: "Work week" }));
  fireEvent.click(screen.getByRole("button", { name: /Next/ }));
  fireEvent.click(screen.getByRole("button", { name: "Coverage" }));
  fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "sampling" } });
  expect(screen.getByText("Never practiced")).toBeInTheDocument();
  const date = within(screen.getByRole("region", { name: "Tue, Feb 10" }));
  expect(date.getByText("I1")).toHaveAttribute("aria-hidden", "true");
  expect(date.getByText(/1 introduced/i)).toHaveClass("sr-only");
  fireEvent.click(screen.getByRole("button", { name: "Workload" }));
  expect(screen.getByRole("region", { name: "Workload for Mon, Feb 9" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Coverage" })).toHaveAttribute("aria-pressed", "false");
});

it("opens milestone dating for the inspected item", async () => {
  const onDateMilestones = vi.fn();
  const work = {
    activity: createTermActivity({ id: "essay", adoptedLabel: "Essay" }),
    pair: { delivered: null, planned: createTermActivityRevision({
      title: "Essay", detail: createCourseworkRevisionDetail(),
      milestones: [createTermActivityMilestone({ role: "release", occursAt: "2026-02-03T14:00:00Z" })],
    }) },
  };
  const element = calendarElement({ today: "2026-02-04", meetings: [work] });
  render({ ...element, props: { ...element.props, onDateMilestones } });
  fireEvent.click(screen.getByRole("button", { name: /Essay · No dated due milestone/ }));
  const drawer = screen.getByRole("dialog", { name: "Essay" });
  fireEvent.click(within(drawer).getByRole("button", { name: "Date milestones" }));
  expect(onDateMilestones).toHaveBeenCalledWith("essay", "new-due");
});

it("passes the date and Activity Type of a week gap to meeting placement", async () => {
  const onPlaceMeetings = vi.fn();
  const unplaced = lecture("unplaced", null, "2026-02-03");
  unplaced.pair.planned.detail = createMeetingRevisionDetail({ startsAt: null, endsAt: null });
  const element = calendarElement({ today: "2026-02-03", meetings: [unplaced] });
  render({ ...element, props: { ...element.props, onPlaceMeetings } });
  fireEvent.click(within(screen.getByRole("region", { name: "Tue, Feb 3" })).getByRole("button", { name: "Place a meeting" }));
  expect(onPlaceMeetings).toHaveBeenCalledWith(expect.objectContaining({ date: "2026-02-03", typeVersionId: LECTURE }));
});

it("selects the attention gap date and opens placement", () => {
  const onPlaceMeetings = vi.fn();
  const unplaced = lecture("unplaced", null, "2026-02-03");
  unplaced.pair.planned.detail = createMeetingRevisionDetail({ startsAt: null, endsAt: null });
  const element = calendarElement({ today: "2026-02-03", meetings: [unplaced] });
  render({ ...element, props: { ...element.props, onPlaceMeetings } });
  const attention = screen.getByRole("region", { name: "Needs attention" });
  fireEvent.click(within(attention).getByRole("button", { name: /No lecture on Feb 3$/ }));
  expect(onPlaceMeetings).toHaveBeenCalledWith(expect.objectContaining({ date: "2026-02-03" }));
  expect(within(attention).getByRole("button", { name: /No lecture on Feb 3$/ })).toHaveClass("min-h-6", "min-w-6");
  expect(screen.getByText("Showing the week of Tue, Feb 3.")).toBeInTheDocument();
});
