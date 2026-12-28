import type { CoverageLevel, Id, TermActivityDto, TermActivityRevisionDto, TopicVersionDto } from "./redesign-contract";
import type { MeetingState, TermCalendarInput, TermCalendarModel } from "./term-calendar";
import { isTermMeetingCancelled } from "./term-calendar-exceptions";
import { effectiveRevision } from "./term-revision-rules";

export const COVERAGE_LABELS: Record<CoverageLevel, string> = {
  introduced: "I", practiced: "P", assessed: "A",
};

export type CoverageEvent = { date: string; activityId: Id; title: string; action: CoverageLevel };
type CoverageTopic = { id: Id; title: string; events: CoverageEvent[]; gaps: string[] };

export function termActivityDates(calendar: TermCalendarModel, revisions: TermCalendarInput["revisionsByTermActivityId"]) {
  const datesByActivity = new Map<Id, { date: string; priority: number }>();
  for (const [date, entries] of calendar.entriesByDate) {
    for (const entry of entries) {
      if (entry.kind !== "milestone" && entry.kind !== "meeting") continue;
      if (entry.kind === "milestone" && effectiveRevision(revisions[entry.activity.id])?.detail.behaviorFamily === "meeting") continue;
      const priority = entry.kind === "meeting" ? 0 : entry.role === "due" ? 1 : 2;
      const current = datesByActivity.get(entry.activity.id);
      if (!current || priority < current.priority || (priority === current.priority && date < current.date)) {
        datesByActivity.set(entry.activity.id, { date, priority });
      }
    }
  }

  return new Map([...datesByActivity].map(([id, { date }]) => [id, date]));
}

export function contributesTermCoverage(activity: TermActivityDto, revision: TermActivityRevisionDto, state?: MeetingState) {
  if (activity.archivedAt) return false;
  if (revision.detail.behaviorFamily === "meeting") {
    return state !== "cancelled" && !isTermMeetingCancelled(activity, revision);
  }
  return ![activity.lifecycleState, revision.detail.lifecycleState].some((value) => /^(canceled|cancelled)$/i.test(value ?? ""));
}

export function buildTermCoverage(
  calendar: TermCalendarModel,
  activities: readonly TermActivityDto[],
  revisions: TermCalendarInput["revisionsByTermActivityId"],
  topics: readonly Pick<TopicVersionDto, "topicId" | "title">[],
  topicIdByVersion: ReadonlyMap<Id, Id>,
) {
  const byTopic = new Map<Id, CoverageTopic>(topics.map(({ topicId, title }) => [
    topicId, { id: topicId, title, events: [], gaps: [] },
  ]));
  const datesByActivity = termActivityDates(calendar, revisions);

  const assessments = [];
  for (const activity of activities) {
    const revision = effectiveRevision(revisions[activity.id]);
    if (!revision || !contributesTermCoverage(activity, revision, calendar.meetingsByActivityId.get(activity.id)?.state)) continue;
    if (revision.detail.behaviorFamily === "assessment") assessments.push(activity);
    const date = datesByActivity.get(activity.id);
    if (!date) continue;
    const seen = new Set<string>();
    for (const { topicVersionId, action } of revision.topicActions) {
      const id = topicIdByVersion.get(topicVersionId);
      const topic = id && byTopic.get(id);
      if (!topic || seen.has(`${id}:${action}`)) continue;
      seen.add(`${id}:${action}`);
      topic.events.push({ date, activityId: activity.id, title: revision.title || activity.adoptedLabel, action });
    }
  }

  let fullyCovered = 0;
  let uncovered = 0;
  for (const topic of byTopic.values()) {
    topic.events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
    const actions = new Set(topic.events.map(({ action }) => action));
    if (actions.size === 0) {
      uncovered++;
      topic.gaps.push("No coverage");
    } else if (actions.size === 3) {
      fullyCovered++;
    } else if (actions.has("introduced")) {
      if (!actions.has("practiced")) topic.gaps.push("Never practiced");
      if (!actions.has("assessed")) topic.gaps.push("Never assessed");
    }
  }
  return { topics: [...byTopic.values()], fullyCovered, uncovered, assessments };
}

export type TermCoverage = ReturnType<typeof buildTermCoverage>;
