import type {
  Id, TermActivityDto, TermActivityMilestoneDto, TermActivityRevisionDto, TermAffectsOrderFindingDto, TopicPrerequisiteDto,
} from "./redesign-contract";
import { describeOrderFinding } from "./term-affects";
import { checkTermOrder } from "./term-order-checks";

/** One Activity of a starting plan, as the plan places it. The Term does not exist yet. */
export type StartingPlanOrderActivity = {
  id: Id;
  label: string;
  meeting: boolean;
  /** The meeting's placed date, or null while it needs placement. */
  date: string | null;
  startsAt: Date | string | null;
  topicActions: { topicVersionId: Id; topicId: Id; title: string; action: "introduced" | "practiced" | "assessed" }[];
  /** Linked milestones only: an unlinked template is not created. */
  milestones: { id: Id; label: string; role: TermActivityMilestoneDto["role"]; occursAt: Date | string | null; timeZone: string | null; linkedTermActivityId: Id | null }[];
};

const iso = (value: Date | string | null) => value === null ? null : typeof value === "string" ? value : value.toISOString();

/**
 * The Term date-order findings of a starting plan, through the checker the Term workspace uses.
 * The plan is the proposed state of a Term that has nothing yet, so every finding is one the plan adds.
 */
export function checkStartingPlanOrder(args: {
  activities: readonly StartingPlanOrderActivity[];
  prerequisites: readonly TopicPrerequisiteDto[];
  timeZone: string;
}): TermAffectsOrderFindingDto[] {
  const termActivities: TermActivityDto[] = args.activities.map(({ id, label }) => ({
    id, termId: "starting-plan", courseId: "starting-plan", activityId: id, plannedActivityVersionId: id,
    activityTypeVersionId: id, adoptedLabel: label, termLearningModuleId: null, ordinal: null, lifecycleState: null,
    plannedRevisionId: id, deliveredRevisionId: null, archivedAt: null,
  }));
  const revisions: Record<Id, { planned: TermActivityRevisionDto; delivered: null }> = Object.fromEntries(args.activities.map((row) => [row.id, {
    delivered: null,
    planned: {
      id: row.id, termActivityId: row.id, revision: 1, baseActivityVersionId: row.id, title: row.label, summary: null,
      changeReason: null, createdByInstructorId: null, createdAt: "1970-01-01T00:00:00.000Z",
      detail: row.meeting
        ? { behaviorFamily: "meeting" as const, startsAt: iso(row.startsAt), endsAt: null, calendarSlotId: row.date, status: null,
          modality: null, overrideReason: null, overrideEvidence: null }
        : { behaviorFamily: "coursework" as const, lifecycleState: null, deliveryNotes: null },
      topicActions: row.topicActions.map(({ topicVersionId, action }, index) => ({
        id: `${row.id}:${index}`, termActivityRevisionId: row.id, topicVersionId, action, notes: null, provenance: null,
      })),
      milestones: row.milestones.map((milestone) => ({
        id: milestone.id, termActivityRevisionId: row.id, sourceTemplateId: null, role: milestone.role, label: milestone.label,
        linkedTermActivityId: milestone.linkedTermActivityId, occursAt: iso(milestone.occursAt), timeZone: milestone.timeZone,
        anchorPolicy: "standalone" as const, notes: null, provenance: null,
      })),
    },
  }]));
  const topicTitles = new Map(args.activities.flatMap(({ topicActions }) => topicActions.map(({ topicId, title }) => [topicId, title] as const)));
  const { findings } = checkTermOrder({
    termActivities, revisionsByTermActivityId: revisions,
    // A placed date is its own slot: the plan has no Calendar Slot rows yet.
    calendarSlots: args.activities.flatMap(({ date }) => date ? [{ id: date, date }] : []),
    topicVersions: args.activities.flatMap(({ topicActions }) => topicActions.map(({ topicVersionId, topicId }) => ({ id: topicVersionId, topicId }))),
    prerequisites: [...args.prerequisites], timeZone: args.timeZone, topicLabels: Object.fromEntries(topicTitles),
  });
  const titles = new Map(args.activities.map(({ id, label }) => [id, label]));
  return findings.map((finding) => describeOrderFinding(finding, topicTitles, titles));
}
