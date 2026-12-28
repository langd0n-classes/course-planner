// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { redesignApi, setMockBackend } from "@/lib/redesign-api-client";
import { createCourseworkActivityVersion } from "@/lib/redesign-fixtures";
import type { ActivityVersionDto, CourseActivityBoardResponse, TopicDto } from "@/lib/redesign-contract";
import ActivityBoard from "./ActivityBoard";

afterEach(() => { setMockBackend(null); vi.restoreAllMocks(); });

const mkVersion = (id: string, title: string): ActivityVersionDto => ({ id: `av-${id}`, activityId: `a-${id}`, revision: 1, title, summary: null, activityTypeVersionId: "type-1", changeSummary: null, publishedAt: null, detail: { behaviorFamily: "meeting", defaultDurationMinutes: null, modality: null, preparationNotes: null, authoringNotes: null }, milestoneTemplates: [] });
const mkActivity = (id: string) => ({ id: `a-${id}`, courseId: "course-1", stableCode: id.toUpperCase(), currentVersionId: `av-${id}`, archivedAt: null });
const action = (activity: string, topic: string, kind: "introduced" | "practiced" | "assessed") => ({ id: `ta-${activity}-${topic}-${kind}`, activityVersionId: `av-${activity}`, topicVersionId: `tv-${topic}`, action: kind, notes: null, provenance: null, siblings: [] });
const topics: TopicDto[] = ["joins", "indexes", "views"].map((id) => ({ id: `t-${id}`, courseId: "course-1", stableCode: `TOP-${id.toUpperCase()}`, currentVersionId: `tv-${id}`, archivedAt: null }));
const titles: Record<string, string> = { joins: "Joins", indexes: "Indexes", views: "Views" };
const categories: Record<string, string> = { joins: "Queries", indexes: "Storage", views: "Queries" };
const module = (id: string, title: string, sequence: number, activities: string[]) => ({
  learningModule: { id: `lm-${id}`, courseId: "course-1", stableCode: id.toUpperCase(), currentVersionId: `lmv-${id}`, archivedAt: null },
  version: { id: `lmv-${id}`, learningModuleId: `lm-${id}`, revision: 1, title, description: null, studentDescription: null, learningObjectives: [], notes: null, defaultSequence: sequence, changeSummary: null, publishedAt: null, topics: [], activities: activities.map((a, index) => ({ activityVersionId: `av-${a}`, sequence: index + 1, notes: null })) },
});
// Quiz sits in the first Module, lecture in the second: a real inversion for "joins".
const modules = [module("one", "Foundations", 1, ["quiz", "lab"]), module("two", "Advanced", 2, ["lecture"])];
const board: CourseActivityBoardResponse = {
  activities: [
    // List order puts the lecture first; Module order must still win.
    { activity: mkActivity("lecture"), currentVersion: mkVersion("lecture", "Join lecture"), topicActions: [action("lecture", "joins", "introduced"), action("lecture", "indexes", "introduced")], learningModuleScopes: [] },
    { activity: mkActivity("quiz"), currentVersion: mkVersion("quiz", "Join quiz"), topicActions: [action("quiz", "joins", "assessed")], learningModuleScopes: [] },
    { activity: mkActivity("lab"), currentVersion: mkVersion("lab", "Index lab"), topicActions: [], learningModuleScopes: [] },
  ],
  effortSizes: [],
  topicIdsByVersionId: { "tv-joins": "t-joins", "tv-indexes": "t-indexes", "tv-views": "t-views" },
  activityIdsByVersionId: {},
};

function renderBoard(props: Partial<React.ComponentProps<typeof ActivityBoard>> = {}, boardOverride: CourseActivityBoardResponse = board, boardModules = modules) {
  setMockBackend({ getCourseActivityBoard: async () => boardOverride, listCourseEffortSizes: async () => [], listCourseEffortPartKinds: async () => [], replaceActivityTopicActions: vi.fn(async () => []) });
  return render(<ActivityBoard courseId="course-1" learningModules={boardModules.map((m) => m.learningModule)}
    currentVersionsByLearningModuleId={new Map(boardModules.map((m) => [m.learningModule.id, m.version]))}
    topics={topics}
    currentVersionsByTopicId={new Map(topics.map((topic) => [topic.id, { id: topic.currentVersionId!, topicId: topic.id, revision: 1, title: titles[topic.id.slice(2)]!, category: categories[topic.id.slice(2)]!, description: null, changeSummary: null, publishedAt: null }]))}
    {...props} />);
}

