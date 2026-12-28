import type { TermLearningModule } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { batches, createInBatches } from "./db-batches";
import { ConcurrencyConflictError, DomainInvariantError } from "./errors";
import {
  getOwnedTermForInstructor,
  getOwnedTermLearningModuleForInstructor,
} from "./ownership-service";
import { assertSameCourse } from "./invariants";
import { createLearningModuleVersion } from "./revision-service";
import type { LearningModuleVersionDraft, RedesignDb, RedesignTx, TopicSnapshotInput } from "./types";

function assertWritableTerm(status: "planned" | "active" | "closed") {
  if (status === "closed") {
    throw new DomainInvariantError("Closed Terms are read-only");
  }
}

type ModuleAdoption = {
  learningModuleId: string;
  learningModuleVersionId: string;
  sequence: number;
  notes?: string | null;
};

export async function adoptLearningModuleForTerm(
  db: RedesignDb,
  input: ModuleAdoption & { instructorId: string; termId: string },
) {
  const [offering] = await adoptLearningModulesForTerm(db, {
    instructorId: input.instructorId, termId: input.termId, selections: [input],
  });
  return offering;
}

export async function adoptLearningModulesForTerm(
  db: RedesignDb,
  input: { instructorId: string; termId: string; selections: readonly ModuleAdoption[] },
) {
  return db.$transaction(async (tx) => {
    const term = await getOwnedTermForInstructor(tx, input.instructorId, input.termId);
    const moduleCourses = new Map<string, string>();
    for (const ids of batches([...new Set(input.selections.map(selection => selection.learningModuleId))])) {
      const rows: { id: string; courseId: string }[] = await tx.learningModule.findMany({
        where: { id: { in: ids } }, select: { id: true, courseId: true },
      });
      for (const row of rows) moduleCourses.set(row.id, row.courseId);
    }
    const versionModules = new Map<string, string>();
    for (const ids of batches([...new Set(input.selections.map(selection => selection.learningModuleVersionId))])) {
      const rows: { id: string; learningModuleId: string }[] = await tx.learningModuleVersion.findMany({
        where: { id: { in: ids } }, select: { id: true, learningModuleId: true },
      });
      for (const row of rows) versionModules.set(row.id, row.learningModuleId);
    }

    const data = input.selections.map(selection => {
      const learningModuleId = selection.learningModuleId.toLowerCase();
      const learningModuleVersionId = selection.learningModuleVersionId.toLowerCase();
      const courseId = moduleCourses.get(learningModuleId);
      if (!courseId || versionModules.get(learningModuleVersionId) !== learningModuleId) {
        throw new DomainInvariantError("Term, Learning Module, or version not found");
      }
      assertWritableTerm(term.status);
      assertSameCourse(term.courseId, courseId, "Term Learning Module adoption");
      return {
        id: randomUUID(), termId: term.id, courseId: term.courseId,
        learningModuleId, learningModuleVersionId,
        sequence: selection.sequence, notes: selection.notes ?? null,
      };
    });
    await createInBatches(tx.termLearningModule, data);
    const saved = new Map<string, TermLearningModule>();
    for (const ids of batches(data.map(row => row.id))) {
      const rows: TermLearningModule[] = await tx.termLearningModule.findMany({ where: { id: { in: ids } } });
      for (const row of rows) saved.set(row.id, row);
    }
    return data.map(row => saved.get(row.id)!);
  });
}

export async function listTermLearningModulesForTerm(
  db: RedesignDb,
  instructorId: string,
  termId: string,
) {
  return db.$transaction(async (tx) => {
    await getOwnedTermForInstructor(tx, instructorId, termId);
    return tx.termLearningModule.findMany({ where: { termId }, orderBy: { sequence: "asc" } });
  });
}

export type UpdateTermLearningModuleInput = {
  sequence?: number;
  notes?: string | null;
};

export async function updateTermLearningModule(
  db: RedesignDb,
  instructorId: string,
  termLearningModuleId: string,
  input: UpdateTermLearningModuleInput,
) {
  return db.$transaction(async (tx) => {
    const offering = await getOwnedTermLearningModuleForInstructor(tx, instructorId, termLearningModuleId);
    assertWritableTerm(offering.term.status);

    return tx.termLearningModule.update({
      where: { id: termLearningModuleId },
      data: { sequence: input.sequence, notes: input.notes },
    });
  });
}

