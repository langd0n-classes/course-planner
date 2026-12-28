// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMockBackend } from "@/lib/redesign-api-client";
import type { InstructorOverviewResponse, OverviewTerm } from "@/lib/redesign-contract";
import CourseIndexPage from "./CourseIndexPage";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

describe("CourseIndexPage", () => {
  beforeEach(() => {
    push.mockReset();
  });

  afterEach(() => {
    setMockBackend(null);
    vi.clearAllMocks();
  });

  it("redirects successful course creation into the new course workspace", async () => {
    setMockBackend({
      getInstructorOverview: vi.fn(async () => ({ courses: [] })),
      createCourse: vi.fn(async () => ({
        id: "course-99",
        instructorId: "instructor-1",
        shortId: "CP-099",
        title: "New Course",
        titleIsPlaceholder: false,
        number: "EDUC 199",
        numberIsPlaceholder: false,
        description: null,
        archivedAt: null,
      })),
    });

    render(<CourseIndexPage />);

    await screen.findByText("No courses yet.");
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["No courses yet."]);
    fireEvent.click(screen.getByRole("button", { name: "New course" }));
    fireEvent.change(screen.getByLabelText("Course title"), {
      target: { value: "New Course" },
    });
    fireEvent.change(screen.getByLabelText("Course number"), {
      target: { value: "EDUC 199" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create course" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/courses/course-99");
    });
  });

  it("loads the signed-in user's demo course from the workspace", async () => {
    const loadDemoCourse = vi.fn(async () => ({ courseId: "demo-course", created: true }));
    setMockBackend({ getInstructorOverview: vi.fn(async () => ({ courses: [] })), loadDemoCourse });

    render(<CourseIndexPage />);
    await screen.findByText("No courses yet.");
    fireEvent.click(screen.getByRole("button", { name: "Load demo course" }));

    await waitFor(() => {
      expect(loadDemoCourse).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith("/courses/demo-course");
    });
  });
});

const term = (id: string, status: OverviewTerm["status"], startDate: string): OverviewTerm => ({
  id, name: id, status, startDate,
  details: null,
});

const details = (date: string) => ({
  isToday: true,
  meetings: [{ id: date, date, startsAt: date + "T13:00:00Z", endsAt: null, timeZone: "UTC", seriesLabel: "Lecture 01", title: "Sampling", topics: ["Bias"] }],
  attention: {
    awaitingConfirmation: { count: 1, items: ["Lecture 01 Sampling"] },
    gaps: { count: 0, items: [] },
    undatedMeetings: { count: 0, items: [] },
    undatedMilestones: { count: 0, items: [] },
  },
  setup: { classDays: 2, activities: 2, placedMeetings: 1, totalMeetings: 2, undatedMilestones: 0 },
});

const overview = (terms: OverviewTerm[]): InstructorOverviewResponse => ({
  courses: [{ id: "course", title: "Statistics", number: "STAT 101", terms }],
});

it("orders sections and rows, links Terms, and shows only nonzero attention counts", async () => {
  const earlier = { ...term("Earlier", "active", "2026-01-01"), details: details("2026-01-02") };
  const later = { ...term("Later", "active", "2026-01-01"), details: details("2026-01-03") };
  const future = { ...term("Future", "planned", "2026-09-01"), details: details("2026-09-02") };
  const soon = { ...term("Soon", "planned", "2026-06-01"), details: details("2026-06-02") };
  const closed = term("Closed", "closed", "2025-01-01");
  setMockBackend({ getInstructorOverview: async () => overview([closed, later, future, earlier, soon]) });
  render(<CourseIndexPage />);

  await screen.findByRole("heading", { name: "Now" });
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent))
    .toEqual(["Now", "Needs attention", "Coming up", "All courses"]);
  const now = within(screen.getByRole("region", { name: "Now" }));
  expect(now.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/terms/Earlier", "/terms/Later"]);
  expect(now.getAllByText(/Topics.*Bias/)).toHaveLength(2);
  const attention = within(screen.getByRole("region", { name: "Needs attention" }));
  expect(attention.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/terms/Earlier", "/terms/Earlier?step=attention", "/terms/Later", "/terms/Later?step=attention",
  ]);
  expect(attention.getAllByText("1 meeting awaiting confirmation")).toHaveLength(2);
  expect(attention.queryByText(/no planned meeting|with no date/)).toBeNull();
  const coming = within(screen.getByRole("region", { name: "Coming up" }));
  expect(coming.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/terms/Soon", "/terms/Soon?step=meetings", "/terms/Future", "/terms/Future?step=meetings",
  ]);
  expect(coming.getAllByText(/Next.*Place meetings/)).toHaveLength(2);
  expect(coming.getAllByText(/1 of 2/)).toHaveLength(2);
  const all = within(screen.getByRole("region", { name: "All courses" }));
  expect(all.getAllByRole("link").at(-1)).toHaveAttribute("href", "/terms/Closed");
  expect(all.getByRole("link", { name: /Closed.*Closed/ })).toBeVisible();
});

