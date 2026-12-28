/** Shared styling for the Today delivery corrections. Each action is a button, grouped by task. */
export const CORRECTION_BUTTON =
  "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
export const CORRECTION_GROUP = "rounded-xl border border-slate-200 p-3";
export const CORRECTION_LEGEND = "px-1 text-sm font-medium text-slate-900";
export const CORRECTION_FIELD = "mt-1 block max-w-full rounded border border-slate-300 p-1 sm:ml-2 sm:mt-0 sm:inline-block";

import type { CalendarMeeting } from "@/lib/term-calendar";
import type { Id, TermActivityDto, TermActivityRevisionDto } from "@/lib/redesign-contract";

/** A meeting the instructor can pick to correct. */
export type CorrectionMeeting = {
  activity: TermActivityDto;
  revision: TermActivityRevisionDto;
  /** ISO calendar date in the meeting's zone; null when the calendar is not available. */
  date: string | null;
  state: CalendarMeeting["state"] | null;
  /** A series label with the date, such as "Lecture 5 · 2026-02-10". */
  label: string;
  startsAt: string | null;
};

export type CorrectionId = Id;
