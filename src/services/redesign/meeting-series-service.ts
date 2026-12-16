import { Prisma } from "@prisma/client";
import { batches } from "./db-batches";
import { effectiveRevision } from "@/lib/term-revision-rules";
import { planSeriesNumbers, type SeriesMeetingInput } from "@/lib/meeting-series";
import { ConcurrencyConflictError } from "./errors";
import type { RedesignTx } from "./types";

const DEFAULT_SERIES_KEY = "default";

type MeetingRow = {
  id: string;
  courseId: string;
  meetingSeriesId: string | null;
  seriesNumber: number | null;
  archivedAt: Date | null;
  ordinal: number | null;
  createdAt: Date;
  activityTypeVersion: { activityTypeId: string };
  termLearningModule: { sequence: number } | null;
  plannedRevision: RevisionRow | null;
  deliveredRevision: RevisionRow | null;
};

type RevisionRow = {
  meetingDetail: { startsAt: Date | null; calendarSlot: { date: Date } | null } | null;
};

const meetingInclude = {
  activityTypeVersion: { select: { activityTypeId: true } },
  termLearningModule: { select: { sequence: true } },
  plannedRevision: { include: { meetingDetail: { include: { calendarSlot: { select: { date: true } } } } } },
  deliveredRevision: { include: { meetingDetail: { include: { calendarSlot: { select: { date: true } } } } } },
} as const;

const meetingWhere = { activityTypeVersion: { activityType: { behaviorFamily: "meeting" } } } as const;

function sortInstant(row: MeetingRow): string | null {
  const detail = effectiveRevision({ planned: row.plannedRevision, delivered: row.deliveredRevision })?.meetingDetail;
  if (detail?.startsAt) return detail.startsAt.toISOString();
  if (detail?.calendarSlot?.date) return `${detail.calendarSlot.date.toISOString().slice(0, 10)}T00:00:00.000Z`;
  return null;
}

function toInput(row: MeetingRow): SeriesMeetingInput {
  return {
    id: row.id,
    seriesKey: row.meetingSeriesId ?? "",
    seriesNumber: row.seriesNumber,
    archived: row.archivedAt !== null,
    sortInstant: sortInstant(row),
    moduleSequence: row.termLearningModule?.sequence ?? null,
    moduleOrdinal: row.ordinal,
  };
}

/**
 * Gives every meeting in the Term a series: one per Activity Type, shared by all
 * versions of the type. Safe to repeat and to run concurrently: a series is
 * created once per (Term, type, key), and a meeting that already has one is left alone.
 */
async function attachMeetingSeries(tx: RedesignTx, termId: string): Promise<string[]> {
  const rows = (await tx.termActivity.findMany({
    where: { termId, ...meetingWhere },
    include: meetingInclude,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })) as MeetingRow[];
  const seriesByType = new Map<string, string>();
  for (const row of rows) {
    if (row.meetingSeriesId) seriesByType.set(row.activityTypeVersion.activityTypeId, row.meetingSeriesId);
  }
  const attachments = new Map<string, string[]>();
  for (const row of rows) {
    if (row.meetingSeriesId) continue;
    const activityTypeId = row.activityTypeVersion.activityTypeId;
    let seriesId = seriesByType.get(activityTypeId);
    if (!seriesId) {
      const series = await tx.termMeetingSeries.upsert({
        where: { termId_activityTypeId_key: { termId, activityTypeId, key: DEFAULT_SERIES_KEY } },
        create: { termId, courseId: row.courseId, activityTypeId, key: DEFAULT_SERIES_KEY },
        update: {},
      });
      seriesId = series.id as string;
      seriesByType.set(activityTypeId, seriesId);
    }
    const ids = attachments.get(seriesId) ?? [];
    ids.push(row.id);
    attachments.set(seriesId, ids);
  }
  for (const [seriesId, ids] of attachments) {
    for (const batch of batches(ids)) {
      await tx.termActivity.updateMany({
        where: { id: { in: batch }, meetingSeriesId: null },
        data: { meetingSeriesId: seriesId },
      });
    }
  }
  return [...new Set(seriesByType.values())].sort();
}

/**
 * Assigns a durable number to each unnumbered meeting in the Term, in planned
 * sequence, continuing after the highest number the series already holds.
 * Cancelled meetings are numbered like any other. A meeting that has a number
 * keeps it, so a repeat call changes nothing. The series row is locked first;
 * two callers wait for each other and the second sees the first one's numbers.
 * Call it inside the transaction that changes the Term.
 */
export async function assignTermMeetingNumbers(tx: RedesignTx, termId: string): Promise<{ assigned: number }> {
  const seriesIds = await attachMeetingSeries(tx, termId);
  let assigned = 0;
  for (const seriesId of seriesIds) {
    // A zero increment is a real UPDATE, so it takes the row lock.
    await tx.termMeetingSeries.update({ where: { id: seriesId }, data: { nextNumber: { increment: 0 } } });
    const rows = (await tx.termActivity.findMany({
      where: { termId, meetingSeriesId: seriesId },
      include: meetingInclude,
    })) as MeetingRow[];
    const plan = planSeriesNumbers(rows.map(toInput));
    let highest = 0;
    for (const entry of plan.values()) highest = Math.max(highest, entry.number);
    const changes = rows.flatMap(row => {
      const entry = plan.get(row.id);
      return entry?.tentative ? [{ id: row.id, number: entry.number }] : [];
    });
    for (const batch of batches(changes)) {
      const values = Prisma.join(batch.map(row => Prisma.sql`(${row.id}::uuid, ${row.number}::integer)`));
      const count = await tx.$executeRaw(Prisma.sql`
        UPDATE term_activities AS target
        SET series_number = source.number, updated_at = ${new Date().toISOString()}::timestamptz AT TIME ZONE 'UTC'
        FROM (VALUES ${values}) AS source(id, number)
        WHERE target.id = source.id AND target.series_number IS NULL
      `);
      if (count !== batch.length) {
        throw new ConcurrencyConflictError("Meeting numbers changed while this edit was in progress");
      }
      assigned += count;
    }
    await tx.termMeetingSeries.update({ where: { id: seriesId }, data: { nextNumber: highest + 1 } });
  }
  return { assigned };
}

/** Series only, no numbers. Used while the Term is still being planned. */
export async function attachTermMeetingSeries(tx: RedesignTx, termId: string): Promise<void> {
  await attachMeetingSeries(tx, termId);
}
