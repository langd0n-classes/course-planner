import type { TopicFlowOccurrence } from "./redesign-workspace";

/**
 * Advisory Course-level order findings for one Topic. Course design has no
 * dates, so order is the Learning Module sequence, then the Activity sequence
 * inside the Module. Activities outside a Module have no position: they are
 * never compared for order, but they do count as follow-up.
 */
export type TopicFlowFinding =
  | { kind: "assessed_before_introduced"; activity: TopicFlowOccurrence; introducedIn: TopicFlowOccurrence }
  | { kind: "introduced_not_followed_up"; activity: TopicFlowOccurrence };

const position = (item: TopicFlowOccurrence) => (item.moduleSequence ?? 0) * 1_000_000 + (item.activitySequence ?? 0);
const placed = (item: TopicFlowOccurrence) => item.moduleSequence !== null && item.activitySequence !== null;

export function checkTopicFlow(occurrences: TopicFlowOccurrence[]): TopicFlowFinding[] {
  const introductions = occurrences.filter((item) => item.action === "introduced");
  const findings: TopicFlowFinding[] = [];
  const firstIntroduction = introductions.filter(placed).sort((a, b) => position(a) - position(b))[0];
  if (firstIntroduction) {
    const earlyAssessment = occurrences
      .filter((item) => item.action === "assessed" && placed(item) && position(item) < position(firstIntroduction))
      .sort((a, b) => position(a) - position(b))[0];
    if (earlyAssessment) findings.push({ kind: "assessed_before_introduced", activity: earlyAssessment, introducedIn: firstIntroduction });
  }
  if (introductions.length && !occurrences.some((item) => item.action !== "introduced")) {
    findings.push({ kind: "introduced_not_followed_up", activity: introductions[0]! });
  }
  return findings;
}

const where = (item: TopicFlowOccurrence) => `${item.activityTitle} (${item.columnLabel})`;

export function describeTopicFlowFinding(finding: TopicFlowFinding, topicTitle: string): string {
  return finding.kind === "assessed_before_introduced"
    ? `${topicTitle} is assessed in ${where(finding.activity)} before it is introduced in ${where(finding.introducedIn)}.`
    : `${topicTitle} is introduced in ${where(finding.activity)} but never practiced or assessed.`;
}
