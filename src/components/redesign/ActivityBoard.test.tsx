// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setMockBackend } from "@/lib/redesign-api-client";
import type { ActivityVersionLearningModuleScopeDto, CourseActivityBoardResponse } from "@/lib/redesign-contract";
import ActivityBoard from "./ActivityBoard";

const activity = { id: "a-1", courseId: "course-1", stableCode: "W1", currentVersionId: "av-1", archivedAt: null };
const version = { id: "av-1", activityId: "a-1", revision: 1, title: "Probability workshop", summary: null, activityTypeVersionId: "type-1", changeSummary: null, publishedAt: null, detail: { behaviorFamily: "meeting" as const, defaultDurationMinutes: null, modality: null, preparationNotes: null, authoringNotes: null }, milestoneTemplates: [] };
function renderBoard(onMove = vi.fn(async () => {}), initialScopes: ActivityVersionLearningModuleScopeDto[] = [], replaceActivityLmScope: (id: string, scopes: Array<{ learningModuleId: string; emphasis?: string | null; notes?: string | null }>) => Promise<ActivityVersionLearningModuleScopeDto[]> = async (_id, scopes) => scopes.map((scope, index) => ({ id: `scope-${index}`, activityVersionId: "av-1", learningModuleId: scope.learningModuleId, emphasis: scope.emphasis ?? null, notes: scope.notes ?? null })), learningModules = [{ id: "lm-1", courseId: "course-1", stableCode: "PROB", currentVersionId: "lmv-1", archivedAt: null }], loadBoard?: () => Promise<CourseActivityBoardResponse>) {
  setMockBackend({
    getCourseActivityBoard: loadBoard ?? (async () => ({
      activities: [{
        activity, currentVersion: version,
        topicActions: [{ id: "ta-1", activityVersionId: "av-1", topicVersionId: "tv-1", action: "introduced", notes: null, provenance: null,
          siblings: [{ activityVersionId: "av-2", activityId: "a-2", activityStableCode: "W2", action: "introduced" }] }],
        learningModuleScopes: initialScopes,
      }],
      effortSizes: [],
      topicIdsByVersionId: { "tv-1": "topic-1" }, activityIdsByVersionId: {},
    })),
    listCourseEffortSizes: vi.fn(async () => []),
    listCourseEffortPartKinds: vi.fn(async () => []),
    replaceActivityLmScope, replaceActivityTopicActions: vi.fn(async () => []),
  });
  const board = (courseId: string) => <ActivityBoard courseId={courseId} learningModules={learningModules} currentVersionsByLearningModuleId={new Map(learningModules.map((module, index) => [module.id, { id: module.currentVersionId!, learningModuleId: module.id, revision: 1, title: module.id === "lm-1" ? "Probability" : "Statistics", description: null, studentDescription: null, learningObjectives: [], notes: null, defaultSequence: index + 1, changeSummary: null, publishedAt: null, topics: [] }]))} topics={[{ id: "topic-1", courseId: "course-1", stableCode: "P1", currentVersionId: "tv-1", archivedAt: null }]} currentVersionsByTopicId={new Map([["topic-1", { id: "tv-1", topicId: "topic-1", revision: 1, title: "Random variables", category: null, description: null, changeSummary: null, publishedAt: null }]])} onMove={onMove} />;
  const view = render(board("course-1"));
  return { onMove, switchCourse: (id: string) => view.rerender(board(id)) };
}

