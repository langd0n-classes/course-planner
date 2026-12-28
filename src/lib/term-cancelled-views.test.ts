import { expect, it } from "vitest";
import { createMeetingRevisionDetail, createTermActivity, createTermActivityRevision, createTermActivityRevisionTopicAction, createTermCalendarException } from "./redesign-fixtures";
import { buildTermDailyDriver } from "./redesign-workspace";
import { buildTermWorkspaceModel } from "./term-calendar";
import { buildTermCoverage } from "./term-coverage";
import { buildTermModuleDates } from "./term-module-dates";
import { checkTermOrder } from "./term-order-checks";
import { buildTermWorkload } from "./term-workload";

const date = "2026-02-03";
const topic = { id: "v", topicId: "topic", title: "Sampling", revision: 1, description: null,
  category: null, changeSummary: null, publishedAt: null };

function schedule(delivered = false) {
  const termActivities = ["intro", "practice"].map((id) => createTermActivity({
    id, termLearningModuleId: "module", activityTypeId: "lecture", activityTypeVersionId: "current",
  }));
  const intro = createTermActivityRevision({
    termActivityId: "intro", title: "Introduction",
    detail: createMeetingRevisionDetail({ startsAt: "2026-02-04T01:00:00Z", endsAt: "2026-02-04T02:00:00Z" }),
    topicActions: [createTermActivityRevisionTopicAction({ topicVersionId: "v", action: "introduced" })],
  });
  const practice = createTermActivityRevision({
    termActivityId: "practice", title: "Practice",
    detail: createMeetingRevisionDetail({ startsAt: "2026-02-05T15:00:00Z", endsAt: "2026-02-05T16:00:00Z" }),
    topicActions: [createTermActivityRevisionTopicAction({ topicVersionId: "v", action: "practiced" }),
      createTermActivityRevisionTopicAction({ topicVersionId: "other", action: "introduced" })],
  });
  const revisionsByTermActivityId = {
    intro: { planned: intro, delivered: delivered ? { ...intro, id: "recorded" } : null },
    practice: { planned: practice, delivered: null },
  };
  const input = {
    termActivities, revisionsByTermActivityId, today: date, timeZone: "America/New_York", calendarSlots: [],
    term: { startDate: "2026-02-02", endDate: "2026-02-06" },
    exceptions: [createTermCalendarException({
      targetDate: date, activityTypeId: "lecture", activityTypeVersionId: "old",
      provenance: { termCalendarExceptionPreview: { version: 1, baseSlots: {}, timeZone: "America/New_York" } },
    })],
  };
  const calendar = buildTermWorkspaceModel(input);
  return { ...input, calendar };
}

it("skips the cancelled meeting, its Topics and its ordinal in Today", () => {
  const driver = buildTermDailyDriver(schedule());
  expect(driver.nextMeeting?.activity.id).toBe("practice");
  expect(driver.activeTopicVersionIds).toEqual(["v", "other"]);
  expect(driver.totalMeetings).toBe(1);
  expect(driver.changedActivityIds).toEqual([]);
});

it("keeps a cancelled date on the module while removing the introduction from coverage", () => {
  const { calendar, termActivities, revisionsByTermActivityId } = schedule();
  const coverage = buildTermCoverage(calendar, termActivities, revisionsByTermActivityId, [topic], new Map([["v", "topic"]]));
  expect(coverage.topics[0].events).toMatchObject([{ action: "practiced", date: "2026-02-05" }]);
  const modules = buildTermModuleDates(calendar, termActivities, revisionsByTermActivityId, [topic], new Map([["v", topic]]));
  expect(modules.get("module")?.dated[0]).toMatchObject({ id: "intro", date, cancelled: true });
  expect(modules.get("module")?.topics.get("topic")?.actions).toEqual(new Set(["practiced"]));
});

it("reports practice without an introduction and no undated item", () => {
  const result = checkTermOrder({ ...schedule(), topicVersions: [topic], prerequisites: [] });
  expect(result.findings).toMatchObject([{ kind: "never_introduced", termActivityIds: ["practice", null] }]);
  expect(result.undated.count).toBe(0);
});

it("lists the cancelled meeting separately in Workload and omits it from confirmation", () => {
  const { calendar, term } = schedule();
  const week = buildTermWorkload(calendar, { start: term.startDate, end: term.endDate }).weeks[0];
  expect(week.inClassMinutes).toBe(60);
  expect(week.cancelledDays).toMatchObject([{ title: "Introduction", date }]);
  expect(calendar.awaitingConfirmation).toEqual([]);
});

it("preserves the recorded meeting, its actions and its duration under the same exception", () => {
  const input = schedule(true);
  const { calendar, termActivities, revisionsByTermActivityId, term } = input;
  expect(calendar.meetings[0]).toMatchObject({ state: "delivered", date, changedFromPlan: false });
  expect(buildTermDailyDriver(input).nextMeeting?.revision.id).toBe("recorded");
  expect(buildTermCoverage(calendar, termActivities, revisionsByTermActivityId, [topic], new Map([["v", "topic"]]))
    .topics[0].events.map(({ action }) => action)).toEqual(["introduced", "practiced"]);
  expect(checkTermOrder({ ...input, topicVersions: [topic], prerequisites: [] }).findings).toEqual([]);
  expect(buildTermWorkload(calendar, { start: term.startDate, end: term.endDate }).weeks[0].inClassMinutes).toBe(120);
});