describe("Activity inspector", () => {
  it("moves focus to the inspector when a card is selected and returns it on close", async () => {
    renderBoard();
    const cardButton = await screen.findByRole("button", { name: /Join quiz/ });
    cardButton.focus();
    fireEvent.click(cardButton);
    expect(screen.getByRole("heading", { name: "Join quiz" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Close Activity detail" }));
    expect(screen.queryByRole("complementary", { name: "Activity detail" })).toBeNull();
    expect(screen.getByRole("button", { name: /Join quiz/ })).toHaveFocus();
  });

  it("explains I, P and A in one line and on each button", async () => {
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /Join quiz/ }));
    const inspector = screen.getByRole("complementary", { name: "Activity detail" });
    expect(within(inspector).getByText("I = Introduce · P = Practice · A = Assess")).toBeInTheDocument();
    expect(within(inspector).getByRole("button", { name: "Practice Joins" })).toHaveTextContent("Practice");
    expect(within(inspector).getByRole("button", { name: "Practice Joins" })).toHaveAttribute("title", "Practice Joins");
  });

  it("filters Topics by title, code or category and keeps the actions reachable", async () => {
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /Join quiz/ }));
    const inspector = screen.getByRole("complementary", { name: "Activity detail" });
    expect(within(inspector).getByRole("button", { name: "Assess Views" })).toBeInTheDocument();
    const filter = within(inspector).getByRole("searchbox", { name: "Filter Topics" });
    fireEvent.change(filter, { target: { value: "storage" } });
    expect(within(inspector).queryByRole("button", { name: "Assess Views" })).toBeNull();
    expect(within(inspector).getByRole("button", { name: "Assess Indexes" })).toBeInTheDocument();
    expect(within(inspector).getByText("Showing 1 of 3 Topics")).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "top-vie" } });
    expect(within(inspector).getByRole("button", { name: "Assess Views" })).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "zzz" } });
    expect(within(inspector).getByText("No Topic matches “zzz”.")).toBeInTheDocument();
  });

  it("keeps the filter when another Activity is selected", async () => {
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /Join quiz/ }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter Topics" }), { target: { value: "views" } });
    fireEvent.click(screen.getByRole("button", { name: /Index lab/ }));
    expect(screen.getByRole("searchbox", { name: "Filter Topics" })).toHaveValue("views");
  });

  it("opens the Activity named by initialActivityId", async () => {
    renderBoard({ initialActivityId: "a-lab" });
    expect(await screen.findByRole("heading", { name: "Index lab" })).toHaveFocus();
  });
});

describe("Course Topic flow", () => {
  it("orders by Module sequence, shows the Module, and flags order problems", async () => {
    renderBoard();
    const flow = (await screen.findByRole("heading", { name: "Topic flow" })).parentElement!;
    const joins = within(flow).getByRole("listitem", { name: "Joins" });
    const steps = within(joins).getAllByRole("listitem").map((item) => item.textContent);
    expect(steps).toEqual(["Foundations: Join quiz (A)", "Advanced: Join lecture (I)"]);
    expect(within(joins).getByText("Joins is assessed in Join quiz (Foundations) before it is introduced in Join lecture (Advanced).")).toBeInTheDocument();
    const indexes = within(flow).getByRole("listitem", { name: "Indexes" });
    expect(within(indexes).getByText("Indexes is introduced in Join lecture (Advanced) but never practiced or assessed.")).toBeInTheDocument();
    expect(within(flow).getByRole("status")).toHaveTextContent("2 flow findings");
  });

  it("does not block editing when there are findings", async () => {
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /Join quiz/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Introduce Joins" })).toBeEnabled());
  });
});

