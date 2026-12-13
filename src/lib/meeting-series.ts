// Meeting series numbering. A numbered meeting belongs to one series for its
// Activity Type in a Term. The same ordering assigns durable numbers on the
// server (at activation, and for meetings adopted later) and shows tentative
// numbers in the calendar, so the two cannot disagree.

export type SeriesMeetingInput = {
  id: string;
  /** Identifies the series. Stable across versions of the Activity Type. */
  seriesKey: string;
  /** The stored number; null until the Term is activated. */
  seriesNumber: number | null;
  /** Archived meetings are not numbered, and a number they hold stays reserved. */
  archived: boolean;
  /** Effective start instant (ISO), else the slot date as `YYYY-MM-DDT00:00:00.000Z`; null when undated. */
  sortInstant: string | null;
  moduleSequence: number | null;
  /** Position inside the Term Learning Module; not a series number. */
  moduleOrdinal: number | null;
};

export type SeriesNumber = {
  number: number;
  /** True when the number is computed and not stored yet. */
  tentative: boolean;
};

function compareNullable(left: number | null, right: number | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left - right;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Planned sequence: time, then module sequence, module ordinal, and id. */
export function comparePlannedSequence(left: SeriesMeetingInput, right: SeriesMeetingInput): number {
  if (left.sortInstant !== right.sortInstant) {
    if (left.sortInstant === null) return 1;
    if (right.sortInstant === null) return -1;
    const delta = Date.parse(left.sortInstant) - Date.parse(right.sortInstant);
    if (delta !== 0) return delta;
  }
  return compareNullable(left.moduleSequence, right.moduleSequence)
    || compareNullable(left.moduleOrdinal, right.moduleOrdinal)
    || compareText(left.id, right.id);
}

/**
 * The number each meeting has or would receive. Stored numbers are kept as they
 * are. An unnumbered meeting takes the next number after the highest one the
 * series already holds, in planned sequence. Archived unnumbered meetings get none.
 */
export function planSeriesNumbers(meetings: readonly SeriesMeetingInput[]): Map<string, SeriesNumber> {
  const result = new Map<string, SeriesNumber>();
  const bySeries = new Map<string, SeriesMeetingInput[]>();
  for (const meeting of meetings) {
    const group = bySeries.get(meeting.seriesKey);
    if (group) group.push(meeting);
    else bySeries.set(meeting.seriesKey, [meeting]);
  }
  for (const group of bySeries.values()) {
    let highest = 0;
    for (const meeting of group) {
      if (meeting.seriesNumber !== null) {
        result.set(meeting.id, { number: meeting.seriesNumber, tentative: false });
        highest = Math.max(highest, meeting.seriesNumber);
      }
    }
    const pending = group
      .filter((meeting) => meeting.seriesNumber === null && !meeting.archived)
      .sort(comparePlannedSequence);
    for (const meeting of pending) {
      highest += 1;
      result.set(meeting.id, { number: highest, tentative: true });
    }
  }
  return result;
}

export function formatSeriesLabel(typeLabel: string, number: number | null): string {
  return number === null ? typeLabel : `${typeLabel} ${String(number).padStart(2, "0")}`;
}
