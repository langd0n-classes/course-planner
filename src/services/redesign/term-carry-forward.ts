import type { TermActivityCarryForward, TermActivityRevisionDto } from "@/lib/redesign-contract";
import { toTermActivityRevisionDto } from "@/lib/redesign-serializers";
import { buildTermCalendarModel } from "@/lib/term-calendar";
import { carriedProvenance, carriedTo, isNotCovered, withCoverage } from "@/lib/topic-action-delivery";
import { DomainInvariantError } from "./errors";
import { loadTermCalendarState } from "./term-affects-service";
import { revisionInclude } from "./term-activity-service";
import type { RedesignTx, TermActivityMilestoneInput, TermActivityRevisionDetailDraft, TermActivityRevisionTopicActionInput } from "./types";

type TermRow = Parameters<typeof loadTermCalendarState>[1];

/** A carried Topic action, resolved to the new planned revision the target meeting receives. */
export type ResolvedCarry = {
  /** Every carried action this target receives; the target gets one new planned revision for all of them. */
  carries: TermActivityCarryForward[];
  target: {
    id: string;
    title: string;
    plannedRevisionId: string;
    nextRevision: number;
    baseActivityVersionId: string;
    summary: string | null;
    detail: TermActivityRevisionDetailDraft;
    topicActions: TermActivityRevisionTopicActionInput[];
    milestones: TermActivityMilestoneInput[];
  };
  /** The proposed planned revision as the Term views will read it, for the Affects preview. */
  proposed: TermActivityRevisionDto;
};

type DraftAction = { topicVersionId: string; action: string; provenance?: unknown };

/**
 * Checks every carried Topic action and builds the planned revision each target receives.
 * The source revision is a delivered correction, so a carried action must be marked not
 * covered in it. A target takes the action only when it is a later meeting that is neither
 * delivered nor cancelled.
 */
