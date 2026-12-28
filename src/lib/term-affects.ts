import type {
  CalendarSlotDto, CoverageLevel, Id, TermActivityDto, TermActivityRevisionDto, TermAffectsDto, TermAffectsOrderFindingDto, TopicPrerequisiteDto,
  TopicVersionDto,
} from "./redesign-contract";
import type { TermCalendarModel } from "./term-calendar";
import { buildTermCoverage, contributesTermCoverage, calendarActivityDates, moduleActivityDate } from "./term-coverage";
import { buildTermModuleDates, type ModuleDates } from "./term-module-dates";
import { checkTermOrder, type TermOrderFinding } from "./term-order-checks";
import { effectiveRevision } from "./term-revision-rules";

type RevisionPair = { planned: TermActivityRevisionDto | null; delivered: TermActivityRevisionDto | null };

/** One state of a Term: the current plan, or the plan with a proposed change applied. */
export type TermAffectsState = {
  calendar: TermCalendarModel;
  revisionsByTermActivityId: Record<Id, RevisionPair>;
  calendarSlots: Pick<CalendarSlotDto, "id" | "date">[];
  /** The Term Activities as this state has them (lifecycle included). Defaults to the context's. */
  termActivities?: readonly TermActivityDto[];
};
export type TermAffectsContext = {
  termActivities: readonly TermActivityDto[];
  topicVersions: readonly TopicVersionDto[];
  prerequisites: readonly TopicPrerequisiteDto[];
  /** Learning Module title for each Term Learning Module id. */
  moduleTitles: Readonly<Record<Id, string>>;
  timeZone: string;
};

const LEVELS: CoverageLevel[] = ["introduced", "practiced", "assessed"];

export function noTermAffects(): TermAffectsDto {
  return { lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] };
}

export function hasTermAffects(affects: TermAffectsDto) {
  return affects.lostTopicActions.length + affects.orderFindings.length + affects.resolvedOrderFindings.length + affects.modules.length > 0;
}

function analyze(context: TermAffectsContext, state: TermAffectsState) {
  const { calendar, revisionsByTermActivityId: revisions } = state;
  const { topicVersions } = context;
  const termActivities = state.termActivities ?? context.termActivities;
  const topicIdByVersion = new Map(topicVersions.map(({ id, topicId }) => [id, topicId]));
  const coverage = buildTermCoverage(calendar, termActivities, revisions, topicVersions, topicIdByVersion);
  const modules = buildTermModuleDates(
    calendar, termActivities, revisions, topicVersions, new Map(topicVersions.map((version) => [version.id, version])),
  );
  const order = checkTermOrder({
    termActivities: [...termActivities], revisionsByTermActivityId: revisions, calendarSlots: state.calendarSlots,
    calendar, topicVersions: [...topicVersions], prerequisites: [...context.prerequisites], timeZone: context.timeZone,
    topicLabels: Object.fromEntries(topicVersions.map(({ topicId, title }) => [topicId, title])),
  });
  const dates = calendarActivityDates(calendar, revisions);
  // One entry per Activity: whether it counts, and where it sits. A change to either moves its module.
  const placement = new Map(termActivities.map((activity) => {
    const revision = effectiveRevision(revisions[activity.id]);
    const live = Boolean(revision && contributesTermCoverage(activity, revision, calendar.meetingsByActivityId.get(activity.id)?.state));
    return [activity.id, `${live}|${moduleActivityDate(dates.get(activity.id), revision) ?? ""}|${revision?.id ?? ""}`] as const;
  }));
  // Names for the findings: an Activity by its effective revision title, else its adopted label.
  const activityTitles = new Map(termActivities.map((activity) => [
    activity.id, effectiveRevision(revisions[activity.id])?.title.trim() || activity.adoptedLabel,
  ]));
  return { coverage, modules, order, placement, activityTitles };
}

/** A finding with the Topic's title and each Activity's name, for a preview to show. */
export function describeOrderFinding(
  { kind, topicId, termActivityIds, milestoneId, dates, sentence }: TermOrderFinding,
  topicTitles: ReadonlyMap<Id, string>, activityTitles: ReadonlyMap<Id, string>,
): TermAffectsOrderFindingDto {
  return {
    kind, topicId, topicTitle: topicId ? topicTitles.get(topicId) ?? null : null, termActivityIds,
    activityTitles: [activityTitles.get(termActivityIds[0]) ?? termActivityIds[0],
      termActivityIds[1] ? activityTitles.get(termActivityIds[1]) ?? termActivityIds[1] : null],
    ...(milestoneId ? { milestoneId } : {}), dates, sentence,
  };
}

const findingKey = (finding: { kind: string; topicId: Id | null; termActivityIds: [Id, Id | null]; milestoneId?: Id }) =>
  [finding.kind, finding.topicId, ...finding.termActivityIds, finding.milestoneId ?? ""].join("|");

/**
 * What a proposed change breaks for teaching. Both states go through the functions
 * the Term views use (coverage, module dates, order checks), so a preview agrees with
 * the Term once the change is applied. Findings that already exist are not repeated.
 */
export function computeTermAffects(args: {
  context: TermAffectsContext;
  before: TermAffectsState;
  after: TermAffectsState;
}): TermAffectsDto {
  const { context } = args;
  const before = analyze(context, args.before);
  const after = analyze(context, args.after);

  const lostTopicActions = after.coverage.topics.flatMap((topic) => {
    const prior = before.coverage.topics.find(({ id }) => id === topic.id);
    const kept = new Set(topic.events.map(({ action }) => action));
    const lost = LEVELS.filter((level) => !kept.has(level) && prior?.events.some(({ action }) => action === level));
    return lost.length ? [{ topicId: topic.id, title: topic.title, actions: lost }] : [];
  }).sort((a, b) => a.title.localeCompare(b.title) || a.topicId.localeCompare(b.topicId));

  const topicTitles = new Map(context.topicVersions.map(({ topicId, title }) => [topicId, title]));
  const describe = (titles: ReadonlyMap<Id, string>) => (finding: TermOrderFinding) =>
    describeOrderFinding(finding, topicTitles, titles);
  const known = new Set(before.order.findings.map(findingKey));
  const orderFindings = after.order.findings.filter((finding) => !known.has(findingKey(finding)))
    .map(describe(after.activityTitles));
  // A finding the change removes is present now and absent after it, matched the same way.
  const remaining = new Set(after.order.findings.map(findingKey));
  const resolvedOrderFindings = before.order.findings.filter((finding) => !remaining.has(findingKey(finding)))
    .map(describe(before.activityTitles));

  const changedModules = new Set<Id>();
  for (const activity of context.termActivities) {
    if (activity.termLearningModuleId && before.placement.get(activity.id) !== after.placement.get(activity.id)) {
      changedModules.add(activity.termLearningModuleId);
    }
  }
  const liveMeetings = (group: ModuleDates | undefined) => group?.dated.filter((row) => row.meeting && !row.cancelled).length ?? 0;
  const modules = [...changedModules].map((id) => ({
    termLearningModuleId: id,
    title: context.moduleTitles[id] ?? "Learning Module",
    meetingsBefore: liveMeetings(before.modules.get(id)),
    meetingsAfter: liveMeetings(after.modules.get(id)),
  })).sort((a, b) => a.title.localeCompare(b.title) || a.termLearningModuleId.localeCompare(b.termLearningModuleId));

  return { lostTopicActions, orderFindings, resolvedOrderFindings, modules };
}