describe("ActivityBoard", () => {
  it("uses the shared move action for keyboard move controls", async () => {
    const { onMove } = renderBoard();
    const control = await screen.findByLabelText("Move Probability workshop to");
    expect(screen.getByRole("region", { name: "Probability" })).toHaveAttribute("tabindex", "0");
    fireEvent.change(control, { target: { value: "lm-1" } });
    await waitFor(() => expect(onMove).toHaveBeenCalledWith("av-1", "lm-1", {}));
    expect(screen.getByText("Moved activity to Probability.")).toBeInTheDocument();
  });

  it("keeps the pointer move control reachable and operable from the keyboard", async () => {
    const { onMove } = renderBoard();
    const control = await screen.findByLabelText("Move Probability workshop to");
    control.focus();
    fireEvent.keyDown(control, { key: "ArrowDown" });
    fireEvent.change(control, { target: { value: "lm-1" } });
    await waitFor(() => expect(onMove).toHaveBeenCalledWith("av-1", "lm-1", {}));
    expect(screen.getByLabelText("Move Probability workshop to")).toHaveFocus();
  });

  it("does not steal focus when a move control returns after a missed restore", async () => {
    const save = Promise.withResolvers<void>();
    const { switchCourse } = renderBoard(vi.fn(() => save.promise));
    const control = await screen.findByLabelText("Move Probability workshop to");
    fireEvent.change(control, { target: { value: "lm-1" } });
    const load = Promise.withResolvers<CourseActivityBoardResponse>();
    setMockBackend({ getCourseActivityBoard: () => load.promise });
    switchCourse("other");
    expect(control).not.toBeInTheDocument();
    await act(async () => save.resolve());
    await act(async () => load.resolve({
      activities: [{ activity, currentVersion: version, topicActions: [], learningModuleScopes: [] }],
      effortSizes: [], topicIdsByVersionId: {}, activityIdsByVersionId: {},
    }));
    expect(screen.getByLabelText("Move Probability workshop to")).not.toHaveFocus();
  });

  it("uses the same move action for pointer drop and exposes topic-action duplicate navigation", async () => {
    const { onMove } = renderBoard();
    const card = await screen.findByText("Probability workshop");
    fireEvent.dragStart(card.closest("article")!);
    fireEvent.drop(screen.getAllByText("Probability").find((element) => element.tagName === "P")!.parentElement!);
    await waitFor(() => expect(onMove).toHaveBeenCalledWith("av-1", "lm-1", {}));
    fireEvent.click(screen.getByRole("button", { name: /Probability workshop/ }));
    expect(await screen.findByText("Also introduced: W2")).toBeInTheDocument();
    expect(screen.getByText("Probability: Probability workshop (I)")).toBeInTheDocument();
  });

  it("renders current scopes with learning-module titles", async () => {
    renderBoard(vi.fn(async () => {}), [{ id: "scope-1", activityVersionId: "av-1", learningModuleId: "lm-1", emphasis: "Review", notes: "Connect ideas" }]);
    fireEvent.click(await screen.findByRole("button", { name: /Probability workshop/ }));
    expect(await screen.findByText("Learning-module scope")).toBeInTheDocument();
    expect(screen.getAllByText("Probability").length).toBeGreaterThan(0);
    expect(screen.getByText("Emphasis: Review")).toBeInTheDocument();
    expect(screen.getByText("Notes: Connect ideas")).toBeInTheDocument();
  });

  it("adds a scope with the full list and joins Cross-cutting", async () => {
    const replace = vi.fn(async (_id: string, scopes: Array<{ learningModuleId: string; emphasis?: string | null; notes?: string | null }>) => scopes.map((scope, index) => ({ id: `saved-${index}`, activityVersionId: "av-1", ...scope })));
    renderBoard(vi.fn(async () => {}), [], replace as (id: string, scopes: Array<{ learningModuleId: string; emphasis?: string | null; notes?: string | null }>) => Promise<ActivityVersionLearningModuleScopeDto[]>);
    fireEvent.click(await screen.findByRole("button", { name: /Probability workshop/ }));
    fireEvent.change(screen.getByLabelText("Add learning-module scope"), { target: { value: "lm-1" } });
    fireEvent.change(screen.getByLabelText("Scope emphasis"), { target: { value: "Practice" } });
    fireEvent.change(screen.getByLabelText("Scope notes"), { target: { value: "Use examples" } });
    fireEvent.click(screen.getByRole("button", { name: "Add scope" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("av-1", [{ learningModuleId: "lm-1", emphasis: "Practice", notes: "Use examples" }]));
    expect(screen.getAllByText("Cross-cutting").length).toBeGreaterThan(0);
  });

  it("keeps existing scopes in the payload when adding another", async () => {
    const replace = vi.fn(async (_id: string, scopes: Array<{ learningModuleId: string; emphasis?: string | null; notes?: string | null }>) => scopes.map((scope, index) => ({ id: `saved-${index}`, activityVersionId: "av-1", learningModuleId: scope.learningModuleId, emphasis: scope.emphasis ?? null, notes: scope.notes ?? null })));
    renderBoard(
      vi.fn(async () => {}),
      [{ id: "scope-1", activityVersionId: "av-1", learningModuleId: "lm-1", emphasis: "Keep", notes: "Existing" }],
      replace,
      [
        { id: "lm-1", courseId: "course-1", stableCode: "PROB", currentVersionId: "lmv-1", archivedAt: null },
        { id: "lm-2", courseId: "course-1", stableCode: "STAT", currentVersionId: "lmv-2", archivedAt: null },
      ],
    );
    fireEvent.click(await screen.findByRole("button", { name: /Probability workshop/ }));
    fireEvent.change(screen.getByLabelText("Add learning-module scope"), { target: { value: "lm-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add scope" }));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("av-1", [
        { learningModuleId: "lm-1", emphasis: "Keep", notes: "Existing" },
        { learningModuleId: "lm-2", emphasis: null, notes: null },
      ]),
    );
  });

  it("removes the last scope and leaves Cross-cutting", async () => {
    const replace = vi.fn(async () => []);
    renderBoard(vi.fn(async () => {}), [{ id: "scope-1", activityVersionId: "av-1", learningModuleId: "lm-1", emphasis: null, notes: null }], replace as (id: string, scopes: Array<{ learningModuleId: string; emphasis?: string | null; notes?: string | null }>) => Promise<ActivityVersionLearningModuleScopeDto[]>);
    fireEvent.click(await screen.findByRole("button", { name: /Probability workshop/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Probability learning-module scope" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("av-1", []));
    expect(screen.getByText("No learning-module scopes yet.")).toBeInTheDocument();
    expect(screen.getAllByText("Unassigned")[0]!.parentElement?.parentElement).toContainElement(screen.getAllByText("Probability workshop")[0]);
  });

  it("announces a failed save without changing displayed scopes", async () => {
    const replace = vi.fn(async () => { throw new Error("Scope save failed"); });
    renderBoard(vi.fn(async () => {}), [{ id: "scope-1", activityVersionId: "av-1", learningModuleId: "lm-1", emphasis: "Keep", notes: null }], replace as (id: string, scopes: Array<{ learningModuleId: string; emphasis?: string | null; notes?: string | null }>) => Promise<ActivityVersionLearningModuleScopeDto[]>);
    fireEvent.click(await screen.findByRole("button", { name: /Probability workshop/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Probability learning-module scope" }));
    expect(await screen.findByText("Emphasis: Keep")).toBeInTheDocument();
    expect(screen.getByText("Scope save failed")).toBeInTheDocument();
  });
});

it("keeps Topic gaps hidden until the board loads and opens the selected Topic after retry", async () => {
  const load = vi.fn<() => Promise<CourseActivityBoardResponse>>().mockRejectedValueOnce(new Error("Board unavailable")).mockResolvedValue({
    activities: [{ activity, currentVersion: version, topicActions: [], learningModuleScopes: [] }],
    effortSizes: [],
    topicIdsByVersionId: {}, activityIdsByVersionId: {},
  });
  renderBoard(undefined, undefined, undefined, undefined, load);
  expect(screen.getByText("Loading Activity board…")).toBeInTheDocument();
  expect(screen.queryByText("No activity placement")).toBeNull();
  await screen.findByRole("alert");
  expect(screen.queryByText("No activity placement")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry Activity board" }));
  fireEvent.click(await screen.findByRole("button", { name: "No activity placement" }));
  fireEvent.change(screen.getByLabelText("Activity for Random variables"), { target: { value: "av-1" } });
  expect(screen.getByRole("heading", { name: "Probability workshop" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Introduce Random variables" })).toHaveClass("min-h-11");
  expect(load).toHaveBeenCalledTimes(2);
  setMockBackend(null);
});

const courseworkBoard: CourseActivityBoardResponse = {
  activities: [{
    activity,
    currentVersion: {
      ...version,
      detail: {
        behaviorFamily: "coursework",
        submissionPolicy: null,
        releasePolicy: null,
        authoringNotes: null,
        effortMinMinutes: 30,
        effortMaxMinutes: 45,
      },
    },
    topicActions: [],
    learningModuleScopes: [],
  }],
  effortSizes: [],
  topicIdsByVersionId: {}, activityIdsByVersionId: {},
};

const boardProps = {
  courseId: "course-1",
  learningModules: [],
  currentVersionsByLearningModuleId: new Map(),
  topics: [],
  currentVersionsByTopicId: new Map(),
};

it("keeps an open Activity's unsaved effort during a board refresh", async () => {
  let finishRefresh!: (board: CourseActivityBoardResponse) => void;
  const refresh = new Promise<CourseActivityBoardResponse>((resolve) => { finishRefresh = resolve; });
  const load = vi.fn().mockResolvedValueOnce(courseworkBoard).mockReturnValueOnce(refresh);
  setMockBackend({
    getCourseActivityBoard: load,
    listCourseEffortSizes: async () => [],
    listCourseEffortPartKinds: async () => [],
  });

  const { rerender } = render(<ActivityBoard {...boardProps} effortSettingsRevision={0} />);
  fireEvent.click(await screen.findByRole("button", { name: /Probability workshop/ }));
  const estimate = screen.getByLabelText("Estimate low minutes");
  fireEvent.change(estimate, { target: { value: "35" } });

  rerender(<ActivityBoard {...boardProps} effortSettingsRevision={1} />);
  expect(load).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("Loading Activity board…")).toBeNull();
  expect(screen.getByLabelText("Estimate low minutes")).toBe(estimate);
  await act(async () => finishRefresh(courseworkBoard));
  expect(screen.getByLabelText("Estimate low minutes")).toHaveValue(35);
});

it("shows an effort-size load error with a working retry", async () => {
  const sizes = vi.fn()
    .mockRejectedValueOnce(new Error("Sizes unavailable"))
    .mockResolvedValue([{
      id: "size-1", courseId: "course-1", scale: "student", label: "Short", sequence: 1,
      minMinutes: 30, maxMinutes: 45, createdAt: "", updatedAt: "",
    }]);

  setMockBackend({
    getCourseActivityBoard: async () => courseworkBoard,
    listCourseEffortSizes: sizes,
    listCourseEffortPartKinds: async () => [],
  });
  try {
    render(<ActivityBoard {...boardProps} />);
    fireEvent.click(await screen.findByRole("button", { name: /Probability workshop/ }));
    expect(await screen.findByText("Unable to load effort sizes.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry effort sizes" }));
    expect(await screen.findByRole("option", { name: /Short/ })).toBeInTheDocument();
    expect(screen.queryByText("Unable to load effort sizes.")).toBeNull();
    expect(sizes).toHaveBeenCalledTimes(2);
  } finally {
    setMockBackend(null);
  }
});
