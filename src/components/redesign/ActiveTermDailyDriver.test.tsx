// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setMockBackend } from "@/lib/redesign-api-client";
import type {
  TermActivityDto,
  TermActivityRevisionDto,
  TermActivityRevisionPreviewRequest,
} from "@/lib/redesign-contract";
import ActiveTermDailyDriver from "./ActiveTermDailyDriver";
import { createTermCalendarException } from "@/lib/redesign-fixtures";

it("lists each applied exception by action and local date without inventing a delivery record", () => {
  const provenance = { termCalendarExceptionPreview: { version: 1, baseSlots: {}, timeZone: "America/New_York" } };
  const exceptions = [
    createTermCalendarException({ id: "cancel", targetDate: "2026-02-10", provenance }),
    createTermCalendarException({ id: "add", action: "add", targetDate: null, startsAt: "2026-02-12T01:00:00Z", provenance }),
    createTermCalendarException({ id: "modify", action: "modify", targetDate: null, calendarSlotId: "slot", provenance }),
    createTermCalendarException({ id: "replace", action: "replace", targetDate: "2026-02-15", calendarSlotId: "slot", provenance }),
  ];
  render(<ActiveTermDailyDriver termActivities={[]} revisionsByTermActivityId={{}} today="2026-02-09"
    calendarSlots={[{ id: "slot", date: "2026-02-13" }]} exceptions={exceptions}
    learningModuleLabels={new Map()} topicLabels={new Map()} onApplied={vi.fn()} />);
  expect(screen.getByText("Cancel · 2026-02-10")).toBeVisible();
  expect(screen.getByText("Add · 2026-02-11")).toBeVisible();
  expect(screen.getByText("Modify · 2026-02-13")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "See 1 more change" }));
  expect(screen.getByText("Replace · 2026-02-13 → 2026-02-15")).toHaveFocus();
  expect(screen.queryByText("No changes recorded.")).toBeNull();
});

const activity = (
  id: string,
  ordinal: number | null = null,
): TermActivityDto => ({
  id,
  termId: "term",
  courseId: "course",
  activityId: id,
  plannedActivityVersionId: "version",
  activityTypeVersionId: "type",
  adoptedLabel: "Lecture",
  termLearningModuleId: "module",
  ordinal,
  lifecycleState: null,
  plannedRevisionId: `plan-${id}`,
  deliveredRevisionId: null,
  archivedAt: null,
});
const revision = (
  id: string,
  startsAt: string | null = "2026-02-10T14:00:00Z",
): TermActivityRevisionDto => ({
  id: `plan-${id}`,
  termActivityId: id,
  revision: 1,
  baseActivityVersionId: "version",
  title: "Probability workshop",
  summary: "Prepare the sampling demo.",
  changeReason: null,
  createdByInstructorId: null,
  createdAt: "2026-02-01T00:00:00Z",
  detail: {
    behaviorFamily: "meeting",
    calendarSlotId: "slot",
    startsAt,
    endsAt: "2026-02-10T15:00:00Z",
    status: "scheduled",
    modality: null,
    overrideReason: null,
    overrideEvidence: null,
  },
  topicActions: [
    {
      id: "action",
      termActivityRevisionId: `plan-${id}`,
      topicVersionId: "topic",
      action: "introduced",
      notes: null,
      provenance: null,
    },
  ],
  milestones: [
    {
      id: "milestone",
      termActivityRevisionId: `plan-${id}`,
      sourceTemplateId: null,
      role: "due",
      label: "Problem set due",
      linkedTermActivityId: id,
      occursAt: "2026-02-11T23:00:00Z",
      timeZone: "UTC",
      anchorPolicy: "fixed_instant",
      notes: null,
      provenance: null,
    },
  ],
});

