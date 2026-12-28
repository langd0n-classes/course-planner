import { describe, expect, it } from "vitest";
import { checkTopicFlow, describeTopicFlowFinding } from "./topic-flow-checks";
import type { TopicFlowOccurrence } from "./redesign-workspace";

function at(action: TopicFlowOccurrence["action"], title: string, moduleSequence: number | null, activitySequence: number | null = 1, columnKey: TopicFlowOccurrence["columnKey"] = moduleSequence ? `lm-${moduleSequence}` : "unassigned"): TopicFlowOccurrence {
  return { activityVersionId: `${title}-v`, activityId: title, activityTitle: title, activityStableCode: title, columnKey, columnLabel: columnKey, moduleSequence, activitySequence, action };
}

describe("checkTopicFlow", () => {
  it("flags an assessment in an earlier Module than the introduction", () => {
    const findings = checkTopicFlow([at("assessed", "Quiz", 1), at("introduced", "Lecture", 2)]);
    expect(findings).toEqual([expect.objectContaining({ kind: "assessed_before_introduced", activity: expect.objectContaining({ activityTitle: "Quiz" }), introducedIn: expect.objectContaining({ activityTitle: "Lecture" }) })]);
    expect(describeTopicFlowFinding(findings[0]!, "Joins")).toBe("Joins is assessed in Quiz (lm-1) before it is introduced in Lecture (lm-2).");
  });

  it("flags an inversion inside one Module by Activity sequence", () => {
    expect(checkTopicFlow([at("assessed", "Quiz", 2, 1), at("introduced", "Lecture", 2, 3)]).map((f) => f.kind)).toEqual(["assessed_before_introduced"]);
  });

  it("does not flag the same Activity, a later assessment, or an unordered placement", () => {
    expect(checkTopicFlow([at("introduced", "Lecture", 1), at("assessed", "Lecture", 1)])).toEqual([]);
    expect(checkTopicFlow([at("introduced", "Lecture", 1), at("assessed", "Exam", 3)])).toEqual([]);
    expect(checkTopicFlow([at("assessed", "Project", null, null, "cross-cutting"), at("introduced", "Lecture", 2)])).toEqual([]);
    expect(checkTopicFlow([at("assessed", "Quiz", 1), at("introduced", "Lecture", null)])).toEqual([]);
  });

  it("uses the earliest introduction and reports one inversion per Topic", () => {
    const findings = checkTopicFlow([at("assessed", "Quiz A", 1), at("assessed", "Quiz B", 2), at("introduced", "Lecture 1", 3), at("introduced", "Lecture 2", 4)]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ activity: { activityTitle: "Quiz A" }, introducedIn: { activityTitle: "Lecture 1" } });
    expect(checkTopicFlow([at("introduced", "Early", 1), at("assessed", "Quiz", 2), at("introduced", "Again", 3)])).toEqual([]);
  });

  it("flags an introduction with no practice or assessment anywhere", () => {
    const findings = checkTopicFlow([at("introduced", "Lecture", 1)]);
    expect(findings.map((f) => f.kind)).toEqual(["introduced_not_followed_up"]);
    expect(describeTopicFlowFinding(findings[0]!, "Joins")).toBe("Joins is introduced in Lecture (lm-1) but never practiced or assessed.");
    expect(checkTopicFlow([at("introduced", "Lecture", 1), at("practiced", "Lab", null, null, "cross-cutting")])).toEqual([]);
    expect(checkTopicFlow([at("introduced", "Lecture", 1), at("assessed", "Exam", null)])).toEqual([]);
  });

  it("reports nothing for a Topic with no placements", () => {
    expect(checkTopicFlow([])).toEqual([]);
  });
});
