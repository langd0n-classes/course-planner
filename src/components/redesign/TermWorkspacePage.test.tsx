// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, setMockBackend } from "@/lib/redesign-api-client";
import type {
  CalendarSlotDto,
  TermActivityDto,
  TermActivityRevisionDto,
  CourseDto,
  LearningModuleDto,
  LearningModuleVersionDto,
  SessionDto,
  TermCalendarExceptionDto,
  TermCalendarExceptionApplyRequest,
  TermCalendarExceptionPreviewRequest,
  TermCalendarExceptionPreviewResponse,
  TermDto,
  TermLearningModuleDto,
} from "@/lib/redesign-contract";
import TermPage from "@/app/terms/[id]/page";
import TermWorkspacePage from "./TermWorkspacePage";

vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  useRouter: () => ({ replace: vi.fn() }),
}));

function buildTermWorkspaceBackend() {
  const course: CourseDto = {
    id: "course-1",
    instructorId: "instructor-1",
    shortId: "CP-101",
    title: "Course Planning Studio",
    titleIsPlaceholder: false,
    number: "EDUC 210",
    numberIsPlaceholder: false,
    description: "A redesign term-workspace test fixture.",
    archivedAt: null,
  };

  let term: TermDto = {
    id: "term-1",
    courseId: course.id,
    institutionId: "institution-1",
    academicCalendarId: "calendar-1",
    code: "SP26",
    name: "Spring 2026",
    startDate: "2026-02-01",
    endDate: "2026-05-15",
    meetingPattern: null,
    status: "planned",
    closedAt: null,
    clonedFromId: null,
    archivedAt: null,
  };

  const learningModule: LearningModuleDto = {
    id: "learning-module-1",
    courseId: course.id,
    stableCode: "probability-foundations",
    currentVersionId: "learning-module-version-1",
    archivedAt: null,
  };
  const learningModuleVersion: LearningModuleVersionDto = {
    id: "learning-module-version-1",
    learningModuleId: learningModule.id,
    revision: 1,
    title: "Probability Foundations",
    description: null,
    studentDescription: null,
    learningObjectives: ["Understand distributions"],
    notes: null,
    defaultSequence: 1,
    changeSummary: null,
    publishedAt: null,
    topics: [],
  };

  const calendarSlots: CalendarSlotDto[] = Array.from({ length: 18 }, (_, index) => ({
    id: `slot-${index + 1}`,
    termId: term.id,
    academicCalendarEventId: null,
    date: `2026-02-${String(index + 1).padStart(2, "0")}`,
    slotType: "class_day",
    label: null,
    source: "meeting_roles:lecture",
    instructionalCapacity:
      index === 7
        ? "reduced_engagement"
        : index === 8
          ? "recovery"
          : index === 10
            ? "assessment_period"
          : "normal",
    capacitySource:
      index === 7
        ? "heuristic"
        : index === 8
          ? "instructor_override"
          : index === 10
            ? "instructor_override"
          : "baseline",
    capacityReason:
      index === 7
        ? "Reduced capacity before a long weekend."
        : index === 8
          ? "Recovery class after the long weekend."
          : index === 10
            ? "Assessment period session with tightened instructional load."
          : "No explicit break-proximity signal in the calendar.",
  }));

  let termLearningModules: TermLearningModuleDto[] = [];
  let calendarExceptions: TermCalendarExceptionDto[] = [];

  const createTermCalendarException = vi.fn(async (_termId: string, input: Partial<TermCalendarExceptionDto>) => {
    const exception: TermCalendarExceptionDto = {
      id: `exception-${calendarExceptions.length + 1}`,
      termId: term.id,
      action: input.action ?? "modify",
      activityTypeVersionId: input.activityTypeVersionId ?? null,
      calendarSlotId: input.calendarSlotId ?? null,
      targetDate: input.targetDate ?? null,
      startsAt: input.startsAt ?? null,
      endsAt: input.endsAt ?? null,
      label: input.label ?? null,
      reason: input.reason ?? null,
      provenance: null,
    };
    calendarExceptions = [...calendarExceptions, exception];
    return exception;
  });
  const updateTermCalendarException = vi.fn(async (_termId: string, exceptionId: string, input: Partial<TermCalendarExceptionDto>) => {
    const existing = calendarExceptions.find((exception) => exception.id === exceptionId);
    if (!existing) throw new Error("Unknown exception");
    const updated = { ...existing, ...input };
    calendarExceptions = calendarExceptions.map((exception) => exception.id === exceptionId ? updated : exception);
    return updated;
  });
  const deleteTermCalendarException = vi.fn(async (_termId: string, exceptionId: string) => {
    calendarExceptions = calendarExceptions.filter((exception) => exception.id !== exceptionId);
  });

  const previewTermCalendarException = vi.fn<(
    termId: string, input: TermCalendarExceptionPreviewRequest,
  ) => Promise<TermCalendarExceptionPreviewResponse>>(async () => ({
    previewToken: "preview-token", expectedState: "expected-state", pastDates: [],
    classDays: [], meetings: [], deliveredMeetings: [], milestones: [],
    affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] },
  }));
  const applyTermCalendarException = vi.fn(async (termId: string, input: TermCalendarExceptionApplyRequest) => {
    const { change } = input;
    if (change.operation === "delete") {
      await deleteTermCalendarException(termId, change.exceptionId);
      return { exception: null };
    }
    const exception = change.operation === "create"
      ? await createTermCalendarException(termId, change.fields)
      : await updateTermCalendarException(termId, change.exceptionId, change.fields);
    return { exception };
  });

  const transitionTerm = vi.fn(async (_termId: string, transition: "activate" | "close" | "reopen") => {
    term = {
      ...term,
      status:
        transition === "activate"
          ? "active"
          : transition === "close"
            ? "closed"
            : "active",
      closedAt: transition === "close" ? "2026-02-09T15:00:00.000Z" : null,
    };
    return term;
  });

  const adoptTermLearningModule = vi.fn(
    async (
      _termId: string,
      input: { learningModuleId: string; learningModuleVersionId: string; sequence: number; notes?: string | null },
    ) => {
      const adopted: TermLearningModuleDto = {
        id: `term-learning-module-${termLearningModules.length + 1}`,
        termId: term.id,
        courseId: course.id,
        learningModuleId: input.learningModuleId,
        learningModuleVersionId: input.learningModuleVersionId,
        deliveredLearningModuleVersionId: null,
        sequence: input.sequence,
        notes: input.notes ?? null,
      };
      termLearningModules = [...termLearningModules, adopted];
      return adopted;
    },
  );

  const backend = {
    previewMilestoneDating: vi.fn(async () => ({ kind: "preview" as const, previewToken: "empty", dates: [], creates: [], undated: [], alreadyDatedCount: 0, affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] } })),
    listTopicPrerequisites: vi.fn(async (): Promise<import("@/lib/redesign-contract").TopicPrerequisiteDto[]> => []),
    getTerm: vi.fn(async () => term),
    getCourse: vi.fn(async () => course),
    listCourseActivityTypeVersions: vi.fn(async () => []),
    listLearningModules: vi.fn(async () => [learningModule]),
    getLearningModule: vi.fn(async () => ({ learningModule, currentVersion: learningModuleVersion })),
    listLearningModuleVersions: vi.fn(async () => [learningModuleVersion]),
    listTermLearningModules: vi.fn(async () => [...termLearningModules]),
    getTermLearningModule: vi.fn(async (termLearningModuleId: string) => {
      const termLearningModule = termLearningModules.find((candidate) => candidate.id === termLearningModuleId);
      if (!termLearningModule) throw new Error(`Unknown adopted learning module ${termLearningModuleId}`);
      return termLearningModule;
    }),
    adoptTermLearningModule,
    getPlannedDeliveredDiff: vi.fn(async (termLearningModuleId: string) => ({
      termLearningModuleId,
      plannedLearningModuleVersionId: learningModuleVersion.id,
      deliveredLearningModuleVersionId: null,
      topicChanges: [],
    })),
    listTermSessions: vi.fn(async (): Promise<SessionDto[]> => [
      {
        id: "session-9",
        termId: term.id,
        termLearningModuleId: termLearningModules[0]?.id ?? null,
        calendarSlotId: "slot-9",
        sequence: 9,
        sessionType: "lecture",
        code: "L09",
        title: "Center point",
        date: "2026-02-09",
        scheduleOverrideLabel: null,
        description: null,
        format: null,
        notes: null,
        status: "scheduled",
        instructionalMode: "recovery",
        canceledAt: null,
        canceledReason: null,
        archivedAt: null,
      },
    ]),
    listTermActivitiesWithRevisions: vi.fn(async (): Promise<{ termActivities: TermActivityDto[]; revisionsByTermActivityId: Record<string, { planned: TermActivityRevisionDto | null; delivered: TermActivityRevisionDto | null }> }> => ({ termActivities: [], revisionsByTermActivityId: {} })),
    listCalendarSlots: vi.fn(async () => calendarSlots),
    listTermCalendarExceptions: vi.fn(async () => calendarExceptions),
    previewTermCalendarException,
    applyTermCalendarException,
    computeCoverageHealth: vi.fn(async () => ({
      fullyCovered: 1,
      partiallyCovered: 0,
      uncovered: 0,
      totalTopics: 1,
    })),
    listTermAssessments: vi.fn(async () => []),
    listTopics: vi.fn(async () => []),
    transitionTerm,
    createDeliveredRevision: vi.fn(async () => {
      throw new Error("createDeliveredRevision should not be called in this test");
    }),
  };

  return {
    backend, transitionTerm, adoptTermLearningModule, createTermCalendarException, updateTermCalendarException, deleteTermCalendarException,
    previewTermCalendarException, applyTermCalendarException,
  };
}