function renderDriver(
  options: { slot?: boolean; empty?: boolean; changed?: boolean; duplicateTopics?: boolean } = {},
) {
  const meeting = activity("meeting", null);
  const planned = revision("meeting");
  if (options.duplicateTopics) {
    planned.topicActions.push({
      ...planned.topicActions[0],
      id: "action-practiced",
      action: "practiced",
    });
  }
  const delivered = options.changed
    ? { ...planned, id: "delivered", revision: 2, topicActions: [] }
    : null;
  return render(
    <ActiveTermDailyDriver
      termActivities={options.empty ? [] : [meeting]}
      revisionsByTermActivityId={
        options.empty ? {} : { meeting: { planned, delivered } }
      }
      calendarSlots={options.slot ? [{ id: "new-slot", date: "2026-02-10" }] : []}
      today="2026-02-09"
      learningModuleLabels={new Map([["module", "Probability"]])}
      topicLabels={new Map([["topic", "Random variables"]])}
      onApplied={vi.fn(async () => undefined)}
    />,
  );
}

afterEach(() => {
  setMockBackend(null);
  vi.clearAllMocks();
});

describe("ActiveTermDailyDriver in the Term's zone", () => {
  const originalZone = process.env.TZ;
  afterEach(() => { if (originalZone === undefined) delete process.env.TZ; else process.env.TZ = originalZone; });

  function renderZoned(extra: { meetingTimeZone?: () => string } = {}) {
    process.env.TZ = "Pacific/Honolulu";
    return render(
      <ActiveTermDailyDriver
        termActivities={[activity("meeting")]}
        revisionsByTermActivityId={{ meeting: { planned: revision("meeting"), delivered: null } }}
        calendarSlots={[{ id: "ny-slot", date: "2026-02-10" }]}
        today="2026-02-09"
        timeZone="America/New_York"
        {...extra}
        learningModuleLabels={new Map()}
        topicLabels={new Map()}
        onApplied={vi.fn(async () => undefined)}
      />,
    );
  }
  const lastDetail = (mock: ReturnType<typeof vi.fn>) =>
    (mock.mock.calls as unknown as Array<[string, TermActivityRevisionPreviewRequest]>)[0]![1].detail as { startsAt: string; endsAt: string; calendarSlotId: string | null };
  const previewResult = { kind: "preview" as const, previewToken: "t", expectedCurrentRevisionId: "plan-meeting", proposedRevision: revision("meeting"), impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] } };

  it("shows the recorded time on the Term clock with the zone beside the inputs", () => {
    renderZoned();
    expect(new Date("2026-02-10T14:00:00Z").getHours()).toBe(4);
    expect((screen.getByLabelText("Move meeting start") as HTMLInputElement).value).toBe("2026-02-10T09:00");
    expect((screen.getByLabelText("Move meeting end") as HTMLInputElement).value).toBe("2026-02-10T10:00");
    expect(screen.getByTestId("move-start-zone").textContent).toBe("America/New York (EST)");
  });

  it("sends an unchanged time back as the recorded instants", async () => {
    const previewTermActivityRevision = vi.fn(async () => previewResult);
    setMockBackend({ previewTermActivityRevision });
    renderZoned();
    fireEvent.click(screen.getByRole("button", { name: "Preview move" }));
    await waitFor(() => expect(previewTermActivityRevision).toHaveBeenCalled());
    expect(lastDetail(previewTermActivityRevision)).toMatchObject({ startsAt: "2026-02-10T14:00:00.000Z", endsAt: "2026-02-10T15:00:00.000Z", calendarSlotId: "ny-slot" });
  });

  it("reads an edited time on the Term clock, or on the meeting's own zone when it has one", async () => {
    const previewTermActivityRevision = vi.fn(async () => previewResult);
    setMockBackend({ previewTermActivityRevision });
    renderZoned({ meetingTimeZone: () => "America/Chicago" });
    expect(screen.getByTestId("move-start-zone").textContent).toBe("America/Chicago (CST)");
    fireEvent.change(screen.getByLabelText("Move meeting start"), { target: { value: "2026-02-10T11:00" } });
    fireEvent.change(screen.getByLabelText("Move meeting end"), { target: { value: "2026-02-10T12:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview move" }));
    await waitFor(() => expect(previewTermActivityRevision).toHaveBeenCalled());
    expect(lastDetail(previewTermActivityRevision)).toMatchObject({ startsAt: "2026-02-10T17:00:00.000Z", endsAt: "2026-02-10T18:00:00.000Z" });
  });

  describe("when the start fits two zones", () => {
    const NY = "America/New_York";
    const AUCKLAND = "Pacific/Auckland";
    // 2026-02-17T03:30Z is Mon Feb 16 22:30 in New York and Tue Feb 17 16:30 in Auckland.
    // Like the shared resolver, the date preference decides; with none, Auckland fits first.
    const zoneFor = (_activity: unknown, when?: { preferDate?: string | null }) =>
      when?.preferDate === "2026-02-16" ? NY : when?.preferDate === "2026-02-17" ? AUCKLAND : AUCKLAND;
    function renderHeld() {
      const held = revision("meeting", "2026-02-17T03:30:00Z");
      if (held.detail.behaviorFamily === "meeting") {
        held.detail.calendarSlotId = "ny-slot";
        held.detail.endsAt = "2026-02-17T04:30:00Z";
      }
      return render(
        <ActiveTermDailyDriver
          termActivities={[activity("meeting")]}
          revisionsByTermActivityId={{ meeting: { planned: held, delivered: null } }}
          calendarSlots={[{ id: "ny-slot", date: "2026-02-16" }, { id: "auckland-slot", date: "2026-02-17" }]}
          today="2026-02-09"
          timeZone={NY}
          meetingTimeZone={zoneFor}
          learningModuleLabels={new Map()}
          topicLabels={new Map()}
          onApplied={vi.fn(async () => undefined)}
        />,
      );
    }

    it("opens in the zone of the saved slot", () => {
      renderHeld();
      expect(screen.getByTestId("move-start-zone").textContent).toBe("America/New York (EST)");
      expect((screen.getByLabelText("Move meeting start") as HTMLInputElement).value).toBe("2026-02-16T22:30");
    });

    it("sends the slot of the date the instructor typed", async () => {
      const previewTermActivityRevision = vi.fn(async () => previewResult);
      setMockBackend({ previewTermActivityRevision });
      renderHeld();
      fireEvent.change(screen.getByLabelText("Move meeting start"), { target: { value: "2026-02-16T22:45" } });
      fireEvent.change(screen.getByLabelText("Move meeting end"), { target: { value: "2026-02-16T23:45" } });
      fireEvent.click(screen.getByRole("button", { name: "Preview move" }));
      await waitFor(() => expect(previewTermActivityRevision).toHaveBeenCalled());
      expect(lastDetail(previewTermActivityRevision)).toMatchObject({ startsAt: "2026-02-17T03:45:00.000Z", calendarSlotId: "ny-slot" });
    });
  });

  it("refuses a time that the clock change skips", async () => {
    const previewTermActivityRevision = vi.fn();
    setMockBackend({ previewTermActivityRevision });
    renderZoned();
    fireEvent.change(screen.getByLabelText("Move meeting start"), { target: { value: "2026-03-08T02:30" } });
    fireEvent.change(screen.getByLabelText("Move meeting end"), { target: { value: "2026-03-08T03:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview move" }));
    expect(await screen.findByText(/Enter valid meeting start and end times in America\/New York \(EST\)/)).toBeInTheDocument();
    expect(previewTermActivityRevision).not.toHaveBeenCalled();
  });

  it("shows what the correction affects above Apply, without blocking it", async () => {
    const affects = {
      lostTopicActions: [{ topicId: "t", title: "Sampling", actions: ["introduced" as const] }],
      orderFindings: [], resolvedOrderFindings: [],
      modules: [{ termLearningModuleId: "m", title: "Foundations", meetingsBefore: 3, meetingsAfter: 2 }],
    };
    setMockBackend({ previewTermActivityRevision: vi.fn(async () => ({ ...previewResult, affects })) });
    renderZoned();
    fireEvent.click(screen.getByRole("button", { name: "Preview cancellation" }));
    const apply = await screen.findByRole("button", { name: "Apply correction" });
    const section = screen.getByRole("region", { name: "Affects" });
    expect(within(section).getByText("Sampling loses its only Introduced action.")).toBeInTheDocument();
    expect(within(section).getByText("Foundations: 2 meetings left (from 3).")).toBeInTheDocument();
    expect(section.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(apply).toBeEnabled();
  });

  it("says so when a correction affects nothing", async () => {
    setMockBackend({ previewTermActivityRevision: vi.fn(async () => ({ ...previewResult, affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] } })) });
    renderZoned();
    fireEvent.click(screen.getByRole("button", { name: "Preview cancellation" }));
    expect(await screen.findByText("Nothing in the teaching plan is affected.")).toBeInTheDocument();
  });

  it("moves focus to the heading when the review panel leaves the page", async () => {
    setMockBackend({
      previewTermActivityRevision: vi.fn(async () => previewResult),
      applyTermActivityRevision: vi.fn(async () => ({ kind: "applied" as const, termActivity: activity("meeting"), revision: revision("meeting") })),
    });
    renderZoned();
    fireEvent.click(screen.getByRole("button", { name: "Preview cancellation" }));
    const apply = await screen.findByRole("button", { name: "Apply correction" });
    apply.focus();
    fireEvent.click(apply);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Apply correction" })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Today" }));
  });
});

