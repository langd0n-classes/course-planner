/* eslint-disable @typescript-eslint/no-explicit-any -- structural Prisma test doubles */
import { describe, expect, it } from "vitest";
import { ConcurrencyConflictError } from "./errors";
import { assignTermMeetingNumbers, attachTermMeetingSeries } from "./meeting-series-service";

type Row = {
  id: string; termId: string; courseId: string; ordinal: number | null; createdAt: Date;
  meetingSeriesId: string | null; seriesNumber: number | null; archivedAt: Date | null;
  family: "meeting" | "coursework"; typeId: string; moduleSequence: number | null;
  startsAt: Date | null; delivered?: Date | null;
};

function row(id: string, overrides: Partial<Row> = {}): Row {
  return {
    id, termId: "term-1", courseId: "course-1", ordinal: null, createdAt: new Date("2026-01-01T00:00:00Z"),
    meetingSeriesId: null, seriesNumber: null, archivedAt: null, family: "meeting", typeId: "type-lecture",
    moduleSequence: null, startsAt: null, ...overrides,
  };
}

/** An in-memory stand-in for the three delegates the service uses. */
function fakeTx(rows: Row[], options: { refuseNumberUpdate?: boolean } = {}) {
  const series: Array<{ id: string; termId: string; activityTypeId: string; key: string; nextNumber: number }> = [];
  const log: string[] = [];
  const revision = (r: Row) => ({ meetingDetail: { startsAt: r.startsAt, calendarSlot: null } });
  const shaped = (r: Row) => ({
    ...r, activityTypeVersion: { activityTypeId: r.typeId },
    termLearningModule: r.moduleSequence === null ? null : { sequence: r.moduleSequence },
    plannedRevision: revision(r), deliveredRevision: r.delivered ? revision({ ...r, startsAt: r.delivered }) : null,
  });
  return {
    series, log,
    termActivity: {
      findMany: async ({ where }: any) => rows
        .filter((r) => r.termId === where.termId)
        .filter((r) => !where.activityTypeVersion || r.family === "meeting")
        .filter((r) => where.meetingSeriesId === undefined || r.meetingSeriesId === where.meetingSeriesId)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(shaped),
      updateMany: async ({ where, data }: any) => {
        const targets = rows.filter(r => where.id.in.includes(r.id) && r.meetingSeriesId === null);
        for (const target of targets) {
          Object.assign(target, data);
          log.push(`${target.id}:${JSON.stringify(data)}`);
        }
        return { count: targets.length };
      },
    },
    $executeRaw: async ({ values }: { values: (string | number)[] }) => {
      let count = 0;
      for (let i = 1; i < values.length; i += 2) {
        const target = rows.find(r => r.id === values[i] && r.seriesNumber === null);
        if (!target || options.refuseNumberUpdate) continue;
        target.seriesNumber = values[i + 1] as number;
        log.push(`${target.id}:${JSON.stringify({ seriesNumber: target.seriesNumber })}`);
        count += 1;
      }
      return count;
    },
    termMeetingSeries: {
      upsert: async ({ where, create }: any) => {
        const key = where.termId_activityTypeId_key;
        let found = series.find((s) => s.termId === key.termId && s.activityTypeId === key.activityTypeId && s.key === key.key);
        if (!found) { found = { id: `series-${series.length + 1}`, nextNumber: 1, ...create }; series.push(found!); }
        return found;
      },
      update: async ({ where, data }: any) => {
        const found = series.find((s) => s.id === where.id)!;
        if (typeof data.nextNumber === "number") found.nextNumber = data.nextNumber;
        return found;
      },
    },
  };
}

const numberOf = (rows: Row[], id: string) => rows.find((r) => r.id === id)!.seriesNumber;
const at = (day: number) => new Date(Date.UTC(2026, 1, day, 15));