describe("TermWorkspacePage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-02-09T15:00:00.000Z"));
  });

  afterEach(() => {
    sessionStorage.clear();
    setMockBackend(null);
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("reviews lifecycle transitions and keeps calendar provenance available", async () => {
    const { backend, transitionTerm } = buildTermWorkspaceBackend();
    setMockBackend(backend);

    render(<TermWorkspacePage termId="term-1" />);

    await screen.findByRole("heading", { name: "Needs attention" });
    const slotSources = screen.getByText("Calendar date sources and capacity", { selector: "summary" });
    fireEvent.click(slotSources);
    expect(screen.getByText(/Feb 5 · Class day/).closest("li")).toHaveTextContent("Normal capacity");
    const advisory = screen.getByText(/Feb 11 · Class day/).closest("li");
    expect(advisory).toHaveTextContent("Assessment-period capacity");
    expect(advisory).toHaveTextContent("Capacity source: Instructor override");
    expect(advisory).toHaveTextContent("Schedule source: meeting_roles:lecture");
    const sources = within(slotSources.closest("details")!);
    expect(sources.getByText(/Reduced capacity$/)).toBeInTheDocument();
    expect(sources.getByText(/Recovery capacity$/)).toBeInTheDocument();
    expect(advisory).toHaveTextContent("Assessment period session with tightened instructional load.");

    fireEvent.click(screen.getByRole("button", { name: "Activate term" }));
    await screen.findByText("Activate this term?");
    expect(transitionTerm).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole("button", { name: "Activate term" })[1]!);

    await waitFor(() => {
      expect(transitionTerm).toHaveBeenCalledWith("term-1", "activate", "planned");
    });
    await screen.findByRole("button", { name: "Close term" });
  });

  it("shows the activation confirmation beside the header action", async () => {
    const { backend } = buildTermWorkspaceBackend();
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" />);

    const activate = await screen.findByRole("button", { name: "Activate term" });
    fireEvent.click(activate);
    const heading = await screen.findByText("Activate this term?");
    const header = activate.closest("header");
    expect(header).not.toBeNull();
    expect(header).toContainElement(heading);
    expect(screen.getByRole("region", { name: "Term setup and summary" })).not.toContainElement(heading);
  });

  it("restores focus to the lifecycle control when its review panel closes", async () => {
    const { backend } = buildTermWorkspaceBackend();
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" />);

    const activate = await screen.findByRole("button", { name: "Activate term" });
    activate.focus();
    fireEvent.click(activate);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Activate this term?")).not.toBeInTheDocument();
    expect(activate).toHaveFocus();
  });

  it("does not summarize planning gaps from legacy Sessions", async () => {
    const { backend } = buildTermWorkspaceBackend();
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" />);
    await screen.findByRole("heading", { name: "Needs attention" });
    // The legacy Session on 2026-02-09 neither fills a class day nor adds a count.
    expect(backend.listTermSessions).not.toHaveBeenCalled();
    expect(screen.queryByText(/have no active session assigned/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/session\(s\)/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Unscheduled sessions")).not.toBeInTheDocument();
    expect(screen.queryByText(/No session assigned/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Sessions", { selector: "p" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Meetings/ })).toBeInTheDocument();
  });

  it("counts planning gaps with the same expected meetings the calendar shows", async () => {
    const { backend } = buildTermWorkspaceBackend();
    const baseTerm = await backend.getTerm();
    backend.getTerm = vi.fn(async () => ({
      ...baseTerm,
      meetingPatterns: [{
        id: "pattern-1", termId: "term-1", activityTypeVersionId: "type", activityTypeId: "type-identity", label: "Lecture",
        daysOfWeek: ["monday", "wednesday"], startTimeLocal: "10:00", endTimeLocal: "11:00", timeZone: "America/New_York",
        startsOn: "2026-02-01", endsOn: "2026-02-18",
      }],
    }));
    const meeting: TermActivityDto = { ...undatedMeeting, activityTypeVersionId: "type-v2", activityTypeId: "type-identity", plannedRevisionId: "dated-revision" };
    const datedRevision: TermActivityRevisionDto = {
      ...undatedRevision, id: "dated-revision",
      detail: { ...undatedRevision.detail, behaviorFamily: "meeting", startsAt: "2026-02-04T15:00:00Z", endsAt: "2026-02-04T16:00:00Z", calendarSlotId: "slot-4" } as TermActivityRevisionDto["detail"],
    };
    backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [meeting], revisionsByTermActivityId: { meeting: { planned: datedRevision, delivered: null } } });
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" />);

    // Mondays and Wednesdays from 2 to 18 February: six expected meetings. A meeting of a newer version of
    // the same type fills 4 February, so five remain.
    await screen.findByRole("heading", { name: "Needs attention" });
    expect(screen.queryByText("Planning gaps")).not.toBeInTheDocument();
    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(within(attention).getAllByRole("button", { name: /No lecture on/ })).toHaveLength(5);
    expect(within(attention).getByText("5 expected meetings have no meeting scheduled.")).toBeVisible();
  });

  it("shows the pinned university term and its inherited dates apart from course meeting adjustments", async () => {
    const { backend } = buildTermWorkspaceBackend();
    const baseTerm = await backend.getTerm();
    backend.getTerm = vi.fn(async () => ({
      ...baseTerm,
      institutionTermName: "Spring 2026",
      calendarSource: {
        name: "Spring 2026", academicCalendarId: "calendar-1", academicCalendarName: "Registrar", academicCalendarVersionId: "version-1",
        version: 2, academicYear: "2025-2026", instructionalStart: "2026-02-01", instructionalEnd: "2026-04-30",
        finalsStart: "2026-05-04", finalsEnd: "2026-05-15",
        breaks: [{ id: "b1", label: "Spring break", startsOn: "2026-03-16", endsOn: "2026-03-20" }],
        holidays: [{ id: "h1", label: "Presidents Day", startsOn: "2026-02-16", endsOn: "2026-02-16" }],
        swaps: [{ id: "s1", date: "2026-02-10", effectiveWeekday: 1, label: "Monday schedule" }],
      },
    }));
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" />);

    const source = await screen.findByRole("region", { name: "University term source" });
    expect(within(source).getByText(/Pinned to Spring 2026 from the Registrar calendar, version 2/)).toBeInTheDocument();
    expect(within(source).getByText(/Spring 2026: 2026-02-01 to 2026-04-30/)).toBeInTheDocument();
    expect(within(source).getByText("Finals: 2026-05-04 to 2026-05-15")).toBeInTheDocument();
    expect(within(source).getByText(/Spring break/)).toBeInTheDocument();
    expect(within(source).getByText(/Swap: 2026-02-10 follows the Monday schedule/)).toBeInTheDocument();
    // Course meeting adjustments stay in their own section.
    expect(within(source).queryByText("Calendar exceptions")).toBeNull();
    expect(screen.getByText("Calendar exceptions", { selector: "summary" })).toBeInTheDocument();
  });

  it("shows no university term section for a saved-dates Term", async () => {
    const { backend } = buildTermWorkspaceBackend();
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" />);
    await screen.findByRole("heading", { name: "Needs attention" });
    expect(screen.queryByRole("region", { name: "University term source" })).toBeNull();
  });

  it("adopts a course learning module into the term workspace", async () => {
    const { backend, adoptTermLearningModule } = buildTermWorkspaceBackend();
    setMockBackend(backend);

    render(<TermWorkspacePage termId="term-1" />);

    await screen.findByRole("button", { name: "Adopt learning module" });
    fireEvent.click(screen.getByRole("button", { name: "Adopt learning module" }));
    await screen.findByLabelText("Learning module");

    fireEvent.click(screen.getByRole("button", { name: "Adopt learning module" }));

    await waitFor(() => {
      expect(adoptTermLearningModule).toHaveBeenCalledWith("term-1", {
        learningModuleId: "learning-module-1",
        learningModuleVersionId: "learning-module-version-1",
        sequence: 1,
        notes: null,
      });
    });

    await screen.findByText("Probability Foundations");
    expect(screen.getByText("All course learning modules are already adopted for this term.")).toBeInTheDocument();
  });

  it("records an explicit alternate schedule for a finals slot", async () => {
    const { backend, createTermCalendarException } = buildTermWorkspaceBackend();
    backend.listCalendarSlots = vi.fn(async () => [{
      id: "finals-slot", termId: "term-1", academicCalendarEventId: "event-finals", date: "2026-05-12",
      slotType: "finals", label: "Final examination period", source: "academic_calendar",
      instructionalCapacity: "assessment_period", capacitySource: "heuristic", capacityReason: "Finals.",
    }]);
    setMockBackend(backend);

    render(<TermWorkspacePage termId="term-1" />);

    const button = await screen.findByRole("button", { name: "Record alternate schedule" });
    fireEvent.click(button);
    const apply = await screen.findByRole("button", { name: "Apply exception" });
    expect(createTermCalendarException).not.toHaveBeenCalled();
    fireEvent.click(apply);

    await waitFor(() => expect(createTermCalendarException).toHaveBeenCalledWith("term-1", {
      action: "modify", calendarSlotId: "finals-slot", targetDate: "2026-05-12",
      label: "Alternate schedule: Final examination period", reason: "Instructor-approved alternate schedule.",
    }));
    expect(await screen.findByText("Calendar exception applied.")).toBeInTheDocument();
    expect(await screen.findByText(/Alternate schedule: Final examination period/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record alternate schedule" })).not.toBeInTheDocument();
  });

  it("takes an instructor from a special-schedule warning to an explicit recovery action", async () => {
    const { backend, createTermCalendarException } = buildTermWorkspaceBackend();
    backend.listCalendarSlots = vi.fn(async () => [{
      id: "warning-slot", termId: "term-1", academicCalendarEventId: "event-warning", date: "2026-05-13",
      slotType: "finals", label: "Finals makeup", source: "academic_calendar", instructionalCapacity: "assessment_period", capacitySource: "heuristic", capacityReason: "Finals.",
    }]);
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" />);
    expect(await screen.findByText(/special\/finals slot\(s\) need an explicit alternate schedule/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Record alternate schedule", hidden: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Apply exception" }));
    await waitFor(() => expect(createTermCalendarException).toHaveBeenCalledWith("term-1", expect.objectContaining({ calendarSlotId: "warning-slot" })));
  });

  it("keeps the preview for retry until apply reports a conflict", async () => {
    const { backend, applyTermCalendarException } = buildTermWorkspaceBackend();
    backend.previewTermCalendarException.mockResolvedValueOnce({
      previewToken: "preview-token", expectedState: "expected-state", pastDates: [],
      classDays: [], meetings: [], milestones: [], affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] },
      deliveredMeetings: [{ label: "Lecture as taught", date: "2026-02-10", startsAt: null, endsAt: null }],
    });
    applyTermCalendarException
      .mockRejectedValueOnce(new ApiError(400, "Confirm changes to past dates before applying"))
      .mockRejectedValueOnce(new Error("Network connection lost"))
      .mockRejectedValueOnce(new ApiError(409, "The schedule changed. Preview the exception again."));
    setMockBackend(backend);

    render(<TermWorkspacePage termId="term-1" />);
    const disclosure = await screen.findByText("Calendar exceptions", { selector: "summary" });
    const exceptions = within(disclosure.closest("details")!);
    fireEvent.click(disclosure);
    fireEvent.change(exceptions.getByLabelText("Exception target date"), { target: { value: "2026-02-10" } });
    fireEvent.click(exceptions.getByRole("button", { name: "Preview exception" }));
    const apply = await exceptions.findByRole("button", { name: "Apply exception" });
    expect(exceptions.getByRole("heading", { name: "Delivered, unchanged" })).toBeInTheDocument();
    expect(exceptions.getByText(/Lecture as taught/)).toBeInTheDocument();

    for (const message of ["Confirm changes to past dates before applying", "Network connection lost"]) {
      fireEvent.click(apply);
      expect(await exceptions.findByRole("alert")).toHaveTextContent(message);
      expect(apply).toBeEnabled();
    }
    fireEvent.click(apply);
    expect(await exceptions.findByRole("alert")).toHaveTextContent("The schedule changed. Preview the exception again.");
    expect(apply).not.toBeInTheDocument();
    expect(exceptions.getByLabelText("Exception target date")).toHaveValue("2026-02-10");
  });

  it("shows what the exception affects above Apply", async () => {
    const { backend } = buildTermWorkspaceBackend();
    backend.previewTermCalendarException.mockResolvedValueOnce({
      previewToken: "preview-token", expectedState: "expected-state", pastDates: [],
      classDays: [], meetings: [], milestones: [], deliveredMeetings: [],
      affects: {
        lostTopicActions: [{ topicId: "t", title: "Sampling", actions: ["introduced"] }],
        orderFindings: [], resolvedOrderFindings: [], modules: [{ termLearningModuleId: "m", title: "Foundations", meetingsBefore: 3, meetingsAfter: 2 }],
      },
    });
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" />);
    const disclosure = await screen.findByText("Calendar exceptions", { selector: "summary" });
    const exceptions = within(disclosure.closest("details")!);
    fireEvent.click(disclosure);
    fireEvent.change(exceptions.getByLabelText("Exception target date"), { target: { value: "2026-02-10" } });
    fireEvent.click(exceptions.getByRole("button", { name: "Preview exception" }));
    const apply = await exceptions.findByRole("button", { name: "Apply exception" });
    const section = exceptions.getByRole("region", { name: "Affects" });
    expect(within(section).getByText("Sampling loses its only Introduced action.")).toBeInTheDocument();
    expect(within(section).getByText("Foundations: 2 meetings left (from 3).")).toBeInTheDocument();
    expect(section.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(apply).toBeEnabled();
  });

  it("focuses the missing target and restores only the draft after a reload", async () => {
    const { backend, previewTermCalendarException } = buildTermWorkspaceBackend();
    setMockBackend(backend);
    const first = render(<TermWorkspacePage termId="term-1" />);
    const disclosure = await screen.findByText("Calendar exceptions", { selector: "summary" });
    fireEvent.click(disclosure);
    fireEvent.click(screen.getByRole("button", { name: "Preview exception" }));
    const target = screen.getByLabelText("Exception target date");
    expect(target).toHaveFocus();
    expect(target).toHaveAttribute("aria-invalid", "true");
    expect(target).toHaveClass("text-base", "md:text-sm");
    expect(previewTermCalendarException).not.toHaveBeenCalled();
    fireEvent.change(target, { target: { value: "2026-02-10" } });
    fireEvent.change(screen.getByLabelText("Exception label"), { target: { value: "Weather" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview exception" }));
    await screen.findByRole("button", { name: "Apply exception" });
    first.unmount();
    render(<TermWorkspacePage termId="term-1" />);
    expect(await screen.findByRole("textbox", { name: "Exception label" })).toHaveValue("Weather");
    expect(screen.queryByRole("button", { name: "Apply exception" })).toBeNull();
    expect(sessionStorage.getItem("calendar-exception:instructor-1:term-1")).toContain("Weather");
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(sessionStorage.getItem("calendar-exception:instructor-1:term-1")).toBeNull();
  });

  it("blocks preview of a restored edit when the exception has been removed", async () => {
    const { backend, createTermCalendarException, deleteTermCalendarException, previewTermCalendarException } = buildTermWorkspaceBackend();
    const exception = await createTermCalendarException("term-1", { action: "modify", targetDate: "2026-02-10", label: "Weather" });
    setMockBackend(backend);
    const first = render(<TermWorkspacePage termId="term-1" />);
    const disclosure = await screen.findByText("Calendar exceptions", { selector: "summary" });
    fireEvent.click(disclosure);
    fireEvent.click(within(disclosure.closest("details")!).getByRole("button", { name: "Edit" }));
    first.unmount();
    await deleteTermCalendarException("term-1", exception.id);
    render(<TermWorkspacePage termId="term-1" />);
    expect(await screen.findByRole("textbox", { name: "Exception label" })).toHaveValue("Weather");
    fireEvent.click(screen.getByRole("button", { name: "Preview exception" }));
    expect(screen.getByText(/This exception was removed/)).toBeInTheDocument();
    expect(previewTermCalendarException).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
    expect(sessionStorage.getItem("calendar-exception:instructor-1:term-1")).toBeNull();
  });

  it("creates, edits, and deletes Term calendar exceptions", async () => {
    const { backend, createTermCalendarException, updateTermCalendarException, deleteTermCalendarException, applyTermCalendarException } = buildTermWorkspaceBackend();
    setMockBackend(backend);

    render(<TermWorkspacePage termId="term-1" />);
    const disclosure = await screen.findByText("Calendar exceptions", { selector: "summary" });
    const exceptions = within(disclosure.closest("details")!);
    fireEvent.click(disclosure);
    fireEvent.change(exceptions.getByLabelText("Exception target date"), { target: { value: "2026-02-10" } });
    fireEvent.change(exceptions.getByLabelText("Exception label"), { target: { value: "Makeup class" } });
    fireEvent.click(exceptions.getByRole("button", { name: "Preview exception" }));
    await exceptions.findByRole("button", { name: "Apply exception" });
    expect(createTermCalendarException).not.toHaveBeenCalled();
    fireEvent.click(exceptions.getByRole("button", { name: /^Cancel$/ }));
    expect(exceptions.queryByRole("button", { name: "Apply exception" })).not.toBeInTheDocument();
    expect(exceptions.getByLabelText("Exception label")).toHaveValue("Makeup class");
    fireEvent.click(exceptions.getByRole("button", { name: "Preview exception" }));
    fireEvent.click(await exceptions.findByRole("button", { name: "Apply exception" }));

    await waitFor(() => expect(createTermCalendarException).toHaveBeenCalled());
    expect(await exceptions.findByText(/Makeup class/)).toBeInTheDocument();
    expect(sessionStorage.getItem("calendar-exception:instructor-1:term-1")).toBeNull();
    expect(applyTermCalendarException).toHaveBeenCalledWith("term-1", expect.objectContaining({
      previewToken: "preview-token", expectedState: "expected-state",
    }));
    fireEvent.click(exceptions.getByRole("button", { name: "Edit" }));
    fireEvent.change(exceptions.getByLabelText("Exception reason"), { target: { value: "Weather recovery" } });
    fireEvent.click(exceptions.getByRole("button", { name: "Preview exception" }));
    const update = await exceptions.findByRole("button", { name: "Apply exception" });
    expect(updateTermCalendarException).not.toHaveBeenCalled();
    fireEvent.click(update);

    expect(await exceptions.findByText(/Weather recovery/)).toBeInTheDocument();
    fireEvent.click(exceptions.getByRole("button", { name: "Delete" }));
    const remove = await exceptions.findByRole("button", { name: "Apply exception" });
    expect(deleteTermCalendarException).not.toHaveBeenCalled();
    fireEvent.click(remove);
    await waitFor(() => expect(deleteTermCalendarException).toHaveBeenCalledWith("term-1", "exception-1"));
    expect(await exceptions.findByText("No Term calendar exceptions recorded.")).toBeInTheDocument();
  });
});

const undatedMeeting: TermActivityDto = { id: "meeting", termId: "term-1", courseId: "course-1", activityId: "activity", plannedActivityVersionId: "version", activityTypeVersionId: "type", adoptedLabel: "Lecture", termLearningModuleId: null, ordinal: 1, lifecycleState: null, plannedRevisionId: "revision", deliveredRevisionId: null, archivedAt: null };
const undatedRevision: TermActivityRevisionDto = { id: "revision", termActivityId: "meeting", baseActivityVersionId: "version", revision: 1, title: "Meeting", summary: null, changeReason: null, createdAt: "2026-01-01T00:00:00Z", createdByInstructorId: null, topicActions: [], milestones: [], detail: { behaviorFamily: "meeting", startsAt: null, endsAt: null, calendarSlotId: null, status: "scheduled", modality: null, overrideReason: null, overrideEvidence: null } };
it("opens placement from the undated-meeting notice and reloads after apply", async () => {
  const { backend } = buildTermWorkspaceBackend();
  backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [undatedMeeting], revisionsByTermActivityId: { meeting: { planned: undatedRevision, delivered: null } } });
  const previewMeetingPlacement = vi.fn(async () => ({ kind: "preview" as const, previewToken: "token", placements: [{ termActivityId: "meeting", adoptedLabel: "Lecture", expectedPlannedRevisionId: "revision", calendarSlotId: "slot", date: "2026-03-06", startsAt: "2026-03-06T14:00:00Z", endsAt: null, timeZone: "UTC" }], unplacedMeetings: [], emptySlots: [], alreadyDatedCount: 0, missingMeetingTime: false, affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] } }));
  const applyMeetingPlacement = vi.fn(async () => { backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [], revisionsByTermActivityId: {} }); return { kind: "applied" as const, placedCount: 1, storedMeetingPatternCount: 0 }; });
  setMockBackend({ ...backend, previewMeetingPlacement, applyMeetingPlacement });
  render(<TermWorkspacePage termId="term-1" />);
  expect(await screen.findByText("1 undated meeting(s).")).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Place meetings on the calendar" })[0]);
  await screen.findByRole("button", { name: "Apply" });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() => expect(backend.listTermActivitiesWithRevisions).toHaveBeenCalledTimes(2));
  expect(screen.queryByText("1 undated meeting(s).")).not.toBeInTheDocument();
});
it("hides placement for a closed Term", async () => {
  const { backend } = buildTermWorkspaceBackend();
  const term = await backend.getTerm(); backend.getTerm.mockResolvedValue({ ...term, status: "closed" });
  backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [undatedMeeting], revisionsByTermActivityId: { meeting: { planned: undatedRevision, delivered: null } } });
  setMockBackend(backend); render(<TermWorkspacePage termId="term-1" />);
  await screen.findByText("Spring 2026");
  expect(screen.queryByRole("button", { name: "Place meetings on the calendar" })).not.toBeInTheDocument();
});