describe("ActiveTermDailyDriver", () => {
  it("renders the next meeting, milestone, module, Topic, and empty states", () => {
    renderDriver();
    expect(screen.getByText("Probability workshop")).toBeInTheDocument();
    expect(screen.getByText(/meeting 1 of 1/)).toBeInTheDocument();
    expect(screen.getByText("Prepare the sampling demo.")).toBeInTheDocument();
    expect(screen.getByText("Problem set due")).toBeInTheDocument();
    expect(screen.getByText("Probability")).toBeInTheDocument();
    expect(screen.getByText("Random variables · introduced")).toBeVisible();
    renderDriver({ empty: true });
    expect(
      screen.getByText("No future meeting is scheduled."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No upcoming milestone is anchored."),
    ).toBeInTheDocument();
  });

  it("previews, applies, announces, and reloads a cancellation correction", async () => {
    const previewTermActivityRevision = vi.fn(async () => ({
      kind: "preview" as const,
      previewToken: "preview-token",
      expectedCurrentRevisionId: "plan-meeting",
      proposedRevision: revision("meeting"),
      impact: {
        issues: [
          {
            code: "topic_flow",
            severity: "warning" as const,
            message: "Topic flow breaks.",
          },
        ],
        topicActionDuplicates: [],
        calendarConflicts: [],
      },
    }));
    const applyTermActivityRevision = vi.fn(async () => ({
      kind: "applied" as const,
      termActivity: activity("meeting"),
      revision: revision("meeting"),
    }));
    const onApplied = vi.fn(async () => undefined);
    setMockBackend({ previewTermActivityRevision, applyTermActivityRevision });
    const meeting = activity("meeting");
    render(
      <ActiveTermDailyDriver
        termActivities={[meeting]}
        revisionsByTermActivityId={{
          meeting: { planned: revision("meeting"), delivered: null },
        }}
        calendarSlots={[]}
        today="2026-02-09"
        learningModuleLabels={new Map()}
        topicLabels={new Map()}
        onApplied={onApplied}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Preview cancellation" }),
    );
    expect(await screen.findByText("Topic flow breaks.")).toBeInTheDocument();
    expect(previewTermActivityRevision).toHaveBeenCalledWith(
      "meeting",
      expect.objectContaining({ changeReason: "Canceled during delivery." }),
    );
    expect((previewTermActivityRevision.mock.calls as unknown as Array<[string, TermActivityRevisionPreviewRequest]>)[0][1].milestones).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Apply correction" }));
    await waitFor(() =>
      expect(applyTermActivityRevision).toHaveBeenCalledWith(
        "meeting",
        expect.objectContaining({
          previewToken: "preview-token",
          expectedCurrentRevisionId: "plan-meeting",
          advancePointer: "delivered",
        }),
      ),
    );
    expect(onApplied).toHaveBeenCalled();
    expect(screen.getByText(/Delivery correction applied/)).toBeInTheDocument();
  });

  it("fills move fields from the newly selected meeting after an applied correction", async () => {
    setMockBackend({
      previewTermActivityRevision: vi.fn(async () => ({
        kind: "preview" as const,
        previewToken: "token",
        expectedCurrentRevisionId: "plan-meeting",
        proposedRevision: revision("meeting"),
        impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] },
      })),
      applyTermActivityRevision: vi.fn(async () => ({
        kind: "applied" as const,
        termActivity: activity("meeting"),
        revision: revision("meeting"),
      })),
    });
    const view = renderDriver();
    fireEvent.change(screen.getByLabelText("Move meeting start"), {
      target: { value: "2026-02-10T16:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview cancellation" }));
    await screen.findByRole("button", { name: "Apply correction" });
    fireEvent.click(screen.getByRole("button", { name: "Apply correction" }));
    await waitFor(() => expect(screen.getByLabelText("Move meeting start")).toHaveValue("2026-02-10T16:00"));
    view.rerender(
      <ActiveTermDailyDriver
        termActivities={[activity("next-meeting")]}
        revisionsByTermActivityId={{ "next-meeting": { planned: revision("next-meeting", "2026-02-11T14:00:00Z"), delivered: null } }}
        calendarSlots={[]}
        today="2026-02-09"
        learningModuleLabels={new Map()}
        topicLabels={new Map()}
        onApplied={vi.fn(async () => undefined)}
      />,
    );
    const localInput = (value: string) => {
      const date = new Date(value);
      const pad = (part: number) => String(part).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
    };
    expect(screen.getByLabelText("Move meeting start")).toHaveValue(
      localInput("2026-02-11T14:00:00Z"),
    );
    expect(screen.getByLabelText("Move meeting end")).toHaveValue(
      localInput("2026-02-10T15:00:00Z"),
    );
  });

  it("shows an empty state when no revisions differ from plan", () => {
    renderDriver();
    expect(screen.getByText("No changes recorded.")).toBeVisible();
  });

  it("shows the saved reason when revision content has no displayable difference", () => {
    const planned = revision("meeting");
    const delivered = { ...planned, id: "delivered", revision: 2, changeReason: "Confirmed what was delivered." };
    render(<ActiveTermDailyDriver
      termActivities={[activity("meeting")]}
      revisionsByTermActivityId={{ meeting: { planned, delivered } }}
      today="2026-02-09"
      learningModuleLabels={new Map()}
      topicLabels={new Map()}
      onApplied={vi.fn()}
    />);
    const change = screen.getByRole("button", { name: /Confirmed what was delivered/ });
    fireEvent.click(change);
    expect(screen.getByText("Confirmed what was delivered.")).toBeVisible();
  });

  it("opens and closes a delivered revision record without changing the URL", () => {
    renderDriver({ changed: true });
    const url = window.location.href;
    const change = screen.getByRole("button", {
      name: "Random variables introduction removed from Probability workshop",
    });
    const record = document.getElementById(change.getAttribute("aria-controls")!);
    expect(change).toHaveAttribute("aria-expanded", "false");
    expect(record).not.toBeVisible();
    fireEvent.click(change);
    expect(change).toHaveAttribute("aria-expanded", "true");
    expect(record).toBeVisible();
    expect(record).toHaveFocus();
    expect(record).toHaveTextContent("Delivered revision 2");
    expect(record).toHaveTextContent("Planned: Random variables introduction");
    expect(record).toHaveTextContent("Delivered: Not set");
    fireEvent.click(screen.getByRole("button", { name: "Close revision record" }));
    expect(change).toHaveFocus();
    expect(record).not.toBeVisible();
    expect(window.location.href).toBe(url);
  });

  it("shows a moved milestone in the Term zone when its saved zone is invalid", () => {
    const planned = revision("meeting");
    const delivered = {
      ...planned,
      id: "delivered",
      revision: 2,
      milestones: [{
        ...planned.milestones[0],
        occursAt: "2026-02-12T23:00:00Z",
        timeZone: "Invalid/Zone",
      }],
    };
    render(<ActiveTermDailyDriver
      termActivities={[activity("meeting")]}
      revisionsByTermActivityId={{ meeting: { planned, delivered } }}
      today="2026-02-09"
      timeZone="America/New_York"
      learningModuleLabels={new Map()}
      topicLabels={new Map()}
      onApplied={vi.fn()}
    />);
    expect(screen.getByRole("button", {
      name: /Problem set due moved to Feb 12.*18:00 EST for Probability workshop/,
    })).toBeVisible();
  });

  it("shows three changes and expands and focuses the rest, including changes on the same Activity", () => {
    const ids = ["first", "second"];
    render(<ActiveTermDailyDriver
      termActivities={ids.map((id) => activity(id))}
      revisionsByTermActivityId={Object.fromEntries(ids.map((id) => {
        const planned = { ...revision(id), title: id };
        return [id, { planned, delivered: { ...planned, id: `delivered-${id}`, revision: 2, summary: "Updated preparation", topicActions: [] } }];
      }))}
      today="2026-02-09"
      learningModuleLabels={new Map()}
      topicLabels={new Map()}
      onApplied={vi.fn()}
    />);
    expect(screen.getByRole("button", { name: "Topic introduction removed from second" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Preparation updated for second" })).not.toBeInTheDocument();
    const url = window.location.href;
    const expand = screen.getByRole("button", { name: "See 1 more change" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "true");
    const revealed = screen.getByRole("button", { name: "Preparation updated for second" });
    expect(revealed).toHaveFocus();
    fireEvent.click(revealed);
    expect(screen.getByText("Planned: Prepare the sampling demo.")).toBeVisible();
    expect(screen.getByText("Delivered: Updated preparation")).toBeVisible();
    expect(window.location.href).toBe(url);
  });

  it("keeps the correction panel available when apply fails", async () => {
    const previewTermActivityRevision = vi.fn(async () => ({
      kind: "preview" as const,
      previewToken: "token",
      expectedCurrentRevisionId: "plan-meeting",
      proposedRevision: revision("meeting"),
      impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] },
    }));
    const applyTermActivityRevision = vi.fn(async () => {
      throw new Error("Apply failed");
    });
    setMockBackend({ previewTermActivityRevision, applyTermActivityRevision });
    renderDriver();
    fireEvent.click(
      screen.getByRole("button", { name: "Preview cancellation" }),
    );
    await screen.findByRole("button", { name: "Apply correction" });
    fireEvent.click(screen.getByRole("button", { name: "Apply correction" }));
    expect(await screen.findByText("Apply failed")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apply correction" }),
    ).toBeInTheDocument();
  });

  it("shows a stale preview conflict and lets the instructor discard it and preview again", async () => {
    const previewTermActivityRevision = vi.fn(async () => ({
      kind: "preview" as const,
      previewToken: `token-${previewTermActivityRevision.mock.calls.length}`,
      expectedCurrentRevisionId: "plan-meeting",
      proposedRevision: revision("meeting"),
      impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] },
    }));
    const applyTermActivityRevision = vi.fn(async () => { throw new Error("Preview is stale; refresh and try again."); });
    setMockBackend({ previewTermActivityRevision, applyTermActivityRevision });
    renderDriver();
    fireEvent.click(screen.getByRole("button", { name: "Preview cancellation" }));
    await screen.findByRole("button", { name: "Apply correction" });
    fireEvent.click(screen.getByRole("button", { name: "Apply correction" }));
    expect(await screen.findByText("Preview is stale; refresh and try again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("button", { name: "Apply correction" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Preview cancellation" }));
    await waitFor(() => expect(previewTermActivityRevision).toHaveBeenCalledTimes(2));
  });

  it("surfaces preview failures without opening a correction panel", async () => {
    setMockBackend({
      previewTermActivityRevision: vi.fn(async () => {
        throw new Error("Preview failed");
      }),
    });
    renderDriver();
    fireEvent.click(
      screen.getByRole("button", { name: "Preview cancellation" }),
    );
    expect(await screen.findByText("Preview failed")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Apply correction" }),
    ).not.toBeInTheDocument();
  });

  it("blocks a moved meeting when its end is not after its start", async () => {
    const previewTermActivityRevision = vi.fn();
    setMockBackend({ previewTermActivityRevision });
    renderDriver();
    fireEvent.change(screen.getByLabelText("Move meeting start"), {
      target: { value: "2026-02-10T16:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview move" }));
    expect(
      await screen.findByText("The moved meeting must end after it starts."),
    ).toBeInTheDocument();
    expect(previewTermActivityRevision).not.toHaveBeenCalled();
  });

  it.each([true, false])("sends moved local wall times with a matching slot or null: %s", async slot => {
    const previewTermActivityRevision = vi.fn(async () => ({
      kind: "preview" as const,
      previewToken: "token",
      expectedCurrentRevisionId: "plan-meeting",
      proposedRevision: revision("meeting"),
      impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] },
    }));
    setMockBackend({ previewTermActivityRevision });
    renderDriver({ slot });
    fireEvent.change(screen.getByLabelText("Move meeting start"), {
      target: { value: "2026-02-10T16:00" },
    });
    fireEvent.change(screen.getByLabelText("Move meeting end"), {
      target: { value: "2026-02-10T17:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview move" }));
    await waitFor(() => expect(previewTermActivityRevision).toHaveBeenCalled());
    const payload = (previewTermActivityRevision.mock.calls as unknown as Array<[string, TermActivityRevisionPreviewRequest]>)[0]?.[1];
    expect(payload).toEqual(
      expect.objectContaining({
        detail: expect.objectContaining({
          calendarSlotId: slot ? "new-slot" : null,
          startsAt: new Date("2026-02-10T16:00").toISOString(),
          endsAt: new Date("2026-02-10T17:00").toISOString(),
        }),
      }),
    );
  });

  it("changes only the selected Topic action when a version has duplicate actions", async () => {
    const previewTermActivityRevision = vi.fn(async () => ({
      kind: "preview" as const,
      previewToken: "token",
      expectedCurrentRevisionId: "plan-meeting",
      proposedRevision: revision("meeting"),
      impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] },
    }));
    setMockBackend({ previewTermActivityRevision });
    renderDriver({ duplicateTopics: true });
    fireEvent.change(screen.getByLabelText("Current Topic action"), {
      target: { value: "action-practiced" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview remove Topic action" }));
    await waitFor(() => expect(previewTermActivityRevision).toHaveBeenCalled());
    const payload = (previewTermActivityRevision.mock.calls as unknown as Array<[string, TermActivityRevisionPreviewRequest]>)[0]?.[1];
    expect(payload.topicActions).toEqual([
      expect.objectContaining({ topicVersionId: "topic", action: "introduced" }),
    ]);
  });
});

