import type { Prisma } from "@prisma/client";
import { createInBatches } from "./db-batches";
import { dateOnly, effectiveRevision } from "@/lib/term-revision-rules";
import { createHash } from "node:crypto";
import { ConcurrencyConflictError, DomainInvariantError } from "./errors";
import {
  planMeetingPlacement,
  presetPatternDays,
  type DefaultMeetingTime,
  type MeetingPlacementInput,
} from "./meeting-placement";
import { getOwnedTermForInstructor } from "./ownership-service";
import { changedStateAffects, withPlannedRevisions } from "./term-affects-service";
import { loadTermTeachingDaySwaps } from "./term-swaps";
import {
  advancePlannedRevisions,
  createRevisionSnapshots,
  loadRevisionTargets,
  revisionInclude,
} from "./term-activity-service";
import type { RedesignDb, RedesignTx } from "./types";

type Input = {
  instructorId: string;
  termId: string;
  defaultMeetingTime: DefaultMeetingTime | null;
  now?: () => Date;
};

function presetPatternId(termId: string, activityTypeVersionId: string) {
  const bytes = createHash("sha256")
    .update(JSON.stringify(["meeting-placement-preset", termId, activityTypeVersionId]))
    .digest().subarray(0, 16);
  // Custom UUID version and RFC variant bits.
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function buildPreview(
  tx: RedesignTx, input: Input,
  ownedTerm: Awaited<ReturnType<typeof getOwnedTermForInstructor>>,
) {
  const swaps = await loadTermTeachingDaySwaps(tx, ownedTerm);
  const [rows, slots, patterns, exceptions] = await Promise.all([
    tx.termActivity.findMany({
      where: {
        termId: input.termId,
        archivedAt: null,
        activityTypeVersion: { activityType: { behaviorFamily: "meeting" } },
      },
      include: {
        termLearningModule: true,
        plannedRevision: { select: { meetingDetail: true } },
        deliveredRevision: { select: { meetingDetail: true } },
        plannedActivityVersion: { include: { meetingDetail: true } },
        activityTypeVersion: { select: { activityTypeId: true } },
      },
      orderBy: { id: "asc" },
    }),
    tx.calendarSlot.findMany({
      where: { termId: input.termId },
      include: {
        academicCalendarEvent: {
          select: { eventType: true, effectiveWeekday: true },
        },
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
    tx.termMeetingPattern.findMany({
      where: { termId: input.termId },
      include: { activityTypeVersion: { select: { activityTypeId: true } } },
      orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    }),
    tx.termCalendarException.findMany({
      where: { termId: input.termId, action: "cancel" },
      include: { calendarSlot: true },
    }),
  ]);
  // The service's structural transaction boundary also supports database-free tests.
  type Row = {
    id: string;
    adoptedLabel: string;
    activityTypeVersionId: string;
    activityTypeVersion?: { activityTypeId: string } | null;
    ordinal: number | null;
    createdAt: Date;
    plannedRevisionId: string | null;
    deliveredRevisionId?: string | null;
    deliveredRevision?: Row["plannedRevision"];
    termLearningModule: { sequence: number } | null;
    plannedRevision: {
      meetingDetail: {
        calendarSlotId: string | null;
        startsAt: Date | null;
        status: string | null;
      } | null;
    } | null;
    plannedActivityVersion: {
      meetingDetail: { defaultDurationMinutes: number | null } | null;
    };
  };
  // Delivered details determine occupancy; only undelivered plans can be placed.
  const meetings: MeetingPlacementInput["meetings"] = (rows as Row[])
    .flatMap((row) => {
      const detail = effectiveRevision({
        planned: row.plannedRevision,
        delivered: row.deliveredRevision,
      })?.meetingDetail ?? row.plannedRevision?.meetingDetail;
      if (!detail) return [];
      return [{
        termActivityId: row.id,
        activityTypeVersionId: row.activityTypeVersionId,
        activityTypeId: row.activityTypeVersion?.activityTypeId ?? null,
        termLearningModuleSequence: row.termLearningModule?.sequence ?? null,
        ordinal: row.ordinal,
        createdAt: row.createdAt,
        plannedRevisionId: row.plannedRevisionId,
        deliveredRevisionId: row.deliveredRevisionId,
        calendarSlotId: detail.calendarSlotId,
        startsAt: detail.startsAt,
        status: detail.status,
        defaultDurationMinutes:
          row.plannedActivityVersion.meetingDetail?.defaultDurationMinutes ?? null,
      }];
    });
  const plan = planMeetingPlacement({
    now: input.now,
    meetings,
    teachingDaySwaps: new Map(
      [...swaps].map(([date, swap]) => [date, swap.effectiveWeekday]),
    ),
    slots: (
      slots as {
        id: string;
        date: Date;
        slotType: string;
        academicCalendarEvent?: {
          eventType: string;
          effectiveWeekday: number | null;
        } | null;
      }[]
    ).map((s) => ({
      id: s.id,
      slotType: s.slotType,
      date: dateOnly(s.date),
      // The pinned calendar decides; a slot's own swap event covers a Term without one.
      effectiveWeekday:
        swaps.get(dateOnly(s.date))?.effectiveWeekday ??
        (s.academicCalendarEvent?.eventType === "teaching_day_swap"
          ? s.academicCalendarEvent.effectiveWeekday
          : null),
    })),
    patterns: (patterns as (Record<string, unknown> & { activityTypeVersion?: { activityTypeId: string } | null })[]).map(
      ({ activityTypeVersion, ...pattern }) => ({
        ...pattern,
        activityTypeId: activityTypeVersion?.activityTypeId ?? null,
      }),
    ) as MeetingPlacementInput["patterns"],
    cancelExceptions: (
      exceptions as {
        targetDate: Date | null;
        calendarSlot: { date: Date } | null;
        startsAt: Date | null;
        activityTypeVersionId: string | null;
      }[]
    ).flatMap((e) => {
      // Same order as computeTermCalendarPreview in academic-calendar-service.
      const date = e.targetDate ?? e.startsAt ?? e.calendarSlot?.date;
      return date
        ? [
            {
              date: dateOnly(date),
              activityTypeVersionId: e.activityTypeVersionId,
            },
          ]
        : [];
    }),
    defaultMeetingTime: input.defaultMeetingTime,
    term: { startDate: ownedTerm.startDate, endDate: ownedTerm.endDate },
    presetPatternId: (activityTypeVersionId) => presetPatternId(input.termId, activityTypeVersionId),
  });
  const labels = new Map((rows as Row[]).map((r) => [r.id, r.adoptedLabel]));
  return {
    ...plan,
    kind: "preview" as const,
    previewToken: createHash("sha256")
      .update(
        JSON.stringify({
          termId: input.termId,
          placements: plan.placements.map((p) => ({
            termActivityId: p.termActivityId,
            expectedPlannedRevisionId: p.expectedPlannedRevisionId,
            calendarSlotId: p.calendarSlotId,
            startsAt: p.startsAt,
            endsAt: p.endsAt,
          })),
          defaultMeetingTime: input.defaultMeetingTime,
        }),
      )
      .digest("hex")
      .slice(0, 16),
    placements: plan.placements.map((p) => ({
      ...p,
      adoptedLabel: labels.get(p.termActivityId)!,
    })),
    unplacedMeetings: plan.unplacedMeetings.map((m) => ({
      ...m,
      adoptedLabel: labels.get(m.termActivityId)!,
    })),
  };
}
export async function previewMeetingPlacement(db: RedesignDb, input: Input) {
  return db.$transaction(async (tx) => {
    const term = await getOwnedTermForInstructor(tx, input.instructorId, input.termId);
    return buildPreview(tx, input, term);
  });
}
/** The preview with what its placements do to the Term's date order, for the Term workspace. */
export async function previewMeetingPlacementWithAffects(db: RedesignDb, input: Input) {
  return db.$transaction(async (tx) => {
    const term = await getOwnedTermForInstructor(tx, input.instructorId, input.termId);
    const preview = await buildPreview(tx, input, term);
    const byId = new Map(preview.placements.map((placement) => [placement.termActivityId, placement]));
    const affects = await changedStateAffects(tx, term, (input.now ?? (() => new Date()))(), (state) =>
      withPlannedRevisions(state, new Map([...byId].map(([id, placement]) => [id, (current) => current.detail.behaviorFamily === "meeting"
        ? { ...current, detail: {
          ...current.detail, calendarSlotId: placement.calendarSlotId,
          startsAt: placement.startsAt.toISOString(), endsAt: placement.endsAt?.toISOString() ?? null,
        } }
        : current]))));
    return { ...preview, affects };
  });
}
export async function applyMeetingPlacement(
  db: RedesignDb,
  input: Input & { previewToken: string },
) {
  try {
    return await db.$transaction(
      async (tx) => {
        const term = await getOwnedTermForInstructor(
          tx,
          input.instructorId,
          input.termId,
        );
        if (term.status === "closed")
          throw new DomainInvariantError("Closed Terms are read-only");
        const preview = await buildPreview(tx, input, term);
        if (preview.previewToken !== input.previewToken)
          throw new ConcurrencyConflictError(
            "Meeting placement preview is stale",
          );
        if (preview.missingMeetingTime)
          throw new DomainInvariantError(
            "Supply a meeting time before placing meetings",
          );
        if (!preview.placements.length)
          throw new DomainInvariantError("No meetings can be placed");
        const placedTypes = new Set<string>();
        const targets = await loadRevisionTargets<{
          activityTypeVersionId: string;
          deliveredRevisionId: string | null;
          plannedRevisionId: string | null;
          plannedRevision: Prisma.TermActivityRevisionGetPayload<{ include: typeof revisionInclude }> | null;
        }>(tx, preview.placements.map(placement => placement.termActivityId), { plannedRevision: { include: revisionInclude } });
        const snapshots = preview.placements.map(placement => {
          const row = targets.get(placement.termActivityId);
          if (
            !row ||
            row.deliveredRevisionId ||
            row.plannedRevisionId !== placement.expectedPlannedRevisionId
          )
            throw new ConcurrencyConflictError();
          placedTypes.add(row.activityTypeVersionId);
          const current = row.plannedRevision;
          if (!current?.meetingDetail)
            throw new DomainInvariantError("Meeting has no planned revision");
          return {
            termActivityId: row.id,
            baseActivityVersionId: current.baseActivityVersionId,
            revision: (row.revisions[0]?.revision ?? 0) + 1,
            title: current.title,
            summary: current.summary,
            changeReason: "Placed on the Term calendar",
            createdByInstructorId: input.instructorId,
            detail: {
              ...current.meetingDetail,
              behaviorFamily: "meeting" as const,
              calendarSlotId: placement.calendarSlotId,
              startsAt: placement.startsAt,
              endsAt: placement.endsAt,
            },
            topicActions: current.topicActions,
            milestones: current.milestones,
            inheritedMilestones: current.milestones,
          };
        });
        const revisions = await createRevisionSnapshots(tx, snapshots);
        await advancePlannedRevisions(tx, revisions.map((revision, index) => ({
          termActivityId: revision.termActivityId,
          expectedPlannedRevisionId: preview.placements[index].expectedPlannedRevisionId,
          plannedRevisionId: revision.id,
        })), { requireUndelivered: true });
        let storedMeetingPatternCount = 0;
        if (input.defaultMeetingTime) {
          const patterns = await tx.termMeetingPattern.findMany({
            where: { termId: input.termId },
          });
          const existingTypes = new Set(
            patterns.map((pattern: { activityTypeVersionId: string }) => pattern.activityTypeVersionId),
          );
          const slots = await tx.calendarSlot.findMany({
            where: { termId: input.termId, slotType: "class_day" },
            include: {
              academicCalendarEvent: {
                select: { eventType: true, effectiveWeekday: true },
              },
            },
          });
          // A swap date follows another weekday, so that weekday is the one taught.
          const swaps = await loadTermTeachingDaySwaps(tx, term);
          const daysOfWeek = presetPatternDays(
            slots
              .filter((slot: { slotType: string }) => slot.slotType === "class_day")
              .map((slot: { date: Date }) => dateOnly(slot.date)),
            (date) => {
              const slot = slots.find((s: { date: Date }) => dateOnly(s.date) === date) as
                | { academicCalendarEvent?: { eventType: string; effectiveWeekday: number | null } | null }
                | undefined;
              const event = slot?.academicCalendarEvent;
              return (
                swaps.get(date)?.effectiveWeekday ??
                (event?.eventType === "teaching_day_swap" ? event.effectiveWeekday : null)
              );
            },
          );
          const newPatterns = [...placedTypes].filter(id => !existingTypes.has(id)).map(activityTypeVersionId => ({
            id: presetPatternId(input.termId, activityTypeVersionId),
            termId: input.termId,
            activityTypeVersionId,
            label: null,
            daysOfWeek,
            ...input.defaultMeetingTime!,
            startsOn: term.startDate,
            endsOn: term.endDate,
          }));
          await createInBatches(tx.termMeetingPattern, newPatterns);
          storedMeetingPatternCount = newPatterns.length;
        }
        return {
          storedMeetingPatternCount,
          kind: "applied" as const,
          placedCount: preview.placements.length,
        };
      },
      { timeout: 300_000, maxWait: 30_000 },
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    )
      throw new ConcurrencyConflictError();
    throw error;
  }
}