it("does not offer placement for archived meetings", async () => {
  const { backend } = buildTermWorkspaceBackend();
  backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [{ ...undatedMeeting, archivedAt: "2026-01-01T00:00:00Z" }], revisionsByTermActivityId: { meeting: { planned: undatedRevision, delivered: null } } });
  setMockBackend(backend); render(<TermWorkspacePage termId="term-1" />);
  await screen.findByText("Spring 2026");
  expect(screen.queryByRole("button", { name: "Place meetings on the calendar" })).not.toBeInTheDocument();
});

const datedRevision: TermActivityRevisionDto = { ...undatedRevision, detail: { ...undatedRevision.detail, behaviorFamily: "meeting", startsAt: "2026-02-09T14:00:00Z" } as TermActivityRevisionDto["detail"] };
function withDatedMeeting() {
  const f = buildTermWorkspaceBackend();
  f.backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [undatedMeeting], revisionsByTermActivityId: { meeting: { planned: datedRevision, delivered: null } } });
  return f;
}
it("removes a cancelled meeting from Today and attention but lists the applied exception", async () => {
  const { backend } = withDatedMeeting();
  const term = await backend.getTerm();
  backend.getTerm.mockResolvedValue({ ...term, status: "active" });
  backend.listTermCalendarExceptions.mockResolvedValue([{
    id: "snow", termId: term.id, action: "cancel", targetDate: "2026-02-09", calendarSlotId: null,
    activityTypeVersionId: null, startsAt: null, endsAt: null, reason: "Snow", label: null,
    provenance: { termCalendarExceptionPreview: { version: 1, baseSlots: {}, timeZone: "UTC" } },
  }]);
  setMockBackend(backend);
  render(<TermWorkspacePage termId="term-1" />);
  const today = await screen.findByRole("region", { name: "Today" });
  expect(within(today).getByText("Cancel · 2026-02-09")).toBeVisible();
  expect(within(today).getByText(/No future meeting is scheduled/)).toBeVisible();
  const attention = screen.getByRole("region", { name: "Needs attention" });
  expect(within(attention).queryByText("Awaiting confirmation")).toBeNull();
  expect(within(attention).queryByRole("button", { name: /Lecture 01/ })).toBeNull();
});
it("shows the order-check empty state for a dated Term", async () => {
  const { backend } = withDatedMeeting(); setMockBackend(backend); render(<TermWorkspacePage termId="term-1" />);
  expect(await screen.findByText("No order problems found.")).toBeInTheDocument();
  expect(backend.listTopicPrerequisites).toHaveBeenCalledWith("course-1");
});
it("shows a finding with Activity labels and recomputes after reload", async () => {
  const { backend } = withDatedMeeting();
  const early = { ...undatedMeeting, id: "early", adoptedLabel: "Practice" };
  const earlyRevision: TermActivityRevisionDto = { ...datedRevision, id: "early-r", termActivityId: "early", milestones: [{ id: "due", termActivityRevisionId: "early-r", sourceTemplateId: null, role: "due", label: "Practice due", linkedTermActivityId: "meeting", occursAt: "2026-02-08T12:00:00Z", timeZone: "UTC", anchorPolicy: "fixed_instant", notes: null, provenance: null }] };
  backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [undatedMeeting, early], revisionsByTermActivityId: { meeting: { planned: datedRevision, delivered: null }, early: { planned: earlyRevision, delivered: null } } });
  setMockBackend(backend); render(<TermWorkspacePage termId="term-1" />);
  expect(await screen.findByText("Practice due is due before its linked meeting.")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Date order checks" })).toHaveTextContent("Meeting (2026-02-09)");
  backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [undatedMeeting], revisionsByTermActivityId: { meeting: { planned: datedRevision, delivered: null } } });
  fireEvent.click(screen.getByRole("button", { name: "Activate term" }));
  fireEvent.click(screen.getAllByRole("button", { name: "Activate term" })[1]);
  expect(await screen.findByText("No order problems found.")).toBeInTheDocument();
  expect(screen.queryByText("Practice due is due before its linked meeting.")).not.toBeInTheDocument();
});
it("keeps the workspace and other checks when prerequisite loading fails", async () => {
  const { backend } = withDatedMeeting(); backend.listTopicPrerequisites.mockRejectedValue(new Error("Offline"));
  setMockBackend(backend); render(<TermWorkspacePage termId="term-1" />);
  expect(await screen.findByText(/Prerequisite order was not checked/)).toBeInTheDocument();
  expect(screen.getByText("No order problems found.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Needs attention" })).toBeInTheDocument();
});
it("offers milestone dating and reloads after apply", async () => {
  const { backend } = withDatedMeeting();
  const item = { termActivityId: "work", adoptedLabel: "Practice", milestoneId: null, sourceTemplateId: "t", label: "Due", linkedTermActivityId: "meeting", linkedMeetingLabel: "Lecture", occursAt: "2026-02-10T14:00:00Z", timeZone: "UTC" };
  const preview = { kind: "preview" as const, previewToken: "token", dates: [item], creates: [item], undated: [], alreadyDatedCount: 0, affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] } };
  const load = vi.fn(async () => preview);
  const apply = vi.fn(async () => { load.mockResolvedValue({ ...preview, dates: [], creates: [] }); return { kind: "applied" as const, datedCount: 1, createdCount: 0 }; });
  setMockBackend({ ...backend, previewMilestoneDating: load, applyMilestoneDating: apply }); render(<TermWorkspacePage termId="term-1" />);
  expect(await screen.findByText("1 milestone(s) ready to date or create.")).toBeInTheDocument();
  const announcement = screen.getByRole("status", { name: "Milestone dating result" });
  expect(announcement).toHaveAttribute("aria-live", "polite");
  expect(announcement).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole("button", { name: "Date milestones" }));
  const button = await screen.findByRole("button", { name: "Apply" });
  await waitFor(() => expect(button).toBeEnabled()); fireEvent.click(button);
  await waitFor(() => expect(backend.listTermActivitiesWithRevisions).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("button", { name: "Date milestones" })).not.toBeInTheDocument();
  await waitFor(() => expect(announcement).toHaveTextContent("1 milestone(s) dated or created."));
  expect(announcement).toHaveFocus();
});
it("does not preview milestone dating for a closed Term", async () => {
  const { backend } = withDatedMeeting(); backend.getTerm.mockResolvedValue({ ...await backend.getTerm(), status: "closed" });
  setMockBackend(backend); render(<TermWorkspacePage termId="term-1" />); await screen.findByText("Spring 2026");
  expect(backend.previewMilestoneDating).not.toHaveBeenCalled();
});

