import { coveredActions } from "./topic-action-delivery";
import type { CoverageLevel, Id, TermActivityDto, TopicVersionDto } from "./redesign-contract";
import type { TermCalendarInput, TermCalendarModel } from "./term-calendar";
import { contributesTermCoverage, calendarActivityDates, moduleActivityDate } from "./term-coverage";
import { effectiveRevision } from "./term-revision-rules";

type ModuleActivity = { id: Id; title: string; ordinal: number | null; cancelled: boolean; hasRevision: boolean; meeting: boolean };
export type ModuleDates = {
  dated: (ModuleActivity & { date: string })[];
  undated: ModuleActivity[];
  topics: Map<Id | null, { title: string; actions: Set<CoverageLevel> }>;
};

export function buildTermModuleDates(
  calendar: TermCalendarModel,
  activities: readonly TermActivityDto[],
  revisions: TermCalendarInput["revisionsByTermActivityId"],
  courseTopics: readonly TopicVersionDto[],
  topicsByVersion: ReadonlyMap<Id, TopicVersionDto>,
) {
  const dates = calendarActivityDates(calendar, revisions);
  const courseTopicTitles = new Map(courseTopics.map(({ topicId, title }) => [topicId, title]));
  const byModule = new Map<Id, ModuleDates>();

  for (const activity of activities) {
    const moduleId = activity.termLearningModuleId;
    if (!moduleId || activity.archivedAt) continue;
    const group: ModuleDates = byModule.get(moduleId) ?? { dated: [], undated: [], topics: new Map() };
    byModule.set(moduleId, group);
    const revision = effectiveRevision(revisions[activity.id]);
    const row = {
      id: activity.id,
      title: revision?.title || activity.adoptedLabel,
      ordinal: activity.ordinal,
      cancelled: Boolean(revision && !contributesTermCoverage(activity, revision, calendar.meetingsByActivityId.get(activity.id)?.state)),
      hasRevision: Boolean(revision),
      meeting: revision?.detail.behaviorFamily === "meeting",
    };
    const date = moduleActivityDate(dates.get(activity.id), revision);
    if (date) group.dated.push({ ...row, date });
    else group.undated.push(row);

    if (row.cancelled) continue;
    for (const { topicVersionId, action } of coveredActions(revision?.topicActions ?? [])) {
      const topic = topicsByVersion.get(topicVersionId);
      const topicId = topic?.topicId ?? null;
      const coverage = group.topics.get(topicId) ?? {
        title: topic ? (courseTopicTitles.get(topic.topicId) ?? topic.title) : "Topic unavailable",
        actions: new Set<CoverageLevel>(),
      };
      coverage.actions.add(action);
      group.topics.set(topicId, coverage);
    }
  }

  for (const group of byModule.values()) {
    const byOrdinal = (a: ModuleActivity, b: ModuleActivity) => (a.ordinal ?? Infinity) - (b.ordinal ?? Infinity) || a.id.localeCompare(b.id);
    group.dated.sort((a, b) => a.date.localeCompare(b.date) || byOrdinal(a, b));
    group.undated.sort(byOrdinal);
  }
  return byModule;
}
