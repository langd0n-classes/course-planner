import { expect, it } from "vitest";
import {
  createMeetingRevisionDetail, createTermActivity, createTermActivityRevision,
  createTermActivityRevisionTopicAction, createTermCalendarException, createTermActivityMilestone,
} from "./redesign-fixtures";
import { buildTermWorkspaceModel } from "./term-calendar";
import type { TermActivityDto } from "./redesign-contract";
import { computeTermAffects, describeOrderFinding, hasTermAffects, noTermAffects } from "./term-affects";

const topic = (id: string, topicId: string, title: string) => ({
  id, topicId, title, revision: 1, description: null, category: null, changeSummary: null, publishedAt: null,
});
const topicVersions = [topic("v", "sampling", "Sampling"), topic("w", "bias", "Bias")];

const meeting = (id: string, day: string, actions: Array<[string, "introduced" | "practiced" | "assessed"]>, moduleId = "module") => ({
  activity: createTermActivity({ id, termLearningModuleId: moduleId, activityTypeId: "lecture", activityTypeVersionId: "current" }),
  revision: createTermActivityRevision({
    termActivityId: id, title: id,
    detail: createMeetingRevisionDetail({ startsAt: `${day}T15:00:00Z`, endsAt: `${day}T16:00:00Z` }),
    topicActions: actions.map(([topicVersionId, action]) => createTermActivityRevisionTopicAction({ topicVersionId, action })),
  }),
});

const meetings = [
  meeting("intro", "2026-02-03", [["v", "introduced"]]),
  meeting("practice", "2026-02-04", [["v", "practiced"], ["w", "introduced"]]),
  meeting("review", "2026-02-05", [["w", "practiced"]]),
  meeting("other", "2026-02-05", [], "elsewhere"),
];
const termActivities = meetings.map(({ activity }) => activity);
const revisionsByTermActivityId = Object.fromEntries(meetings.map(({ activity, revision }) => [activity.id, { planned: revision, delivered: null }]));

function state(exceptions: ReturnType<typeof createTermCalendarException>[] = []) {
  const calendar = buildTermWorkspaceModel({
    term: { startDate: "2026-02-02", endDate: "2026-02-06" }, today: "2026-02-01", timeZone: "America/New_York",
    calendarSlots: [], exceptions, termActivities, revisionsByTermActivityId,
  });
  return { calendar, revisionsByTermActivityId, calendarSlots: [] };
}
const context = {
  termActivities, topicVersions, prerequisites: [], timeZone: "America/New_York",
  moduleTitles: { module: "Foundations", elsewhere: "Elsewhere" },
};
const cancelIntro = createTermCalendarException({
  targetDate: "2026-02-03", activityTypeId: "lecture", activityTypeVersionId: "current",
  provenance: { termCalendarExceptionPreview: { version: 1, baseSlots: {}, timeZone: "America/New_York" } },
});

it("names a Topic that loses its only Introduced action", () => {
  const { lostTopicActions } = computeTermAffects({ context, before: state(), after: state([cancelIntro]) });
  expect(lostTopicActions).toEqual([{ topicId: "sampling", title: "Sampling", actions: ["introduced"] }]);
});

it("reports a later action that now comes before or without its introduction", () => {
  const { orderFindings } = computeTermAffects({ context, before: state(), after: state([cancelIntro]) });
  expect(orderFindings).toMatchObject([{ kind: "never_introduced", topicId: "sampling", termActivityIds: ["practice", null] }]);
});

it("counts the meetings left in the affected Learning Module only", () => {
  const { modules } = computeTermAffects({ context, before: state(), after: state([cancelIntro]) });
  expect(modules).toEqual([{ termLearningModuleId: "module", title: "Foundations", meetingsBefore: 3, meetingsAfter: 2 }]);
});

it("does not report a Topic action that another meeting still carries", () => {
  const twice = [...meetings, meeting("again", "2026-02-06", [["v", "introduced"]])];
  const revisions = { ...revisionsByTermActivityId, again: { planned: twice[4].revision, delivered: null } };
  const withAgain = (exceptions: ReturnType<typeof createTermCalendarException>[]) => ({
    calendar: buildTermWorkspaceModel({
      term: { startDate: "2026-02-02", endDate: "2026-02-06" }, today: "2026-02-01", timeZone: "America/New_York",
      calendarSlots: [], exceptions, termActivities: twice.map(({ activity }) => activity), revisionsByTermActivityId: revisions,
    }),
    revisionsByTermActivityId: revisions, calendarSlots: [],
  });
  const result = computeTermAffects({
    context: { ...context, termActivities: twice.map(({ activity }) => activity) },
    before: withAgain([]), after: withAgain([cancelIntro]),
  });
  expect(result.lostTopicActions).toEqual([]);
});

it("returns nothing when the proposed state matches the current one", () => {
  const result = computeTermAffects({ context, before: state(), after: state() });
  expect(result).toEqual(noTermAffects());
});