// Count every referencing row, including archived Activities that retain history.
async function termLearningModuleRemovalPreview(tx: RedesignTx, termLearningModuleId: string) {
  const [sessions, activities] = await Promise.all([
    tx.session.count({ where: { termLearningModuleId } }),
    tx.termActivity.count({ where: { termLearningModuleId } }),
  ]);
  const blockers = [
    { code: "sessions", count: sessions, message: `Cannot remove this Term Learning Module while ${sessions} Sessions are attached. Detach the Sessions first.` },
    { code: "term_activities", count: activities, message: `Cannot remove this Term Learning Module while ${activities} Term Activities (including archived) are attached. Detach the Term Activities first.` },
  ].filter((blocker) => blocker.count > 0);
  return { termLearningModuleId, canRemove: blockers.length === 0, blockers };
}

export async function removeTermLearningModule(
  db: RedesignDb,
  instructorId: string,
  termLearningModuleId: string,
) {
  return db.$transaction(async (tx) => {
    const offering = await getOwnedTermLearningModuleForInstructor(tx, instructorId, termLearningModuleId);
    assertWritableTerm(offering.term.status);
    const preview = await termLearningModuleRemovalPreview(tx, termLearningModuleId);
    if (!preview.canRemove) {
      throw new ConcurrencyConflictError(preview.blockers.map((blocker) => blocker.message).join(" "));
    }
    try {
      await tx.termLearningModule.delete({ where: { id: termLearningModuleId } });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "P2003") {
        throw new ConcurrencyConflictError("Cannot remove this Term Learning Module while references remain attached, including archived Term Activities. Refresh and detach the references first.");
      }
      throw error;
    }
    return offering;
  });
}

// Creates a new immutable LearningModuleVersion revision from in-term edits
// and advances the TermLearningModule's delivered pointer to it (v2.1 §9.2 /
// v2.2 §10.5). The master design pointer (LearningModule.currentVersionId) is
// never touched by this path — that is the separate "adopt a newer master
// version" upgrade path, not in-flight delivery improvisation.
export async function createDeliveredRevision(
  db: RedesignDb,
  input: {
    instructorId: string;
    termLearningModuleId: string;
    expectedDeliveredLearningModuleVersionId: string | null;
    draft: LearningModuleVersionDraft;
  },
) {
  try {
  return await db.$transaction(async (tx) => {
    const offering = await getOwnedTermLearningModuleForInstructor(
      tx,
      input.instructorId,
      input.termLearningModuleId,
    );
    if (offering.term.status !== "active") {
      throw new DomainInvariantError("Delivered revisions may only be created for active Terms");
    }
    if (offering.deliveredLearningModuleVersionId !== input.expectedDeliveredLearningModuleVersionId) {
      throw new ConcurrencyConflictError(
        "The delivered Learning Module version changed while this edit was in progress",
      );
    }

    const [learningModule, course, latestVersion] = await Promise.all([
      tx.learningModule.findUnique({ where: { id: offering.learningModuleId } }),
      tx.course.findUnique({ where: { id: offering.courseId } }),
      tx.learningModuleVersion.findFirst({
        where: { learningModuleId: offering.learningModuleId },
        orderBy: { revision: "desc" },
      }),
    ]);
    if (!learningModule || !course || !latestVersion) {
      throw new DomainInvariantError("Learning Module or Course not found");
    }

    const deliveredVersion = await createLearningModuleVersion(tx, {
      learningModule: { id: learningModule.id, courseId: learningModule.courseId },
      revision: latestVersion.revision + 1,
      createdByInstructorId: course.instructorId,
      draft: input.draft,
      publishedAt: new Date(),
    });

    const advanced = await tx.termLearningModule.updateMany({
      where: { id: offering.id, deliveredLearningModuleVersionId: input.expectedDeliveredLearningModuleVersionId },
      data: { deliveredLearningModuleVersionId: deliveredVersion.id },
    });

    if (advanced.count !== 1) throw new ConcurrencyConflictError();
    const termLearningModule = await tx.termLearningModule.findUnique({ where: { id: offering.id } });
    return { termLearningModule, deliveredVersion };
  });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") throw new ConcurrencyConflictError();
    throw error;
  }
}

type TopicSnapshotWithTopicId = TopicSnapshotInput & { topicId: string };