it("shows the course list alone when all Terms are closed", async () => {
  setMockBackend({ getInstructorOverview: async () => overview([term("Fall", "closed", "2025-09-01")]) });
  render(<CourseIndexPage />);
  await screen.findByText("No Term is active or planned.");
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["All courses"]);
});

it("shows loading, then an error, and retries the same request", async () => {
  const getInstructorOverview = vi.fn()
    .mockRejectedValueOnce(new Error("Network unavailable"))
    .mockResolvedValueOnce(overview([]));
  setMockBackend({ getInstructorOverview });
  render(<CourseIndexPage />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(await screen.findByRole("alert")).toHaveTextContent("Network unavailable");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("heading", { name: "All courses" });
  expect(getInstructorOverview).toHaveBeenCalledTimes(2);
  expect(getInstructorOverview.mock.calls[0]).toEqual(getInstructorOverview.mock.calls[1]);
});

it("names the failed Term and still shows the other Term and its calendar link", async () => {
  const good = { ...term("Available", "active", "2026-01-01"), details: { ...details("2026-01-02"), meetings: [] } };
  setMockBackend({ getInstructorOverview: async () => overview([term("Unavailable", "active", "2026-01-01"), good]) });
  render(<CourseIndexPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Unavailable.*could not load/i);
  const now = within(screen.getByRole("region", { name: "Now" }));
  expect(now.getByRole("link", { name: /Available/ })).toHaveAttribute("href", "/terms/Available");
  expect(now.getByText("No later meeting.")).toBeVisible();
});

it("asks the instructor to adopt meetings once class days and other Activities exist", async () => {
  const planned = {
    ...term("Fall", "planned", "2026-09-01"),
    details: {
      ...details("2026-09-02"),
      meetings: [],
      setup: { classDays: 2, activities: 1, placedMeetings: 0, totalMeetings: 0, undatedMilestones: 0 },
    },
  };
  setMockBackend({ getInstructorOverview: async () => overview([planned]) });
  render(<CourseIndexPage />);

  const coming = within(await screen.findByRole("region", { name: "Coming up" }));
  expect(coming.getByText("None yet")).toBeVisible();
  expect(coming.getByRole("link", { name: /Next: Adopt meetings/ })).toHaveAttribute("href", "/terms/Fall?step=activities");
  expect(coming.queryByText("Setup complete.")).toBeNull();
});

it.each([
  [{ classDays: 0, activities: 0, placedMeetings: 0, totalMeetings: 0, undatedMilestones: 0 }, "Set class days", "class-days"],
  [{ classDays: 2, activities: 0, placedMeetings: 0, totalMeetings: 0, undatedMilestones: 0 }, "Adopt Activities", "activities"],
  [{ classDays: 2, activities: 3, placedMeetings: 1, totalMeetings: 2, undatedMilestones: 1 }, "Place meetings", "meetings"],
  [{ classDays: 2, activities: 3, placedMeetings: 2, totalMeetings: 2, undatedMilestones: 1 }, "Date milestones", "milestones"],
])("links the next setup step to its place in the Term: %j", async (setup, action, step) => {
  const planned = { ...term("Fall", "planned", "2026-09-01"), details: { ...details("2026-09-02"), setup } };
  setMockBackend({ getInstructorOverview: async () => overview([planned]) });
  render(<CourseIndexPage />);
  expect(await screen.findByRole("link", { name: `Next: ${action}, STAT 101 Fall` })).toHaveAttribute("href", `/terms/Fall?step=${step}`);
});

it("leaves out Needs attention when no Term is active", async () => {
  setMockBackend({ getInstructorOverview: async () => overview([term("Fall", "planned", "2026-09-01")]) });
  render(<CourseIndexPage />);
  const now = within(await screen.findByRole("region", { name: "Now" }));
  expect(now.getByRole("link", { name: "Activate STAT 101 Fall" })).toHaveAttribute("href", "/terms/Fall?step=activate");
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Now", "Coming up", "All courses"]);
});