describe("assignTermMeetingNumbers", () => {
  it("assigns durable numbers in planned sequence and leaves coursework alone", async () => {
    const rows = [
      row("c", { startsAt: at(10) }), row("a", { startsAt: at(3) }), row("b", { startsAt: at(5) }),
      row("project", { family: "coursework", startsAt: at(4) }),
    ];
    const tx = fakeTx(rows);
    expect(await assignTermMeetingNumbers(tx as any, "term-1")).toEqual({ assigned: 3 });
    expect(["a", "b", "c"].map((id) => numberOf(rows, id))).toEqual([1, 2, 3]);
    expect(rows.find((r) => r.id === "project")).toMatchObject({ meetingSeriesId: null, seriesNumber: null });
    expect(tx.series).toHaveLength(1);
    expect(tx.series[0]!.nextNumber).toBe(4);
    expect(new Set(rows.filter((r) => r.family === "meeting").map((r) => r.meetingSeriesId)).size).toBe(1);
  });

  it("numbers a cancelled meeting and keeps archived ones unnumbered", async () => {
    const rows = [row("a", { startsAt: at(3) }), row("gone", { startsAt: at(4), archivedAt: new Date() }), row("b", { startsAt: at(5) })];
    await assignTermMeetingNumbers(fakeTx(rows) as any, "term-1");
    expect([numberOf(rows, "a"), numberOf(rows, "gone"), numberOf(rows, "b")]).toEqual([1, null, 2]);
  });

  it("keeps lecture, lab, and discussion series independent", async () => {
    const rows = [
      row("l1", { startsAt: at(3) }), row("b1", { typeId: "type-lab", startsAt: at(3) }),
      row("l2", { startsAt: at(5) }), row("d1", { typeId: "type-discussion", startsAt: at(6) }), row("b2", { typeId: "type-lab", startsAt: at(7) }),
    ];
    const tx = fakeTx(rows);
    await assignTermMeetingNumbers(tx as any, "term-1");
    expect(rows.map((r) => `${r.id}=${r.seriesNumber}`)).toEqual(["l1=1", "b1=1", "l2=2", "d1=1", "b2=2"]);
    expect(tx.series.map((s) => s.activityTypeId).sort()).toEqual(["type-discussion", "type-lab", "type-lecture"]);
  });

  it("is a no-op when run again, and adds only the new meeting after existing numbers", async () => {
    const rows = [row("a", { startsAt: at(3) }), row("b", { startsAt: at(5) })];
    const tx = fakeTx(rows);
    await assignTermMeetingNumbers(tx as any, "term-1");
    const writes = tx.log.length;
    expect(await assignTermMeetingNumbers(tx as any, "term-1")).toEqual({ assigned: 0 });
    expect(tx.log).toHaveLength(writes);
    // A meeting adopted later sorts earlier by date but cannot take a number a meeting already holds.
    rows.push(row("late", { startsAt: at(1) }));
    expect(await assignTermMeetingNumbers(tx as any, "term-1")).toEqual({ assigned: 1 });
    expect([numberOf(rows, "a"), numberOf(rows, "b"), numberOf(rows, "late")]).toEqual([1, 2, 3]);
    expect(tx.series[0]!.nextNumber).toBe(4);
  });

  it("keeps a number when the meeting is later moved, delivered, or reassigned to another module", async () => {
    const rows = [row("a", { startsAt: at(3), moduleSequence: 1 }), row("b", { startsAt: at(5), moduleSequence: 1 })];
    const tx = fakeTx(rows);
    await assignTermMeetingNumbers(tx as any, "term-1");
    Object.assign(rows[0]!, { startsAt: at(20), delivered: at(21), moduleSequence: 4, ordinal: 9 });
    await assignTermMeetingNumbers(tx as any, "term-1");
    expect([numberOf(rows, "a"), numberOf(rows, "b")]).toEqual([1, 2]);
  });

  it("continues after the highest stored number when an older Term is only partly numbered", async () => {
    const rows = [
      row("old-1", { meetingSeriesId: "series-1", seriesNumber: 1, startsAt: at(3) }),
      row("old-2", { meetingSeriesId: "series-1", seriesNumber: 2, startsAt: at(5) }),
      row("new", { startsAt: at(2) }),
    ];
    const tx = fakeTx(rows);
    tx.series.push({ id: "series-1", termId: "term-1", activityTypeId: "type-lecture", key: "default", nextNumber: 3 });
    await assignTermMeetingNumbers(tx as any, "term-1");
    expect([numberOf(rows, "old-1"), numberOf(rows, "old-2"), numberOf(rows, "new")]).toEqual([1, 2, 3]);
  });

  it("reports a conflict when another caller numbered the meeting first", async () => {
    const rows = [row("a", { startsAt: at(3) })];
    await expect(assignTermMeetingNumbers(fakeTx(rows, { refuseNumberUpdate: true }) as any, "term-1"))
      .rejects.toBeInstanceOf(ConcurrencyConflictError);
  });
});

describe("attachTermMeetingSeries", () => {
  it("gives each meeting a series without numbering it", async () => {
    const rows = [row("a", { startsAt: at(3) }), row("b", { typeId: "type-lab", startsAt: at(4) })];
    const tx = fakeTx(rows);
    await attachTermMeetingSeries(tx as any, "term-1");
    expect(rows.map((r) => r.seriesNumber)).toEqual([null, null]);
    expect(rows.every((r) => r.meetingSeriesId)).toBe(true);
    expect(rows[0]!.meetingSeriesId).not.toBe(rows[1]!.meetingSeriesId);
  });
});
