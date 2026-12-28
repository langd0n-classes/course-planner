import { expect, it } from "vitest";
import { checkStartingPlanOrder, type StartingPlanOrderActivity } from "./term-start-order";

const activity = (id: string, date: string | null, actions: [string, "introduced" | "practiced" | "assessed"][], rest: Partial<StartingPlanOrderActivity> = {}): StartingPlanOrderActivity => ({
  id, label: `Meeting ${id}`, meeting: true, date, startsAt: null,
  topicActions: actions.map(([topicId, action]) => ({ topicVersionId: `${topicId}-v2`, topicId, title: topicId.toUpperCase(), action })),
  milestones: [], ...rest,
});

it("finds a Topic practiced before the plan introduces it, naming the Topic and both Activities", () => {
  const findings = checkStartingPlanOrder({
    activities: [activity("a", "2026-02-02", [["s", "practiced"]]), activity("b", "2026-02-09", [["s", "introduced"]])],
    prerequisites: [], timeZone: "UTC",
  });
  expect(findings).toMatchObject([{
    kind: "practiced_before_introduced", topicId: "s", topicTitle: "S",
    termActivityIds: ["a", "b"], activityTitles: ["Meeting a", "Meeting b"], dates: ["2026-02-02", "2026-02-09"],
  }]);
});

it("finds nothing in an ordered plan and ignores undated meetings", () => {
  expect(checkStartingPlanOrder({
    activities: [activity("a", "2026-02-02", [["s", "introduced"]]), activity("b", "2026-02-09", [["s", "assessed"]]), activity("c", null, [["s", "practiced"]])],
    prerequisites: [], timeZone: "UTC",
  })).toEqual([]);
});

it("checks a linked deadline and a prerequisite pair", () => {
  const findings = checkStartingPlanOrder({
    activities: [
      activity("a", "2026-02-02", [["dep", "introduced"]]),
      activity("b", "2026-02-09", [["pre", "introduced"]]),
      activity("w", null, [], { meeting: false, label: "Project", milestones: [
        { id: "m", label: "Project due", role: "due", occursAt: "2026-02-05T17:00:00.000Z", timeZone: "UTC", linkedTermActivityId: "b" },
      ] }),
    ],
    prerequisites: [{ topicId: "dep", prerequisiteTopicId: "pre" }],
    timeZone: "UTC",
  });
  expect(findings.map(({ kind }) => kind).sort()).toEqual(["due_before_linked_meeting", "prerequisite_after_dependent"]);
});
