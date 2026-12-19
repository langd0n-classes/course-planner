import { expect, it } from "vitest";
import type { TopicVersionDto } from "./redesign-contract";
import { createMeetingRevisionDetail, createTermActivity, createTermActivityRevision, createTermActivityRevisionTopicAction } from "./redesign-fixtures";
import { buildTermWorkspaceModel, type TermCalendarInput } from "./term-calendar";
import { buildTermModuleDates } from "./term-module-dates";

const moduleId = "module";
const activity = createTermActivity({ id: "activity", termLearningModuleId: moduleId });
const current: TopicVersionDto = {
  id: "v2", topicId: "topic", revision: 2, title: "Current title", description: null,
  category: null, changeSummary: null, publishedAt: null,
};
const older = { ...current, id: "v1", revision: 1, title: "Older title" };

function schedule(activities = [activity], revisions: TermCalendarInput["revisionsByTermActivityId"] = {}) {
  const calendar = buildTermWorkspaceModel({
    term: { startDate: "2027-01-01", endDate: "2027-05-01" }, today: "2027-01-19",
    timeZone: "UTC", calendarSlots: [], exceptions: [], termActivities: activities, revisionsByTermActivityId: revisions,
  });
  return buildTermModuleDates(calendar, activities, revisions, [current], new Map([[older.id, older], [current.id, current]]));
}

it("retains the date of a cancelled Activity and excludes its Topic actions", () => {
  const result = schedule([activity], { activity: { delivered: null, planned: createTermActivityRevision({
    detail: createMeetingRevisionDetail({ status: "canceled", startsAt: "2027-01-21T15:00:00Z" }),
    topicActions: [createTermActivityRevisionTopicAction({ topicVersionId: current.id })],
  }) } }).get(moduleId);
  expect(result?.dated).toMatchObject([{ id: activity.id, date: "2027-01-21", cancelled: true }]);
  expect(result?.topics.size).toBe(0);
});

it("excludes an archived Activity even when its module has active work", () => {
  const archived = { ...activity, id: "archived", archivedAt: "2027-01-20T00:00:00Z" };
  expect(schedule([activity, archived]).get(moduleId)?.undated.map(({ id }) => id)).toEqual([activity.id]);
});

it("omits an empty module from the Activity projection", () => {
  expect(schedule([]).has(moduleId)).toBe(false);
});

it("groups two versions of the same Topic and uses the current title", () => {
  const result = schedule([activity], { activity: { delivered: null, planned: createTermActivityRevision({
    topicActions: [
      createTermActivityRevisionTopicAction({ topicVersionId: older.id, action: "introduced" }),
      createTermActivityRevisionTopicAction({ topicVersionId: current.id, action: "practiced" }),
      createTermActivityRevisionTopicAction({ topicVersionId: current.id, action: "introduced" }),
    ],
  }) } }).get(moduleId);
  expect(result?.topics).toEqual(new Map([[current.topicId, {
    title: current.title, actions: new Set(["introduced", "practiced"]),
  }]]));
});
