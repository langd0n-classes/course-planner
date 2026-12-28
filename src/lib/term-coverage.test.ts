import { expect, it } from "vitest";
import { checkTermOrder } from "./term-order-checks";
import { buildTermModuleDates } from "./term-module-dates";
import { buildTermCoverage } from "./term-coverage";
import { buildTermWorkspaceModel } from "./term-calendar";
import { createCourseworkRevisionDetail, createMeetingRevisionDetail, createTermActivity, createTermActivityMilestone, createTermActivityRevision, createTermActivityRevisionTopicAction } from "./redesign-fixtures";

it.each(["release", "phase_release", "work"] as const)("agrees with order checks and module dates for a %s start and two deadlines", (role) => {
  const work = createTermActivity({ id: "work", termLearningModuleId: "module" });
  const lecture = createTermActivity({ id: "lecture", termLearningModuleId: "module" });
  const topic = { id: "v", topicId: "t", title: "Sampling", revision: 1, description: null,
    category: null, changeSummary: null, publishedAt: null };
  const action = (level: "introduced" | "practiced" | "assessed") =>
    createTermActivityRevisionTopicAction({ topicVersionId: topic.id, action: level });
  const revisions = {
    work: { delivered: null, planned: createTermActivityRevision({
      detail: createCourseworkRevisionDetail(),
      milestones: [
        createTermActivityMilestone({ id: "last", occursAt: "2027-02-20T15:00:00Z" }),
        createTermActivityMilestone({ id: "first", occursAt: "2027-02-05T15:00:00Z" }),
        createTermActivityMilestone({ id: "start", role, occursAt: "2027-02-02T01:00:00Z" }),
      ],
      topicActions: [action("introduced"), action("practiced"), action("assessed")],
    }) },
    lecture: { delivered: null, planned: createTermActivityRevision({
      detail: createMeetingRevisionDetail({ startsAt: "2027-02-10T15:00:00Z" }),
      milestones: [], topicActions: [action("practiced")],
    }) },
  };
  const input = {
    term: { startDate: "2027-01-01", endDate: "2027-05-01" }, today: "2027-01-19",
    timeZone: "America/New_York", calendarSlots: [], exceptions: [], termActivities: [work, lecture],
    revisionsByTermActivityId: revisions,
  };
  const calendar = buildTermWorkspaceModel(input);
  const coverage = buildTermCoverage(calendar, input.termActivities, revisions, [topic], new Map([["v", "t"]]));
  const events = coverage.topics[0].events;
  expect(events).toMatchObject([
    { action: "introduced", date: "2027-02-01" },
    { action: "practiced", date: "2027-02-01" },
    { action: "practiced", date: "2027-02-10" },
    { action: "assessed", date: "2027-02-20" },
  ]);
  const modules = buildTermModuleDates(calendar, input.termActivities, revisions, [topic], new Map([["v", topic]]));
  expect(modules.get("module")?.dated[0]).toMatchObject({ id: "work", date: events[0].date });
  const order = { ...input, calendar, topicVersions: [topic], prerequisites: [] };
  expect(checkTermOrder(order).findings).toEqual([]);
  revisions.work.planned.topicActions = [action("practiced"), action("assessed")];
  revisions.lecture.planned.topicActions = [action("introduced")];
  expect(checkTermOrder(order).findings).toMatchObject([
    { kind: "practiced_before_introduced", dates: [events[1].date, events[2].date] },
  ]);
  revisions.lecture.planned.detail = createMeetingRevisionDetail({ startsAt: "2027-02-21T15:00:00Z" });
  expect(checkTermOrder({ ...order, calendar: buildTermWorkspaceModel(input) }).findings).toContainEqual(
    expect.objectContaining({ kind: "assessed_before_introduced", dates: [events[3].date, "2027-02-21"] }),
  );
});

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
    { id: "topic", gaps: ["Never assessed"], events: [{ date: "2027-01-19", action: "introduced" }, { date: "2027-01-21", action: "practiced" }] },
    { id: "uncovered", gaps: ["No coverage"], events: [] },
  ]);
  expect(coverage.assessments).toEqual([work]);
});

it("uses the first release without a dated deadline across 64 Topics", () => {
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
    .toEqual(topics.map(() => ["2027-01-23"]));
});

it("does not count a Topic action that the delivered record marks not covered", () => {
  const meeting = createTermActivity({ id: "meeting" });
  const planned = createTermActivityRevision({
    detail: createMeetingRevisionDetail(),
    topicActions: [createTermActivityRevisionTopicAction({ topicVersionId: "v1", action: "introduced" })],
  });
  const delivered = createTermActivityRevision({
    detail: createMeetingRevisionDetail(),
    topicActions: [createTermActivityRevisionTopicAction({
      topicVersionId: "v1", action: "introduced", provenance: { delivery: { coverage: "not_covered" } },
    })],
  });
  const revisions = { meeting: { planned, delivered } };
  const model = buildTermWorkspaceModel({
    term: { startDate: "2027-01-01", endDate: "2027-05-01" }, today: "2027-01-19",
    timeZone: "America/New_York", calendarSlots: [], exceptions: [], termActivities: [meeting],
    revisionsByTermActivityId: revisions,
  });
  const coverage = buildTermCoverage(model, [meeting], revisions, [{ topicId: "topic", title: "Sampling" }], new Map([["v1", "topic"]]));
  expect(coverage.topics[0]).toMatchObject({ events: [], gaps: ["No coverage"] });
});
