import { createHash } from "node:crypto";
import type {
  TermBulkConfirmApplyResponse, TermBulkConfirmMeetingDto, TermBulkConfirmPreviewResponse, TermBulkConfirmSkippedDto,
} from "@/lib/redesign-contract";
import { buildTermCalendarModel, meetingSeriesLabel, type CalendarMeeting } from "@/lib/term-calendar";
import { ConcurrencyConflictError, DomainInvariantError, NotFoundError } from "./errors";
import { getOwnedTermForInstructor, lockTermRow } from "./ownership-service";
import { confirmAsPlannedAffects, loadTermCalendarState } from "./term-affects-service";
import { createRevisionSnapshot, revisionInclude } from "./term-activity-service";
import type { RedesignDb, RedesignTx } from "./types";

type Range = { instructorId: string; termId: string; from: string; to: string };

const toDto = (meeting: CalendarMeeting): TermBulkConfirmMeetingDto => ({
  termActivityId: meeting.activity.id, title: meeting.title, label: meetingSeriesLabel(meeting), date: meeting.date,
});

const SKIP_REASON = { cancelled: "cancelled", delivered: "already_delivered", planned: "not_yet_held" } as const;

/**
 * Meetings in the range that are past and not yet confirmed. Cancelled, delivered and
 * future meetings are listed as skipped, so the instructor sees why each one is left out.
 */
async function buildBulkConfirm(tx: RedesignTx, range: Range) {
  const term = await getOwnedTermForInstructor(tx, range.instructorId, range.termId);
  if (term.status !== "active") throw new DomainInvariantError("Delivered revisions may only be created for active Terms");
  const { input, timeZone } = await loadTermCalendarState(tx, term, new Date());
  const model = buildTermCalendarModel(input);
  const inRange = model.meetings
    .filter((meeting) => meeting.date >= range.from && meeting.date <= range.to)
    .sort((left, right) => left.date.localeCompare(right.date) || (left.startsAt ?? "").localeCompare(right.startsAt ?? "") || left.activity.id.localeCompare(right.activity.id));
  const eligible = inRange.filter((meeting) => meeting.state === "awaiting_confirmation");
  const skipped: TermBulkConfirmSkippedDto[] = inRange.flatMap((meeting) =>
    meeting.state === "awaiting_confirmation" ? [] : [{
      ...toDto(meeting),
      reason: SKIP_REASON[meeting.state === "delivered" ? "delivered" : meeting.state === "cancelled" ? "cancelled" : "planned"],
    }]);
  const plannedIds = eligible.map((meeting) => [meeting.activity.id, meeting.activity.plannedRevisionId] as const);
  const previewToken = createHash("sha256")
    .update(JSON.stringify({ from: range.from, to: range.to, meetings: plannedIds }))
    .digest("hex").slice(0, 16);
  return { term, input, timeZone, eligible, skipped, previewToken };
}

export async function previewTermBulkConfirm(db: RedesignDb, range: Range): Promise<TermBulkConfirmPreviewResponse> {
  return db.$transaction(async (tx) => {
    const built = await buildBulkConfirm(tx, range);
    return {
      kind: "preview" as const,
      previewToken: built.previewToken,
      meetings: built.eligible.map(toDto),
      skipped: built.skipped,
      affects: await confirmAsPlannedAffects(tx, built.term, built.input, built.timeZone, built.eligible.map((meeting) => meeting.activity.id)),
    };
  });
}

export async function applyTermBulkConfirm(
  db: RedesignDb, input: Range & { previewToken: string },
): Promise<TermBulkConfirmApplyResponse> {
  return db.$transaction(async (tx) => {
    await lockTermRow(tx, input.termId);
    const built = await buildBulkConfirm(tx, input);
    if (built.previewToken !== input.previewToken) throw new ConcurrencyConflictError("The confirmation preview is stale");
    for (const meeting of built.eligible) {
      const id = meeting.activity.id;
      const row = await tx.termActivity.findUnique({
        where: { id },
        include: { plannedRevision: { include: revisionInclude }, revisions: { orderBy: { revision: "desc" }, take: 1 } },
      });
      const planned = row?.plannedRevision;
      if (!row || !planned?.meetingDetail) throw new NotFoundError("Term Activity revision not found");
      if (row.deliveredRevisionId) throw new ConcurrencyConflictError("A meeting was confirmed while this edit was in progress");
      const detail = planned.meetingDetail;
      const created = await createRevisionSnapshot(tx, {
        termActivityId: id,
        baseActivityVersionId: row.plannedActivityVersionId,
        revision: (row.revisions[0]?.revision ?? 0) + 1,
        title: planned.title,
        summary: planned.summary,
        changeReason: "Confirmed as planned.",
        createdByInstructorId: input.instructorId,
        detail: {
          behaviorFamily: "meeting", calendarSlotId: detail.calendarSlotId, startsAt: detail.startsAt, endsAt: detail.endsAt,
          status: detail.status, modality: detail.modality, overrideReason: detail.overrideReason, overrideEvidence: detail.overrideEvidence,
        },
        topicActions: planned.topicActions.map((action: { topicVersionId: string; action: "introduced" | "practiced" | "assessed"; notes: string | null; provenance: unknown }) => ({
          topicVersionId: action.topicVersionId, action: action.action, notes: action.notes, provenance: action.provenance,
        })),
        milestones: planned.milestones,
        inheritedMilestones: planned.milestones,
      });
      if (!created) throw new NotFoundError("Term Activity revision not found");
      const advanced = await tx.termActivity.updateMany({
        where: { id, plannedRevisionId: planned.id, deliveredRevisionId: null },
        data: { deliveredRevisionId: created.id, lifecycleState: detail.status ?? null },
      });
      if (advanced.count !== 1) throw new ConcurrencyConflictError("The Term Activity changed while this edit was in progress");
    }
    return { kind: "applied" as const, confirmed: built.eligible.map(toDto) };
  }, { timeout: 120_000, maxWait: 30_000 });
}
