import { termActivityDates } from "./term-coverage";
import { isNotCovered } from "./topic-action-delivery";
import { effectiveRevision, localDate } from "./term-revision-rules";
import { isTermMeetingCancelled } from "./term-calendar-exceptions";
import type {
  CalendarSlotDto,
  Id,
  TopicPrerequisiteDto,
  TopicVersionDto,
} from "./redesign-contract";
import type { buildTermDailyDriver } from "./redesign-workspace";
import type { TermCalendarModel } from "./term-calendar";

// Order checks are advisory: retain their explicit fallback for old milestone zones.
function day(value: Date | string | null | undefined, zone?: string | null, fallback?: string | null): string | null {
  try { return localDate(value, zone); }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return localDate(value, fallback);
  }
}

export type TermOrderFindingKind =
  | "assessed_before_introduced"
  | "practiced_before_introduced"
  | "never_introduced"
  | "prerequisite_after_dependent"
  | "due_before_linked_meeting"
  /** #98: an Assessed action whose introduction was recorded as not covered, or never delivered. */
  | "assessed_after_uncovered_introduction";
export type TermOrderFinding = {
  kind: TermOrderFindingKind;
  /** Null for a linked milestone check, which need not involve a Topic. */
  topicId: Id | null;
  termActivityIds: [Id, Id | null];
  /** Set for a finding about one milestone. */
  milestoneId?: Id;
  dates: [string, string | null];
  sentence: string;
};
export type UndatedTermOrderItem = {
  termActivityId: Id;
  milestoneId: Id | null;
};
export type TermOrderResult = {
  findings: TermOrderFinding[];
  unmappedActionCount: number;
  undated: { count: number; items: UndatedTermOrderItem[] };
};
export type CheckTermOrderArgs = Pick<
  Parameters<typeof buildTermDailyDriver>[0],
  "termActivities" | "revisionsByTermActivityId" | "calendar"
> & {
  /** The model also supplies the projected instant of each milestone, when it is given. */
  calendar?: Pick<TermCalendarModel, "undatedMilestones"> & { entriesByDate?: TermCalendarModel["entriesByDate"] };
  topicVersions: Pick<TopicVersionDto, "id" | "topicId">[];
  calendarSlots: Pick<CalendarSlotDto, "id" | "date">[];
  prerequisites: TopicPrerequisiteDto[];
  /** Topic names for the sentences. A Topic with no entry is named "A Topic". */
  topicLabels?: Readonly<Record<Id, string>>;
  /**
   * IANA time zone of the Term. An instant is compared by its local date in
   * this zone. A milestone's own time zone takes priority. With no zone, the
   * UTC date of the instant is used.
   */
  timeZone?: string | null;
};
type Occurrence = { id: Id; date: string | null; delivered?: boolean };

const compare = (a: string | null, b: string | null): number =>
  a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1;
const canceled = (value: string | null | undefined) =>
  /^(canceled|cancelled)$/i.test(value ?? "");
const byOccurrence = (a: Occurrence, b: Occurrence) =>
  compare(a.date, b.date) || compare(a.id, b.id);