it("keeps the workspace usable when dating preview fails and retries", async () => {
  const { backend } = withDatedMeeting();
  backend.previewMilestoneDating.mockRejectedValueOnce(new Error("Offline"));
  setMockBackend(backend);
  render(<TermWorkspacePage termId="term-1" />);
  expect(await screen.findByText(/Milestone dates could not be checked/)).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Needs attention" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Activate term" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByText(/Milestone dates could not be checked/)).not.toBeInTheDocument());
});
it("fetches all distinct missing Topic versions in parallel and reports unmapped actions", async () => {
  const { backend } = withDatedMeeting();
  const version = (id: string) => ({ id, topicId: id, revision: 1, title: id, description: null, category: null, changeSummary: null, publishedAt: null, createdAt: "2026-01-01T00:00:00Z", createdByInstructorId: null, changeReason: null });
  const known = version("known");
  const topicActions = ["known", ...Array.from({ length: 102 }, (_, i) => `missing-${i}`), "missing-0"].map((topicVersionId, i) => ({ id: `a-${i}`, termActivityRevisionId: "revision", topicVersionId, action: "introduced" as const, notes: null, provenance: null }));
  backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [undatedMeeting], revisionsByTermActivityId: { meeting: { planned: { ...datedRevision, topicActions }, delivered: null } } });
  const releases: (() => void)[] = [];
  const getTopicVersion = vi.fn((id: string) => new Promise<ReturnType<typeof version>>((resolve, reject) => { releases.push(() => +id.slice(8) >= 100 ? reject(new Error("Missing version")) : resolve(version(id))); }));
  setMockBackend({ ...backend, listTopics: async () => [{ id: "known", courseId: "course-1", currentVersionId: "known", stableCode: "K", archivedAt: null }], getTopic: async () => ({ topic: { id: "known", courseId: "course-1", currentVersionId: "known", stableCode: "K", archivedAt: null }, currentVersion: known }), getTopicVersion });
  render(<TermWorkspacePage termId="term-1" />);
  await waitFor(() => expect(getTopicVersion).toHaveBeenCalledTimes(102));
  expect(getTopicVersion.mock.calls.map(([id]) => id)).toEqual(Array.from({ length: 102 }, (_, i) => `missing-${i}`));
  releases.forEach(release => release());
  expect(await screen.findByText(/2 Topic actions could not be checked/)).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Needs attention" })).toBeInTheDocument();
});