describe("Course flow ordering and placement (#166 review)", () => {
  it("keeps a Module placement and its order finding after an effort-only Activity version", async () => {
    const pinned = [module("one", "Foundations", 1, ["quiz-old"]), module("two", "Advanced", 2, ["lecture"])];
    renderBoard({}, { ...board, activityIdsByVersionId: { "av-quiz-old": "a-quiz", "av-quiz": "a-quiz", "av-lecture": "a-lecture", "av-lab": "a-lab" } }, pinned);
    const joins = await screen.findByRole("listitem", { name: "Joins" });
    expect(joins).toHaveTextContent("Foundations: Join quiz (A)");
    expect(joins).toHaveTextContent("Join quiz (Foundations) before it is introduced");
    expect(screen.getByRole("region", { name: "Unassigned" })).not.toHaveTextContent("Join quiz");
  });

  it("orders the flow by Module across Topic versions", async () => {
    const ordered = [module("one", "Foundations", 1, ["lecture"]), module("two", "Advanced", 2, ["quiz"]), module("three", "Capstone", 3, ["lecture"])];
    const versions: CourseActivityBoardResponse = {
      activities: [
        { activity: mkActivity("quiz"), currentVersion: mkVersion("quiz", "Join quiz"), topicActions: [{ ...action("quiz", "joins", "assessed"), topicVersionId: "tv-joins-2" }], learningModuleScopes: [] },
        { activity: mkActivity("lecture"), currentVersion: mkVersion("lecture", "Join lecture"), topicActions: [action("lecture", "joins", "introduced")], learningModuleScopes: [] },
      ],
      effortSizes: [], topicIdsByVersionId: { "tv-joins": "t-joins", "tv-joins-2": "t-joins" }, activityIdsByVersionId: {},
    };
    renderBoard({}, versions, ordered);
    const joins = await screen.findByRole("listitem", { name: "Joins" });
    expect(within(joins).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Foundations: Join lecture (I)", "Advanced: Join quiz (A)", "Capstone: Join lecture (I)",
    ]);
  });

  it("lists each Module of a repeated Activity and still reports the inversion", async () => {
    const again = [module("one", "Foundations", 1, ["quiz"]), module("two", "Advanced", 2, ["lecture"]), module("three", "Capstone", 3, ["quiz"])];
    renderBoard({}, { ...board, activities: board.activities.slice(0, 2) }, again);
    const repeated = await screen.findByRole("listitem", { name: "Joins" });
    expect(within(repeated).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Foundations: Join quiz (A)", "Advanced: Join lecture (I)", "Capstone: Join quiz (A)",
    ]);
    expect(repeated).toHaveTextContent("Join quiz (Foundations) before it is introduced");
  });

  it("passes the saved version's Activity to the next move", async () => {
    const onMove = vi.fn(async (..._args: unknown[]) => {});
    const coursework = createCourseworkActivityVersion();
    vi.spyOn(redesignApi, "createActivityVersion").mockResolvedValue({ ...mkVersion("quiz", "Join quiz"), detail: coursework.detail, id: "av-quiz-2", revision: 2 });
    const quiz = { ...mkVersion("quiz", "Join quiz"), detail: coursework.detail };
    renderBoard({ onMove }, { ...board, activities: board.activities.map((entry) => entry.activity.id === "a-quiz" ? { ...entry, currentVersion: quiz } : entry) });
    fireEvent.click(await screen.findByRole("button", { name: /Join quiz/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Save effort draft|Publish effort/ }));
    await screen.findByText("Effort saved in a new Activity version.");
    fireEvent.change(screen.getByLabelText("Move Join quiz to"), { target: { value: "lm-two" } });
    await waitFor(() => expect(onMove).toHaveBeenCalled());
    expect(onMove.mock.calls[0]![2]).toMatchObject({ "av-quiz-2": "a-quiz" });
  });

  it("renders one flow row per Module when the same quiz is in two Modules", async () => {
    const again = [module("one", "Foundations", 1, ["quiz"]), module("two", "Advanced", 2, ["lecture"]), module("three", "Capstone", 3, ["quiz"])];
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    renderBoard({}, { ...board, activities: board.activities.slice(0, 2) }, again);
    await screen.findByRole("listitem", { name: "Joins" });
    expect(error.mock.calls.flat().join(" ")).not.toContain("same key");
  });
});