/** Advisory checks over effective Term revisions; does not mutate input or block edits. */
export function checkTermOrder(args: CheckTermOrderArgs): TermOrderResult {
  const findings: TermOrderFinding[] = [];
  const items: UndatedTermOrderItem[] = [];
  let unmappedActionCount = 0;
  const topicIds = new Map(args.topicVersions.map((v) => [v.id, v.topicId]));
  const slots = new Map(args.calendarSlots.map((s) => [s.id, s.date]));
  const projected = args.calendar?.meetingsByActivityId;
  // A deadline that follows its meeting moves with it. The Term calendar holds the moved instant.
  const projectedMilestones = new Map<string, { date: string; occursAt: string }>();
  for (const entries of args.calendar?.entriesByDate?.values() ?? []) {
    for (const entry of entries) if (entry.kind === "milestone") projectedMilestones.set(entry.key, entry);
  }
  // A milestone the calendar left undated (for example after its meeting was cancelled) has no date here either.
  const undatedKeys = new Set<string>(
    (args.calendar?.undatedMilestones ?? []).map(({ key }) => key),
  );
  const milestoneDay = (activityId: Id, index: number, milestone: { occursAt: string | null; timeZone: string | null }) => {
    const key = `milestone:${activityId}:${index}`;
    if (undatedKeys.has(key)) return null;
    const entry = projectedMilestones.get(key);
    return entry?.date ?? day(entry?.occursAt ?? milestone.occursAt, milestone.timeZone ?? args.timeZone, args.timeZone);
  };
  const effective = args.termActivities.flatMap((activity) => {
    const revisions = args.revisionsByTermActivityId[activity.id];
    const revision = effectiveRevision(revisions);
    if (
      activity.archivedAt != null ||
      canceled(activity.lifecycleState) ||
      (revision?.detail.behaviorFamily === "meeting" &&
        (projected?.get(activity.id)?.state === "cancelled" || isTermMeetingCancelled(activity, revision))) ||
      (revision?.detail.behaviorFamily !== "meeting" &&
        canceled(revision?.detail.lifecycleState))
    )
      return [];
    return [{ activity, revision }];
  });
  const meetings = new Map<Id, Occurrence>();
  const topics = new Map<Id, Map<string, Occurrence[]>>();
  // Introduced actions that a delivered revision records as not taught (#164). They count for
  // nothing elsewhere; here they explain why a later assessment has no introduction.
  const uncoveredIntros = new Map<Id, Occurrence[]>();
  for (const { activity, revision } of effective) {
    const points = (revision?.milestones ?? []).map((milestone, index) => ({
      role: milestone.role,
      date: milestoneDay(activity.id, index, milestone),
    }));
    let meetingDate: string | null = null;
    if (revision?.detail.behaviorFamily === "meeting") {
      // Match the daily driver: a delivered revision may retain its old slot.
      meetingDate = projected?.get(activity.id)?.date ??
        (revision.detail.startsAt != null
          ? day(revision.detail.startsAt, args.timeZone)
          : day(slots.get(revision.detail.calendarSlotId ?? "")));
      meetings.set(activity.id, { id: activity.id, date: meetingDate });
    }
    const dates = termActivityDates(meetingDate, revision?.detail.behaviorFamily === "meeting" ? [] : points);
    if (!dates.assessed) items.push({ termActivityId: activity.id, milestoneId: null });
    for (const [index, milestone] of (revision?.milestones ?? []).entries()) {
      if (!points[index].date) items.push({ termActivityId: activity.id, milestoneId: milestone.id });
    }
    const delivered = Boolean(args.revisionsByTermActivityId[activity.id]?.delivered);
    for (const action of revision?.topicActions ?? []) {
      const topicId = topicIds.get(action.topicVersionId);
      if (isNotCovered(action)) {
        if (topicId && action.action === "introduced" && dates.introduced) {
          uncoveredIntros.set(topicId, [...(uncoveredIntros.get(topicId) ?? []), { id: activity.id, date: dates.introduced, delivered }]);
        }
        continue;
      }
      // A version without its identity mapping cannot safely be compared as a stable Topic.
      if (!topicId) {
        unmappedActionCount++;
        continue;
      }
      const actions = topics.get(topicId) ?? new Map<string, Occurrence[]>();
      actions.set(action.action, [
        ...(actions.get(action.action) ?? []),
        { id: activity.id, date: dates[action.action], delivered },
      ]);
      topics.set(topicId, actions);
    }
  }
  function add(
    kind: TermOrderFindingKind,
    topicId: Id | null,
    first: Occurrence,
    second: Occurrence | null,
    sentence: string,
    milestoneId?: Id,
  ) {
    findings.push({
      kind,
      topicId,
      termActivityIds: [first.id, second?.id ?? null],
      ...(milestoneId ? { milestoneId } : {}),
      dates: [first.date!, second?.date ?? null],
      sentence,
    });
  }
  const name = (topicId: Id) => args.topicLabels?.[topicId] ?? "A Topic";
  function earliest(topicId: Id, action: string) {
    return topics
      .get(topicId)
      ?.get(action)
      ?.filter((o) => o.date)
      .sort(byOccurrence)[0];
  }
  const hasUndatedIntro = (topicId: Id) =>
    topics
      .get(topicId)
      ?.get("introduced")
      ?.some((o) => !o.date) ?? false;
  for (const [topicId, actions] of topics) {
    const intro = earliest(topicId, "introduced");
    if (!actions.has("introduced")) {
      const first = [
        ...(actions.get("practiced") ?? []),
        ...(actions.get("assessed") ?? []),
      ]
        .filter((o) => o.date)
        .sort(byOccurrence)[0];
      if (first)
        add(
          "never_introduced",
          topicId,
          first,
          null,
          `${name(topicId)} is practiced or assessed but is never introduced in this Term.`,
        );
    }
    for (const action of ["assessed", "practiced"] as const) {
      const first = earliest(topicId, action);
      if (
        !hasUndatedIntro(topicId) &&
        first?.date &&
        intro?.date &&
        first.date < intro.date
      )
        add(
          `${action}_before_introduced`,
          topicId,
          first,
          intro,
          `${name(topicId)} is ${action} before it is introduced.`,
        );
    }
  }
  // #98: use delivered coverage to flag an assessment of a Topic that was recorded as uncovered.
  for (const [topicId, actions] of topics) {
    if (hasUndatedIntro(topicId)) continue;
    const introductions = (actions.get("introduced") ?? []).filter((o) => o.date);
    const uncovered = (uncoveredIntros.get(topicId) ?? []).sort(byOccurrence);
    for (const assessed of (actions.get("assessed") ?? []).filter((o) => o.date).sort(byOccurrence)) {
      // A delivered assessment needs a delivered meeting introduction. Coursework has no delivered
      // revision, so a covered coursework introduction counts as it stands.
      const introduced = introductions.some((o) =>
        o.date! <= assessed.date! && (!assessed.delivered || o.delivered || !meetings.has(o.id)));
      const lost = uncovered.find((o) => o.date! <= assessed.date!) ?? null;
      if (introduced || (!lost && !assessed.delivered)) continue;
      add(
        "assessed_after_uncovered_introduction", topicId, assessed, lost,
        lost
          ? `${name(topicId)} is assessed, but its introduction was recorded as not covered.`
          : `${name(topicId)} was assessed, but no delivered meeting introduced it first.`,
      );
      break;
    }
  }
  for (const pair of args.prerequisites) {
    if (
      hasUndatedIntro(pair.topicId) ||
      hasUndatedIntro(pair.prerequisiteTopicId)
    )
      continue;
    const dependent = earliest(pair.topicId, "introduced");
    const prerequisite = earliest(pair.prerequisiteTopicId, "introduced");
    if (
      dependent?.date &&
      prerequisite?.date &&
      dependent.date < prerequisite.date
    )
      add(
        "prerequisite_after_dependent",
        pair.topicId,
        dependent,
        prerequisite,
        `${name(pair.topicId)} is introduced before its prerequisite, ${name(pair.prerequisiteTopicId)}.`,
      );
  }
  for (const { activity, revision } of effective) {
    for (const [index, milestone] of (revision?.milestones ?? []).entries()) {
      const date = milestoneDay(activity.id, index, milestone);
      const linked = meetings.get(milestone.linkedTermActivityId ?? "");
      if (
        milestone.role === "due" &&
        date &&
        linked?.date &&
        date < linked.date
      )
        add(
          "due_before_linked_meeting",
          null,
          { id: activity.id, date },
          linked,
          `${milestone.label} is due before its linked meeting.`,
          milestone.id,
        );
    }
  }
  findings.sort(
    (a, b) =>
      compare(a.dates[1] ?? a.dates[0], b.dates[1] ?? b.dates[0]) ||
      compare(a.topicId, b.topicId) ||
      compare(a.kind, b.kind) ||
      compare(a.termActivityIds[0], b.termActivityIds[0]) ||
      compare(a.termActivityIds[1], b.termActivityIds[1]),
  );
  items.sort(
    (a, b) =>
      compare(a.termActivityId, b.termActivityId) ||
      compare(a.milestoneId, b.milestoneId),
  );
  return {
    findings,
    unmappedActionCount,
    undated: { count: items.length, items },
  };
}
