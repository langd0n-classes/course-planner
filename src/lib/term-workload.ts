import type { EffortRange } from "@/lib/effort";
import {
  addDays,
  clipWorkWindows,
  weekdayIndex,
  type CalendarCancelledOccurrence,
  type CalendarHoliday,
  type CalendarMeeting,
  type CalendarWorkWindow,
  type CalendarWorkWithoutWindow,
  type TermCalendarModel,
} from "./term-calendar";

type DateRange = { start: string; end: string };

export type OutsideTermEffort = { window: CalendarWorkWindow; share: EffortRange };

export type TermWeekWorkload = {
  weekStart: string;
  inClassMinutes: number;
  meetingsWithoutDuration: CalendarMeeting[];
  workEffort: EffortRange;
  total: EffortRange;
  openItems: { window: CalendarWorkWindow; share: EffortRange | null }[];
  hasOverlap: boolean;
  overlappingItems: CalendarWorkWindow[];
  notSized: CalendarWorkWindow[];
  notDated: CalendarWorkWithoutWindow[];
  holidays: CalendarHoliday[];
  cancelledDays: (CalendarMeeting | CalendarCancelledOccurrence)[];
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

function inclusiveDays(start: string, end: string): number {
  return (Date.parse(end) - Date.parse(start)) / DAY_MS + 1;
}

function roundedRange(minMinutes: number, maxMinutes: number): EffortRange {
  return { minMinutes: Math.round(minMinutes), maxMinutes: Math.round(maxMinutes) };
}

function buildWeek(model: TermCalendarModel, weekStart: string, range: DateRange): TermWeekWorkload {
  const meetingsWithoutDuration: CalendarMeeting[] = [];
  const holidays: CalendarHoliday[] = [];
  const cancelledDays: TermWeekWorkload["cancelledDays"] = [];
  let inClassMinutes = 0;
  for (let date = range.start; date <= range.end; date = addDays(date, 1)) {
    for (const entry of model.entriesByDate.get(date) ?? []) {
      if (entry.kind === "holiday") {
        holidays.push(entry);
      } else if (entry.kind === "cancelled_occurrence" || (entry.kind === "meeting" && entry.state === "cancelled")) {
        cancelledDays.push(entry);
      } else if (entry.kind === "meeting") {
        const duration = entry.startsAt && entry.endsAt
          ? (Date.parse(entry.endsAt) - Date.parse(entry.startsAt)) / MINUTE_MS
          : NaN;
        if (Number.isFinite(duration) && duration > 0) inClassMinutes += duration;
        else meetingsWithoutDuration.push(entry);
      }
    }
  }

  const clipped = clipWorkWindows(model.workWindows, range);
  const overlappingItems = clipped.filter((window, index) => clipped.some((other, otherIndex) =>
    otherIndex !== index && other.visibleStart <= window.visibleEnd && window.visibleStart <= other.visibleEnd));
  let low = 0;
  let high = 0;
  const openItems = clipped.map((window) => {
    if (!window.effort) return { window, share: null };
    const fraction = inclusiveDays(window.visibleStart, window.visibleEnd) / inclusiveDays(window.start.date, window.end.date);
    const min = window.effort.minMinutes * fraction;
    const max = window.effort.maxMinutes * fraction;
    low += min;
    high += max;
    return { window, share: roundedRange(min, max) };
  });

  return {
    weekStart,
    inClassMinutes: Math.round(inClassMinutes),
    meetingsWithoutDuration,
    workEffort: roundedRange(low, high),
    total: roundedRange(inClassMinutes + low, inClassMinutes + high),
    openItems,
    hasOverlap: overlappingItems.length > 0,
    overlappingItems,
    notSized: clipped.filter((window) => !window.effort),
    notDated: model.workWithoutWindow.filter(({ dates }) => dates.some((date) => date >= range.start && date <= range.end)),
    holidays,
    cancelledDays,
  };
}

export function buildTermWorkload(model: TermCalendarModel, term: DateRange) {
  const weeks: TermWeekWorkload[] = [];
  for (let monday = addDays(term.start, -weekdayIndex(term.start)); monday <= term.end; monday = addDays(monday, 7)) {
    const sunday = addDays(monday, 6);
    weeks.push(buildWeek(model, monday, {
      start: monday < term.start ? term.start : monday,
      end: sunday > term.end ? term.end : sunday,
    }));
  }
  const termWindows = clipWorkWindows(model.workWindows, term);
  const daysInTerm = new Map(termWindows.map(({ activity, visibleStart, visibleEnd }) =>
    [activity.id, inclusiveDays(visibleStart, visibleEnd)]));
  const outsideItems = model.workWindows.flatMap((window): OutsideTermEffort[] => {
    if (!window.effort) return [];
    const windowDays = inclusiveDays(window.start.date, window.end.date);
    const outsideDays = windowDays - (daysInTerm.get(window.activity.id) ?? 0);
    if (!outsideDays) return [];
    const fraction = outsideDays / windowDays;
    return [{ window, share: roundedRange(window.effort.minMinutes * fraction, window.effort.maxMinutes * fraction) }];
  });
  return { weeks, outsideItems, undatedItems: model.workWithoutWindow.filter(({ dates }) => !dates.length) };
}