describe("Edit calendar entry point", () => {
  const pinnedPattern = { id: "pattern-1", termId: "term-1", activityTypeVersionId: "lec-v1", activityTypeId: "lec", label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "America/New_York", startsOn: "2026-02-01", endsOn: "2026-05-15" };
  async function pinned(status: TermDto["status"] = "planned") {
    const { backend } = buildTermWorkspaceBackend();
    const baseTerm = await backend.getTerm();
    backend.getTerm.mockImplementation(async () => ({ ...baseTerm, status, academicCalendarVersionId: "version-1", institutionTermName: "Spring 2026", meetingPatterns: [pinnedPattern] }));
    return backend;
  }

  it("opens the editor from the Term workspace and reloads the calendar after apply", async () => {
    const backend = await pinned();
    const previewTermCalendar = vi.fn(async () => ({
      kind: "preview" as const, affectedMeetingCount: 0, previewToken: "tok", expectedCurrentCalendarSlotCount: 18,
      calendarSlotCandidates: [], conflicts: [], warnings: [], scheduleEffects: [], affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] },
    }));
    const applyTermCalendar = vi.fn(async () => ({ kind: "applied" as const, calendarSlotCount: 20, warnings: [] }));
    setMockBackend({
      ...backend, previewTermCalendar, applyTermCalendar,
      listActivityTypes: async () => [], listCourseActivityTypeVersions: async () => [], listActivityTypeVersions: async () => [],
    });
    render(<TermWorkspacePage termId="term-1" />);
    const entry = await screen.findByRole("button", { name: "Edit calendar" });
    expect(entry).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(entry);
    expect(entry).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(await screen.findByLabelText("Lecture Wed"));
    fireEvent.click(screen.getByRole("button", { name: "Preview calendar changes" }));
    await screen.findByRole("region", { name: "Calendar change preview" });
    const loadsBefore = backend.getTerm.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Apply calendar changes" }));
    await waitFor(() => expect(applyTermCalendar).toHaveBeenCalledWith("term-1", expect.objectContaining({ previewToken: "tok", expectedCurrentCalendarSlotCount: 18 })));
    await waitFor(() => expect(backend.getTerm.mock.calls.length).toBeGreaterThan(loadsBefore));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Edit calendar" })).toBeNull());
  });

  it("is not offered for a closed Term or for a Term that uses saved dates", async () => {
    const closed = await pinned("closed");
    setMockBackend(closed);
    const { unmount } = render(<TermWorkspacePage termId="term-1" />);
    await screen.findByRole("heading", { name: "Needs attention" });
    expect(screen.queryByRole("button", { name: "Edit calendar" })).toBeNull();
    unmount();

    const { backend: legacy } = buildTermWorkspaceBackend();
    setMockBackend(legacy);
    render(<TermWorkspacePage termId="term-1" />);
    await screen.findByRole("heading", { name: "Needs attention" });
    expect(screen.queryByRole("button", { name: "Edit calendar" })).toBeNull();
  });
});

