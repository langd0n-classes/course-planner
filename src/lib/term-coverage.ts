import type { CoverageLevel, Id, MilestoneRole, TermActivityDto, TermActivityRevisionDto, TopicVersionDto } from "./redesign-contract";
import type { MeetingState, TermCalendarInput, TermCalendarModel } from "./term-calendar";
import { isTermMeetingCancelled } from "./term-calendar-exceptions";
import { coveredActions } from "./topic-action-delivery";
import { effectiveRevision } from "./term-revision-rules";

export const COVERAGE_LABELS: Record<CoverageLevel, string> = {
  introduced: "I", practiced: "P", assessed: "A",
};

export type CoverageEvent = { date: string; activityId: Id; title: string; action: CoverageLevel };
type CoverageTopic = { id: Id; title: string; events: CoverageEvent[]; gaps: string[] };

export function termActivityDates(
  meetingDate: string | null,
  milestones: readonly { role: MilestoneRole; date: string | null }[],
): Record<CoverageLevel | "scheduled", string | null> {
  if (meetingDate) return { introduced: meetingDate, practiced: meetingDate, assessed: meetingDate, scheduled: meetingDate };
  let firstDue: string | null = null;
  let earliest: string | null = null;
  let start: string | null = null;
  let deadline: string | null = null;
  let latest: string | null = null;
  for (const { role, date } of milestones) {
    if (!date) continue;
    if (!earliest || date < earliest) earliest = date;
    if (!latest || date > latest) latest = date;
    if (role === "due") {
      if (!firstDue || date < firstDue) firstDue = date;
      if (!deadline || date > deadline) deadline = date;
    }
    if (role === "release" || role === "work" || role === "phase_release") {
      if (!start || date < start) start = date;
    }
  }
  const assessed = deadline ?? latest;
  return { introduced: start ?? assessed, practiced: start ?? assessed, assessed, scheduled: firstDue ?? earliest };
}

export function calendarActivityDates(
  calendar: TermCalendarModel,
  revisions: TermCalendarInput["revisionsByTermActivityId"],
) {
  const milestones = new Map<string, string>();
  for (const entries of calendar.entriesByDate.values()) {
    for (const entry of entries) {
      if (entry.kind === "milestone") milestones.set(entry.key, entry.date);
    }
  }
  const dates = new Map<Id, ReturnType<typeof termActivityDates>>();
  for (const [id, pair] of Object.entries(revisions)) {
    const revision = effectiveRevision(pair);
    if (!revision) continue;
    if (revision.detail.behaviorFamily === "meeting") {
      dates.set(id, termActivityDates(calendar.meetingsByActivityId.get(id)?.date ?? null, []));
    } else {
      dates.set(id, termActivityDates(null, revision.milestones.map(({ role }, index) => ({
        role, date: milestones.get(`milestone:${id}:${index}`) ?? null,
      }))));
    }
  }
  return dates;
}

// A module lists each Activity once. Without Topic actions, keep the first scheduled due date.
export function moduleActivityDate(
  dates: ReturnType<typeof termActivityDates> | undefined,
  revision: TermActivityRevisionDto | null,
) {
  if (!dates) return null;
  if (!revision?.topicActions.length) return dates.scheduled;
  return revision.topicActions.some(({ action }) => action !== "assessed") ? dates.introduced : dates.assessed;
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
  const datesByActivity = calendarActivityDates(calendar, revisions);

  const assessments = [];
  for (const activity of activities) {
    const revision = effectiveRevision(revisions[activity.id]);
    if (!revision || !contributesTermCoverage(activity, revision, calendar.meetingsByActivityId.get(activity.id)?.state)) continue;
    if (revision.detail.behaviorFamily === "assessment") assessments.push(activity);
    const dates = datesByActivity.get(activity.id);
    const seen = new Set<string>();
    for (const { topicVersionId, action } of coveredActions(revision.topicActions)) {
      const date = dates?.[action];
      if (!date) continue;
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