async function loadSnapshot(
  tx: RedesignTx,
  learningModuleVersionId: string | null,
): Promise<TopicSnapshotWithTopicId[]> {
  if (!learningModuleVersionId) return [];
  const rows = await tx.learningModuleVersionTopic.findMany({
    where: { learningModuleVersionId },
    include: { topicVersion: { select: { topicId: true } } },
  });
  return rows.map((row: { topicVersionId: string; sequence: number; topicVersion: { topicId: string } }) => ({
    topicVersionId: row.topicVersionId,
    sequence: row.sequence,
    topicId: row.topicVersion.topicId,
  }));
}

export type PlannedDeliveredTopicChange = {
  topicId: string;
  kind: "added" | "removed" | "changed" | "reordered";
  plannedTopicVersionId: string | null;
  deliveredTopicVersionId: string | null;
  plannedSequence: number | null;
  deliveredSequence: number | null;
};

// Derives the planned-vs-delivered Topic diff directly from the two
// LearningModuleVersionTopic snapshots (v2.1 §9.2: "needs no new table").
export async function computePlannedDeliveredDiff(
  db: RedesignDb,
  instructorId: string,
  termLearningModuleId: string,
) {
  return db.$transaction(async (tx) => {
    const offering = await getOwnedTermLearningModuleForInstructor(tx, instructorId, termLearningModuleId);

    return compareModuleDelivery(tx, offering);
  });
}

export async function compareModuleDelivery(
  tx: RedesignTx,
  offering: Pick<TermLearningModule, "id" | "learningModuleVersionId" | "deliveredLearningModuleVersionId">,
) {
  const [planned, delivered] = await Promise.all([
    loadSnapshot(tx, offering.learningModuleVersionId),
    loadSnapshot(tx, offering.deliveredLearningModuleVersionId),
  ]);

  const plannedMap = new Map(planned.map((entry) => [entry.topicId, entry]));
  const deliveredMap = new Map(delivered.map((entry) => [entry.topicId, entry]));
  const topicIds = new Set([...plannedMap.keys(), ...deliveredMap.keys()]);

  const changes: PlannedDeliveredTopicChange[] = [];
  for (const topicId of topicIds) {
    const plannedEntry = plannedMap.get(topicId) ?? null;
    const deliveredEntry = deliveredMap.get(topicId) ?? null;

    if (plannedEntry && !deliveredEntry && offering.deliveredLearningModuleVersionId) {
      changes.push({
        topicId,
        kind: "removed",
        plannedTopicVersionId: plannedEntry.topicVersionId,
        deliveredTopicVersionId: null,
        plannedSequence: plannedEntry.sequence,
        deliveredSequence: null,
      });
    } else if (!plannedEntry && deliveredEntry) {
      changes.push({
        topicId,
        kind: "added",
        plannedTopicVersionId: null,
        deliveredTopicVersionId: deliveredEntry.topicVersionId,
        plannedSequence: null,
        deliveredSequence: deliveredEntry.sequence,
      });
    } else if (plannedEntry && deliveredEntry) {
      if (plannedEntry.topicVersionId !== deliveredEntry.topicVersionId) {
        changes.push({
          topicId,
          kind: "changed",
          plannedTopicVersionId: plannedEntry.topicVersionId,
          deliveredTopicVersionId: deliveredEntry.topicVersionId,
          plannedSequence: plannedEntry.sequence,
          deliveredSequence: deliveredEntry.sequence,
        });
      } else if (plannedEntry.sequence !== deliveredEntry.sequence) {
        changes.push({
          topicId,
          kind: "reordered",
          plannedTopicVersionId: plannedEntry.topicVersionId,
          deliveredTopicVersionId: deliveredEntry.topicVersionId,
          plannedSequence: plannedEntry.sequence,
          deliveredSequence: deliveredEntry.sequence,
        });
      }
    }
  }

  const topicChanges = [...changes].sort((left, right) => {
    const leftSequence = left.deliveredSequence ?? left.plannedSequence ?? Number.MAX_SAFE_INTEGER;
    const rightSequence = right.deliveredSequence ?? right.plannedSequence ?? Number.MAX_SAFE_INTEGER;
    if (leftSequence !== rightSequence) return leftSequence - rightSequence;
    return left.topicId.localeCompare(right.topicId);
  });

  return {
    termLearningModuleId: offering.id,
    plannedLearningModuleVersionId: offering.learningModuleVersionId,
    deliveredLearningModuleVersionId: offering.deliveredLearningModuleVersionId,
    topicChanges,
  };
}