it("offers placement when there is no next meeting and a planned meeting is undated", () => {
  const planned = revision("undated");
  if (planned.detail.behaviorFamily === "meeting") { planned.detail.startsAt = null; planned.detail.calendarSlotId = null; }
  const onPlaceMeetings = vi.fn();
  render(<ActiveTermDailyDriver termActivities={[activity("undated")]} revisionsByTermActivityId={{ undated: { planned, delivered: null } }} today="2026-02-10" learningModuleLabels={new Map()} topicLabels={new Map()} onApplied={vi.fn()} onPlaceMeetings={onPlaceMeetings} />);
  fireEvent.click(screen.getByRole("button", { name: "Place meetings on the calendar" }));
  expect(onPlaceMeetings).toHaveBeenCalled();
});
it("does not offer placement for archived or canceled meetings", () => {
  const canceled = revision("canceled");
  if (canceled.detail.behaviorFamily === "meeting") { canceled.detail.startsAt = null; canceled.detail.calendarSlotId = null; canceled.detail.status = "canceled"; }
  const archived = revision("archived");
  if (archived.detail.behaviorFamily === "meeting") { archived.detail.startsAt = null; archived.detail.calendarSlotId = null; }
  render(<ActiveTermDailyDriver termActivities={[activity("canceled"), { ...activity("archived"), archivedAt: "2026-01-01T00:00:00Z" }]} revisionsByTermActivityId={{ canceled: { planned: canceled, delivered: null }, archived: { planned: archived, delivered: null } }} today="2026-02-10" learningModuleLabels={new Map()} topicLabels={new Map()} onApplied={vi.fn()} onPlaceMeetings={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Place meetings on the calendar" })).not.toBeInTheDocument();
});

it("records a past milestone time through delivery correction without a confirmation checkbox", async () => {
  const preview = vi.fn(async () => ({
    kind: "preview" as const,
    previewToken: "milestone-correction",
    expectedCurrentRevisionId: null,
    requiresPastConfirmation: false,
    proposedRevision: revision("work"),
    impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] },
  }));
  const apply = vi.fn(async () => ({
    kind: "applied" as const, termActivity: activity("work"), revision: revision("work"),
  }));
  setMockBackend({ previewTermActivityRevision: preview, applyTermActivityRevision: apply });
  const planned = revision("work");
  planned.detail = {
    behaviorFamily: "coursework", effortMinMinutes: null, effortMaxMinutes: null,
    lifecycleState: null, deliveryNotes: null,
  };
  planned.milestones[0] = { ...planned.milestones[0], linkedTermActivityId: null, anchorPolicy: "standalone" };
  const onApplied = vi.fn();
  render(<ActiveTermDailyDriver termActivities={[activity("work")]}
    revisionsByTermActivityId={{ work: { planned, delivered: null } }} today="2026-02-09" timeZone="UTC"
    learningModuleLabels={new Map()} topicLabels={new Map()} onApplied={onApplied} />);
  fireEvent.change(screen.getByLabelText("Milestone time"), { target: { value: "2026-02-08T17:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview milestone change" }));
  const button = await screen.findByRole("button", { name: "Apply correction" });
  const change = expect.objectContaining({
    advancePointer: "delivered",
    milestones: [expect.objectContaining({ id: "milestone", occursAt: "2026-02-08T17:30:00.000Z" })],
  });
  expect(preview).toHaveBeenCalledWith("work", change);
  expect(screen.queryByRole("checkbox", { name: /confirm/i })).toBeNull();
  fireEvent.click(button);
  await waitFor(() => expect(onApplied).toHaveBeenCalledOnce());
  expect(apply).toHaveBeenCalledWith("work", change);
  expect(apply).not.toHaveBeenCalledWith("work", expect.objectContaining({ confirmedPast: expect.anything() }));
});