describe("linked setup step", () => {
  it("opens an active Term’s activities step from the URL query", async () => {
    const { backend } = buildTermWorkspaceBackend();
    await backend.transitionTerm("term-1", "activate");
    setMockBackend(backend);
    const query = new URLSearchParams("?step=activities");
    render(await TermPage({
      params: Promise.resolve({ id: "term-1" }),
      searchParams: Promise.resolve({ step: query.get("step") ?? undefined }),
    }));
    expect(await screen.findByRole("region", { name: "Today" })).toBeVisible();
    expect(await screen.findByLabelText("Learning module")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Planned vs. delivered learning modules" })).toHaveFocus());
  });

  it("opens module adoption for the activities step and keeps focus where it is after a reload", async () => {
    const { backend } = buildTermWorkspaceBackend();
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" step="activities" />);
    expect(await screen.findByLabelText("Learning module")).toBeVisible();
    const heading = screen.getByRole("heading", { name: "Planned vs. delivered learning modules" });
    await waitFor(() => expect(heading).toHaveFocus());

    // fireEvent does not move focus the way a real click does.
    const adopt = screen.getByRole("button", { name: "Adopt learning module" });
    adopt.focus();
    fireEvent.click(adopt);
    await screen.findByText("All course learning modules are already adopted for this term.");
    expect(screen.getByRole("heading", { name: "Planned vs. delivered learning modules" })).not.toHaveFocus();
  });

  it("opens the calendar editor for the class days step", async () => {
    const { backend } = buildTermWorkspaceBackend();
    const baseTerm = await backend.getTerm();
    backend.getTerm.mockImplementation(async () => ({ ...baseTerm, academicCalendarVersionId: "version-1" }));
    setMockBackend({ ...backend, listActivityTypes: async () => [], listCourseActivityTypeVersions: async () => [], listActivityTypeVersions: async () => [] });
    render(<TermWorkspacePage termId="term-1" step="class-days" />);
    expect(await screen.findByRole("button", { name: "Edit calendar" })).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(screen.getAllByRole("region", { name: "Edit calendar" })[0]).toHaveFocus());
  });

  it.each(["attention", "meetings", "milestones"] as const)("moves to Needs attention for the %s step when there is no panel to open", async (step) => {
    setMockBackend(buildTermWorkspaceBackend().backend);
    render(<TermWorkspacePage termId="term-1" step={step} />);
    const target = await screen.findByRole("heading", { name: "Needs attention" });
    await waitFor(() => expect(target).toHaveFocus());
  });

  it("does not move focus without a step", async () => {
    setMockBackend(buildTermWorkspaceBackend().backend);
    render(<TermWorkspacePage termId="term-1" />);
    await screen.findByRole("heading", { name: "Needs attention" });
    await waitFor(() => expect(document.body).toHaveFocus());
  });

  it("explains why class days cannot be set on a Term without an Institution calendar", async () => {
    setMockBackend(buildTermWorkspaceBackend().backend);
    render(<TermWorkspacePage termId="term-1" step="class-days" />);
    const target = await screen.findByText(/does not use an Institution calendar/);
    await waitFor(() => expect(target).toHaveFocus());
  });

  it("opens the dating panel with its reasons when no undated milestone can be dated", async () => {
    const { backend } = withDatedMeeting();
    const undatedWork: TermActivityRevisionDto = { ...datedRevision, milestones: [{ id: "due", termActivityRevisionId: datedRevision.id, sourceTemplateId: null, role: "due", label: "Essay due", linkedTermActivityId: null, occursAt: null, timeZone: "UTC", anchorPolicy: "fixed_instant", notes: null, provenance: null }] };
    backend.listTermActivitiesWithRevisions.mockResolvedValue({ termActivities: [undatedMeeting], revisionsByTermActivityId: { meeting: { planned: undatedWork, delivered: null } } });
    const blocked = { termActivityId: "meeting", adoptedLabel: "Essay", linkedTermActivityId: null, linkedMeetingLabel: null, milestoneId: "due", sourceTemplateId: null, label: "Essay due", reason: "invalid_time_zone" as const };
    setMockBackend({
      ...backend,
      previewMilestoneDating: async () => ({ kind: "preview" as const, previewToken: "token", dates: [], creates: [], undated: [blocked], alreadyDatedCount: 0, affects: { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] } }),
    });
    render(<TermWorkspacePage termId="term-1" step="milestones" />);
    expect(await screen.findByText(/Essay due: The template has an invalid time zone/)).toBeVisible();
    await waitFor(() => expect(screen.getByRole("region", { name: "Milestone dating" })).toHaveFocus());
  });

  it("offers no adoption form on a closed Term", async () => {
    const { backend } = buildTermWorkspaceBackend();
    const baseTerm = await backend.getTerm();
    backend.getTerm.mockImplementation(async () => ({ ...baseTerm, status: "closed" }));
    setMockBackend(backend);
    render(<TermWorkspacePage termId="term-1" step="activities" />);
    const target = await screen.findByRole("heading", { name: "Planned vs. delivered learning modules" });
    await waitFor(() => expect(target).toHaveFocus());
    expect(screen.queryByLabelText("Learning module")).toBeNull();
  });
});

