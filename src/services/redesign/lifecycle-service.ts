import { ConcurrencyConflictError, DomainInvariantError } from "./errors";
import { assignTermMeetingNumbers } from "./meeting-series-service";
import { getOwnedTermForInstructor, lockTermRow } from "./ownership-service";
import type { RedesignDb } from "./types";

export type TermStatus = "planned" | "active" | "closed";
export type TermLifecycleTransition = "activate" | "close" | "reopen";

// planned -> active (activate), active -> closed (close), closed -> active
// (reopen, an explicit un-close). There is no direct planned -> closed or
// closed -> planned edge: an instructor must reopen before returning to
// planning, and a Term must be activated before it can be closed.
const ALLOWED_TRANSITIONS: Record<TermLifecycleTransition, { from: TermStatus; to: TermStatus }> = {
  activate: { from: "planned", to: "active" },
  close: { from: "active", to: "closed" },
  reopen: { from: "closed", to: "active" },
};

export async function transitionTermLifecycle(
  db: RedesignDb,
  input: {
    instructorId: string;
    termId: string;
    transition: TermLifecycleTransition;
    expectedStatus: TermStatus;
  },
) {
  return db.$transaction(async (tx) => {
    await lockTermRow(tx, input.termId);
    const term = await getOwnedTermForInstructor(tx, input.instructorId, input.termId);

    if (term.archivedAt) throw new DomainInvariantError("Deleted Terms cannot change status");

    const edge = ALLOWED_TRANSITIONS[input.transition];
    if (term.status !== input.expectedStatus) {
      throw new ConcurrencyConflictError("Term status changed while this transition was in progress");
    }
    if (term.status !== edge.from) {
      throw new DomainInvariantError(
        `Cannot ${input.transition} a Term in status "${term.status}" (expected "${edge.from}")`,
      );
    }

    const closedAt = edge.to === "closed" ? new Date() : null;
    const result = await tx.term.updateMany({
      where: { id: term.id, status: input.expectedStatus },
      data: {
        status: edge.to,
        closedAt,
      },
    });
    if (result.count !== 1) {
      throw new ConcurrencyConflictError("Term status changed while this transition was in progress");
    }

    // Planned numbers become durable when the Term becomes active. Reopening
    // repeats it for meetings that were adopted without a number; numbered
    // meetings keep theirs. The status check above makes one caller win.
    if (edge.to === "active") {
      try {
        await assignTermMeetingNumbers(tx, term.id);
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new ConcurrencyConflictError("Meeting numbers changed while this transition was in progress");
        }
        throw error;
      }
    }

    return { ...term, status: edge.to, closedAt };
  });
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}
