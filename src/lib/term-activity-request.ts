import type { TermActivityRevisionDto, TermActivityRevisionPreviewRequest } from "@/lib/redesign-contract";

/** Copies a revision into a preview request, so a correction starts from what is recorded. */
export function requestFromRevision(
  revision: TermActivityRevisionDto,
  changeReason: string,
  includeMilestones = false,
): TermActivityRevisionPreviewRequest {
  return {
    title: revision.title,
    summary: revision.summary,
    changeReason,
    detail: revision.detail,
    topicActions: revision.topicActions.map(
      ({ topicVersionId, action, notes, provenance }) => ({
        topicVersionId,
        action,
        notes,
        provenance,
      }),
    ),
    milestones: includeMilestones ? revision.milestones.map(
      ({
        sourceTemplateId,
        role,
        label,
        linkedTermActivityId,
        occursAt,
        timeZone,
        anchorPolicy,
        notes,
        provenance,
      }) => ({
        sourceTemplateId,
        role,
        label,
        linkedTermActivityId,
        occursAt,
        timeZone,
        anchorPolicy,
        notes,
        provenance,
      }),
    ) : undefined,
  };
}