it("does not repeat an order finding that already exists", () => {
  const broken = [meeting("early", "2026-02-02", [["w", "practiced"]]), ...meetings];
  const revisions = Object.fromEntries(broken.map(({ activity, revision }) => [activity.id, { planned: revision, delivered: null }]));
  const withBroken = (exceptions: ReturnType<typeof createTermCalendarException>[]) => ({
    calendar: buildTermWorkspaceModel({
      term: { startDate: "2026-02-02", endDate: "2026-02-06" }, today: "2026-02-01", timeZone: "America/New_York",
      calendarSlots: [], exceptions, termActivities: broken.map(({ activity }) => activity), revisionsByTermActivityId: revisions,
    }),
    revisionsByTermActivityId: revisions, calendarSlots: [],
  });
  const result = computeTermAffects({
    context: { ...context, termActivities: broken.map(({ activity }) => activity) },
    before: withBroken([]), after: withBroken([cancelIntro]),
  });
  expect(result.orderFindings.map(({ topicId }) => topicId)).toEqual(["sampling"]);
});

it("counts a meeting again when the proposed state clears its cancelled lifecycle", () => {
  const cancelledIntro = meetings.map(({ activity }) => activity.id === "intro" ? { ...activity, lifecycleState: "cancelled" } : activity) as TermActivityDto[];
  const stateWith = (activities: TermActivityDto[]) => ({
    calendar: buildTermWorkspaceModel({
      term: { startDate: "2026-02-02", endDate: "2026-02-06" }, today: "2026-02-01", timeZone: "America/New_York",
      calendarSlots: [], exceptions: [], termActivities: activities, revisionsByTermActivityId,
    }),
    revisionsByTermActivityId, calendarSlots: [], termActivities: activities,
  });
  const result = computeTermAffects({ context: { ...context, termActivities: cancelledIntro }, before: stateWith(cancelledIntro), after: stateWith(termActivities) });
  expect(result.modules).toEqual([{ termLearningModuleId: "module", title: "Foundations", meetingsBefore: 2, meetingsAfter: 3 }]);
  expect(result.lostTopicActions).toEqual([]);
});

it("lists a new deadline warning even when another deadline on the same coursework and meeting already warns", () => {
  const talk = meeting("talk", "2026-02-05", []);
  const deadlines = (second: string) => {
    const work = {
      activity: createTermActivity({ id: "work", termLearningModuleId: "module", activityTypeId: "hw", activityTypeVersionId: "hw-v" }),
      revision: createTermActivityRevision({
        termActivityId: "work", title: "Work",
        detail: { behaviorFamily: "coursework", lifecycleState: null, deliveryNotes: null, effortMinMinutes: null, effortMaxMinutes: null } as never,
        topicActions: [],
        milestones: [
          createTermActivityMilestone({ id: "d1", role: "due", label: "First", occursAt: "2026-02-03T15:00:00Z", linkedTermActivityId: "talk" }),
          createTermActivityMilestone({ id: "d2", role: "due", label: "Second", occursAt: second, linkedTermActivityId: "talk" }),
        ],
      }),
    };
    const revisions = {
      talk: { planned: talk.revision, delivered: null }, work: { planned: work.revision, delivered: null },
    };
    const activities = [talk.activity, work.activity];
    return {
      activities, calendar: buildTermWorkspaceModel({
        term: { startDate: "2026-02-02", endDate: "2026-02-10" }, today: "2026-02-01", timeZone: "America/New_York",
        calendarSlots: [], exceptions: [], termActivities: activities, revisionsByTermActivityId: revisions,
      }),
      revisionsByTermActivityId: revisions, calendarSlots: [],
    };
  };
  const before = deadlines("2026-02-08T15:00:00Z");
  const after = deadlines("2026-02-04T15:00:00Z");
  const result = computeTermAffects({
    context: { ...context, termActivities: before.activities, topicVersions: [] }, before, after,
  });
  expect(result.orderFindings).toMatchObject([{ kind: "due_before_linked_meeting", milestoneId: "d2" }]);
});

it("lists the order findings the change removes, with the Topic and Activity names", () => {
  const result = computeTermAffects({ context, before: state([cancelIntro]), after: state() });
  expect(result.orderFindings).toEqual([]);
  expect(result.resolvedOrderFindings).toMatchObject([{
    kind: "never_introduced", topicId: "sampling", topicTitle: "Sampling",
    termActivityIds: ["practice", null], activityTitles: ["practice", null],
  }]);
});

it("names the Topic and both Activities of an added finding", () => {
  const { orderFindings, resolvedOrderFindings } = computeTermAffects({ context, before: state(), after: state([cancelIntro]) });
  expect(resolvedOrderFindings).toEqual([]);
  expect(orderFindings[0]).toMatchObject({ topicTitle: "Sampling", activityTitles: ["practice", null] });
});

it("counts removed findings as an effect, so the section is not empty", () => {
  expect(hasTermAffects({ ...noTermAffects(), resolvedOrderFindings: [{
    kind: "never_introduced", topicId: "t", topicTitle: "T", termActivityIds: ["a", null], activityTitles: ["A", null],
    dates: ["2026-02-01", null], sentence: "x",
  }] })).toBe(true);
});

it("names an Activity without a title as 'an Activity', never by its ID", () => {
  const finding = describeOrderFinding({
    kind: "assessed_before_introduced", topicId: "sampling", termActivityIds: ["row-1", "row-2"], dates: ["2026-02-01", "2026-02-02"], sentence: "x",
  } as never, new Map(), new Map());
  expect(finding.activityTitles).toEqual(["an Activity", "an Activity"]);
});