export async function resolveCarryForward(tx: RedesignTx, args: {
  term: TermRow & { status: "planned" | "active" | "closed" };
  sourceActivityId: string;
  advancePointer: "planned" | "delivered";
  carryForward: readonly TermActivityCarryForward[];
  draftTopicActions: readonly DraftAction[];
  /** The saved record the correction starts from. An action it already carried cannot be carried again. */
  currentTopicActions: readonly DraftAction[];
  now: Date;
}): Promise<ResolvedCarry[]> {
  if (!args.carryForward.length) return [];
  if (args.advancePointer !== "delivered") throw new DomainInvariantError("Only a delivery correction can carry a Topic action to a later meeting");
  if (args.term.status !== "active") throw new DomainInvariantError("Delivered revisions may only be created for active Terms");

  const { input } = await loadTermCalendarState(tx, args.term, args.now);
  const model = buildTermCalendarModel(input);
  const source = model.meetingsByActivityId.get(args.sourceActivityId);
  if (!source?.date) throw new DomainInvariantError("Give the meeting a date before carrying a Topic action from it");
  const sourceOrder = `${source.date}|${source.startsAt ?? ""}`;

  const byTarget = new Map<string, TermActivityCarryForward[]>();
  const seen = new Set<string>();
  for (const carry of args.carryForward) {
    const key = `${carry.topicVersionId}:${carry.action}`;
    if (seen.has(key)) throw new DomainInvariantError("Carry each Topic action once");
    seen.add(key);
    const marked = args.draftTopicActions.find((action) => action.topicVersionId === carry.topicVersionId && action.action === carry.action);
    if (!marked || !isNotCovered(marked)) throw new DomainInvariantError("Mark the Topic action not covered before carrying it");
    const saved = args.currentTopicActions.find((action) => action.topicVersionId === carry.topicVersionId && action.action === carry.action);
    if (saved && carriedTo(saved)) {
      throw new DomainInvariantError("This Topic action was already carried. Remove it from that meeting first, in a planned edit, then carry it again");
    }
    if (carry.targetTermActivityId === args.sourceActivityId) throw new DomainInvariantError("Carry the Topic action to a later meeting");
    const meeting = model.meetingsByActivityId.get(carry.targetTermActivityId);
    if (!meeting) throw new DomainInvariantError("Choose a meeting in this Term");
    if (meeting.state === "delivered" || meeting.state === "cancelled") {
      throw new DomainInvariantError("Choose a meeting that is neither delivered nor cancelled");
    }
    if (!meeting.date || `${meeting.date}|${meeting.startsAt ?? ""}` <= sourceOrder) {
      throw new DomainInvariantError(`Choose a dated meeting after ${source.date}`);
    }
    byTarget.set(carry.targetTermActivityId, [...(byTarget.get(carry.targetTermActivityId) ?? []), carry]);
  }

  const resolved: ResolvedCarry[] = [];
  for (const [targetId, carries] of byTarget) {
    const meeting = model.meetingsByActivityId.get(targetId)!;
    const row = await tx.termActivity.findFirst({
      where: { id: targetId, termId: args.term.id, archivedAt: null },
      include: { plannedRevision: { include: revisionInclude }, revisions: { orderBy: { revision: "desc" }, take: 1 } },
    });
    const planned = row?.plannedRevision;
    if (!row || !planned?.meetingDetail) throw new DomainInvariantError("Choose a meeting in this Term");
    for (const carry of carries) {
      if (planned.topicActions.some((action: { topicVersionId: string; action: string }) =>
        action.topicVersionId === carry.topicVersionId && action.action === carry.action)) {
        throw new DomainInvariantError(`${meeting.title} already plans this Topic action`);
      }
    }

    const existing: TermActivityRevisionTopicActionInput[] = planned.topicActions.map((action: { topicVersionId: string; action: TermActivityRevisionTopicActionInput["action"]; notes: string | null; provenance: unknown }) => ({
      topicVersionId: action.topicVersionId, action: action.action, notes: action.notes, provenance: action.provenance,
    }));
    const added: TermActivityRevisionTopicActionInput[] = carries.map((carry) => ({
      topicVersionId: carry.topicVersionId, action: carry.action, notes: null,
      provenance: carriedProvenance(args.sourceActivityId, null),
    }));
    const dto = toTermActivityRevisionDto(planned);
    const detail = planned.meetingDetail;
    resolved.push({
      carries,
      target: {
        id: row.id,
        title: planned.title,
        plannedRevisionId: planned.id,
        nextRevision: (row.revisions[0]?.revision ?? 0) + 1,
        baseActivityVersionId: row.plannedActivityVersionId,
        summary: planned.summary,
        detail: {
          behaviorFamily: "meeting", calendarSlotId: detail.calendarSlotId, startsAt: detail.startsAt, endsAt: detail.endsAt,
          status: detail.status, modality: detail.modality, overrideReason: detail.overrideReason, overrideEvidence: detail.overrideEvidence,
        },
        topicActions: [...existing, ...added],
        milestones: planned.milestones,
      },
      proposed: {
        ...dto,
        id: `preview-carry-${row.id}`,
        topicActions: [...dto.topicActions, ...added.map((action, index) => ({
          id: `preview-carry-action-${row.id}-${index}`, termActivityRevisionId: `preview-carry-${row.id}`,
          topicVersionId: action.topicVersionId, action: action.action, notes: null, provenance: action.provenance ?? null,
        }))],
      },
    });
  }
  return resolved;
}

/** Records on each not covered source action where it was carried. */
export function markCarriedActions<T extends DraftAction>(actions: readonly T[], carries: readonly TermActivityCarryForward[]): T[] {
  return actions.map((action) => {
    const carry = carries.find((entry) => entry.topicVersionId === action.topicVersionId && entry.action === action.action);
    return carry ? { ...action, provenance: withCoverage(action.provenance, false, carry.targetTermActivityId) } : action;
  });
}