it("links the missing Course modules notice to the Course workspace", async () => {
  const { backend } = buildTermWorkspaceBackend();
  backend.listLearningModules.mockResolvedValue([]);
  setMockBackend(backend);
  render(<TermWorkspacePage termId="term-1" />);
  expect(await screen.findByRole("link", { name: "Create learning modules" })).toHaveAttribute("href", "/courses/course-1");
  expect(screen.queryByText("Active Term daily driver")).not.toBeInTheDocument();
});

it("sends a named exception Activity Type and Term-local instants without a time-zone field", async () => {
  const { backend, previewTermCalendarException } = buildTermWorkspaceBackend();
  const term = await backend.getTerm();
  const version = { id: "lecture-v1", activityTypeId: "lecture", revision: 1, label: "Lecture", description: null, changeSummary: null, publishedAt: null };
  setMockBackend({
    ...backend,
    getTerm: async () => ({ ...term, meetingPatterns: [{ id: "pattern", termId: term.id, activityTypeVersionId: version.id, label: version.label,
      daysOfWeek: ["tuesday"], startTimeLocal: "10:00", endTimeLocal: "11:00", timeZone: "America/New_York", startsOn: term.startDate, endsOn: term.endDate }] }),
    listCourseActivityTypeVersions: async () => [{ courseId: term.courseId, activityTypeVersionId: version.id, enabledAt: "2026-02-01T00:00:00Z" }],
    listActivityTypes: async () => [{ id: "lecture", instructorId: "instructor-1", behaviorFamily: "meeting", currentVersionId: version.id, archivedAt: null }],
    listActivityTypeVersions: async () => [version],
  });
  render(<TermWorkspacePage termId={term.id} />);
  fireEvent.click(await screen.findByText("Calendar exceptions", { selector: "summary" }));
  expect(screen.getByRole("option", { name: "Lecture" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Exception action"), { target: { value: "add" } });
  fireEvent.change(screen.getByLabelText("Exception activity type"), { target: { value: version.id } });
  fireEvent.change(screen.getByLabelText("Exception target date"), { target: { value: "2026-02-10" } });
  fireEvent.change(screen.getByLabelText("Exception starts at"), { target: { value: "2026-02-10T10:00" } });
  fireEvent.change(screen.getByLabelText("Exception ends at"), { target: { value: "2026-02-10T11:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview exception" }));
  await waitFor(() => expect(previewTermCalendarException).toHaveBeenCalledWith(term.id, {
    change: { operation: "create", fields: expect.objectContaining({
      activityTypeVersionId: version.id, startsAt: "2026-02-10T15:00:00.000Z", endsAt: "2026-02-10T16:00:00.000Z",
    }) },
  }));
});

it("browses effective module dates, opens the inspector and dating controls, and returns from a highlighted calendar", async () => {
  const { backend, adoptTermLearningModule } = buildTermWorkspaceBackend();
  const adopted = await adoptTermLearningModule("term-1", { learningModuleId: "learning-module-1", learningModuleVersionId: "learning-module-version-1", sequence: 1 });
  const diff = await backend.getPlannedDeliveredDiff(adopted.id);
  const getPlannedDeliveredDiff = async () => ({
    ...diff,
    topicChanges: [{
      kind: "added" as const, topicId: "topic", plannedTopicVersionId: null,
      deliveredTopicVersionId: "old-topic", plannedSequence: null, deliveredSequence: 1,
    }],
  });
  const meeting = { ...undatedMeeting, termLearningModuleId: adopted.id };
  const unplaced = { ...meeting, id: "unplaced", ordinal: 2 };
  const work = { ...meeting, id: "work", ordinal: 3 };
  const milestone = (id: string, role: "release" | "due", occursAt: string) => ({
    id, termActivityRevisionId: "work-revision", sourceTemplateId: null, role, label: id,
    linkedTermActivityId: null, occursAt, timeZone: "UTC", anchorPolicy: "fixed_instant" as const, notes: null, provenance: null,
  });
  const delivered: TermActivityRevisionDto = {
    ...datedRevision, title: "Delivered lecture",
    detail: { ...undatedRevision.detail, behaviorFamily: "meeting", startsAt: "2026-02-12T14:00:00Z" } as TermActivityRevisionDto["detail"],
    topicActions: [{ id: "missing-action", termActivityRevisionId: "revision", topicVersionId: "missing-topic", action: "assessed", notes: null, provenance: null }, { id: "action", termActivityRevisionId: "revision", topicVersionId: "old-topic", action: "introduced", notes: null, provenance: null }],
  };
  const topic = { id: "topic", courseId: "course-1", currentVersionId: "current-topic", stableCode: "P", archivedAt: null };
  const currentVersion = { id: "current-topic", topicId: topic.id, revision: 2, title: "Distributions", description: null, category: null, changeSummary: null, publishedAt: null, createdAt: "2026-01-01T00:00:00Z", createdByInstructorId: null, changeReason: null };
  backend.listTermActivitiesWithRevisions.mockResolvedValue({
    termActivities: [meeting, work, unplaced],
    revisionsByTermActivityId: {
      meeting: { planned: datedRevision, delivered },
      unplaced: { planned: { ...undatedRevision, title: "Unplaced lecture" }, delivered: null },
      work: { planned: { ...undatedRevision, title: "Worksheet", detail: { behaviorFamily: "coursework" } as TermActivityRevisionDto["detail"], milestones: [
        milestone("Release", "release", "2026-02-02T14:00:00Z"),
        milestone("Later due", "due", "2026-02-15T14:00:00Z"),
        milestone("Earlier due", "due", "2026-02-11T14:00:00Z"),
      ] }, delivered: null },
    },
  });
  setMockBackend({ ...backend, getPlannedDeliveredDiff, listTopics: async () => [topic], getTopic: async () => ({ topic, currentVersion }), getTopicVersion: async (id) => {
    if (id === "missing-topic") throw new Error("Topic version unavailable");
    return { ...currentVersion, id, title: "Older title" };
  } });

  render(<TermWorkspacePage termId="term-1" />);
  const summary = await screen.findByText("Probability Foundations", { selector: "summary span" });
  expect(within(summary.closest("summary")!).getByText("Changed from plan")).toBeVisible();
  fireEvent.click(summary.closest("summary")!);
  const moduleView = within(summary.closest("article")!);
  expect(moduleView.getByRole("list", { name: "Dated activities" }).textContent).toMatch(/Feb 11.*Worksheet.*Feb 12.*Delivered lecture/);
  fireEvent.click(moduleView.getByText("Topics covered", { selector: "summary" }));
  expect(moduleView.getByText("Distributions")).toBeInTheDocument();
  expect(moduleView.getByText("Introduce")).toBeInTheDocument();
  expect(moduleView.getByText("Topic unavailable")).toBeVisible();
  fireEvent.click(moduleView.getByRole("button", { name: "Delivered lecture" }));
  const drawer = await screen.findByRole("dialog");
  expect(within(drawer).getByText("Delivered lecture")).toBeInTheDocument();
  fireEvent.keyDown(drawer, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await waitFor(() => expect(moduleView.getByRole("button", { name: "Delivered lecture" })).toHaveFocus());

  fireEvent.click(moduleView.getByRole("button", { name: "Place meeting" }));
  expect(await screen.findByRole("region", { name: "Meeting placement" })).toHaveFocus();
  fireEvent.click(moduleView.getByRole("button", { name: "Show on calendar" }));
  const calendar = within(screen.getByLabelText("Work week calendar"));
  expect(calendar.getByRole("heading", { name: /Feb 11.*Selected/ }).closest("section")).not.toHaveAttribute("aria-current", "date");
  expect(calendar.getByRole("button", { name: /Earlier due.*In highlighted module/ })).toHaveAttribute("data-module-highlighted", "true");
  fireEvent.click(screen.getByRole("button", { name: "Rolling days" }));
  const moduleDisclosure = summary.closest("details")!;
  moduleDisclosure.open = false;
  fireEvent.click(screen.getByRole("button", { name: "Return to module" }));
  expect(moduleDisclosure.open).toBe(true);
  await waitFor(() => expect(summary.closest("summary")).toHaveFocus());
  expect(screen.getByRole("button", { name: "Rolling days" })).toHaveAttribute("aria-pressed", "true");
  const rolling = within(screen.getByLabelText("Rolling days calendar"));
  expect(rolling.getByRole("heading", { name: /Feb 11.*Selected/ })).toBeVisible();
  expect(rolling.getByRole("button", { name: /Earlier due.*In highlighted module/ })).toHaveAttribute("data-module-highlighted", "true");
  fireEvent.click(screen.getByRole("button", { name: "Clear highlight" }));
  expect(screen.queryByRole("button", { name: "Clear highlight" })).not.toBeInTheDocument();
  expect(rolling.getByRole("button", { name: /Earlier due/ })).not.toHaveAttribute("data-module-highlighted");
  expect(rolling.queryByRole("button", { name: /In highlighted module/ })).not.toBeInTheDocument();
  fireEvent.click(moduleView.getByText("Planned vs. delivered", { selector: "summary" }));
  expect(moduleView.getByText("Planned snapshot")).toBeVisible();
});
