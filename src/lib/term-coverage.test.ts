import { expect, it } from "vitest";
import { buildTermCoverage } from "./term-coverage";
import { buildTermWorkspaceModel } from "./term-calendar";
import { createCourseworkRevisionDetail, createMeetingRevisionDetail, createTermActivity, createTermActivityMilestone, createTermActivityRevision, createTermActivityRevisionTopicAction } from "./redesign-fixtures";

it("uses effective revisions and stable Topic identities for dated actions and gaps", () => {
  const meeting = createTermActivity({ id: "meeting" });
  const work = createTermActivity({ id: "work" });
  const canceled = createTermActivity({ id: "canceled" });
  const undated = createTermActivity({ id: "undated" });
  const action = (topicVersionId: string, level: "introduced" | "practiced" | "assessed") =>
    createTermActivityRevisionTopicAction({ topicVersionId, action: level });
  const revisions = {
    meeting: {
      planned: createTermActivityRevision({ detail: createMeetingRevisionDetail(), topicActions: [action("v2", "assessed")] }),
      delivered: createTermActivityRevision({ detail: createMeetingRevisionDetail({ startsAt: "2027-01-20T02:00:00Z" }), topicActions: [action("v1", "introduced")] }),
    },
    canceled: {
      planned: createTermActivityRevision({ detail: createMeetingRevisionDetail({ startsAt: "2027-01-21T15:00:00Z", status: "canceled" }), topicActions: [action("v2", "assessed")] }),
      delivered: null,
    },
    undated: {
      planned: createTermActivityRevision({ detail: createCourseworkRevisionDetail(), milestones: [], topicActions: [action("v2", "assessed")] }),
      delivered: null,
    },
    work: {
      planned: createTermActivityRevision({
        detail: { ...createCourseworkRevisionDetail(), behaviorFamily: "assessment", modality: null },
        topicActions: [action("v2", "practiced")],
        milestones: [createTermActivityMilestone({ occursAt: "2027-01-22T15:00:00Z" }), createTermActivityMilestone({ role: "release", occursAt: "2027-01-21T18:00:00Z" })],
      }),
      delivered: null,
    },
  } satisfies Parameters<typeof buildTermWorkspaceModel>[0]["revisionsByTermActivityId"];
  const activities = [meeting, work, canceled, undated];
  const model = buildTermWorkspaceModel({
    term: { startDate: "2027-01-01", endDate: "2027-05-01" }, today: "2027-01-19",
    timeZone: "America/New_York", calendarSlots: [], exceptions: [], termActivities: activities,
    revisionsByTermActivityId: revisions,
  });
  const coverage = buildTermCoverage(model, activities, revisions,
    [{ topicId: "topic", title: "Sampling" }, { topicId: "uncovered", title: "Inference" }],
    new Map([["v1", "topic"], ["v2", "topic"]]));
  expect(coverage.topics).toMatchObject([
    { id: "topic", gaps: ["Never assessed"], events: [{ date: "2027-01-19", action: "introduced" }, { date: "2027-01-22", action: "practiced" }] },
    { id: "uncovered", gaps: ["No coverage"], events: [] },
  ]);
  expect(coverage.assessments).toEqual([work]);
});

it("uses the earliest dated milestone without a due date across 64 Topics", () => {
  const topics = Array.from({ length: 64 }, (_, index) => ({ topicId: `topic-${index}`, title: `Topic ${index}` }));
  const work = createTermActivity({ id: "work" });
  const revisions = {
    work: { delivered: null, planned: createTermActivityRevision({
      detail: createCourseworkRevisionDetail(),
      milestones: [
        createTermActivityMilestone({ role: "release", occursAt: "2027-01-23T15:00:00Z" }),
        createTermActivityMilestone({ role: "review", occursAt: "2027-01-21T15:00:00Z" }),
        createTermActivityMilestone({ role: "due", occursAt: null }),
      ],
      topicActions: topics.map(({ topicId }) => createTermActivityRevisionTopicAction({ topicVersionId: topicId })),
    }) },
  };
  const model = buildTermWorkspaceModel({
    term: { startDate: "2027-01-01", endDate: "2027-05-01" }, today: "2027-05-02",
    timeZone: "America/New_York", calendarSlots: [], exceptions: [], termActivities: [work],
    revisionsByTermActivityId: revisions,
  });
  const coverage = buildTermCoverage(model, [work], revisions, topics,
    new Map(topics.map(({ topicId }) => [topicId, topicId])));
  expect(coverage.topics).toHaveLength(64);
  expect(coverage.uncovered).toBe(0);
  expect(coverage.topics.map(({ events }) => events.map(({ date }) => date)))
    .toEqual(topics.map(() => ["2027-01-21"]));
});
