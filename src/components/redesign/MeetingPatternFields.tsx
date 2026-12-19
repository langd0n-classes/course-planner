"use client";

import type { Id } from "@/lib/redesign-contract";
import { isValidTimeZone } from "@/lib/time-zone";

import ActionNotice from "./ActionNotice";

export const PATTERN_DAYS = [
  { short: "Mon", full: "monday" },
  { short: "Tue", full: "tuesday" },
  { short: "Wed", full: "wednesday" },
  { short: "Thu", full: "thursday" },
  { short: "Fri", full: "friday" },
  { short: "Sat", full: "saturday" },
  { short: "Sun", full: "sunday" },
] as const;

// `label` is the Activity Type version's own label and is what a pattern stores.
// `choiceLabel` tells several enabled versions of one type apart in the picker.
export type MeetingTypeOption = { activityTypeVersionId: Id; label: string; choiceLabel?: string; endTimeOptional?: boolean };

// `timeZone` is set only where each row keeps its own zone (editing saved windows).
export type MeetingPatternRow = { days: string[]; start: string; end: string; timeZone?: string };
export type MeetingPatternRows = Record<Id, MeetingPatternRow>;

export function emptyPatternRow(): MeetingPatternRow {
  return { days: [], start: "", end: "" };
}

/** A row with any entry: a day or a time. */
export function rowStarted(row: MeetingPatternRow | undefined): boolean {
  return Boolean(row && (row.days.length > 0 || row.start || row.end));
}

/** A started row needs a day, a start time, and a later end time. */
export function rowComplete(row: MeetingPatternRow | undefined, endTimeOptional = false): boolean {
  return Boolean(row && row.days.length > 0 && row.start && (row.end ? row.end > row.start : endTimeOptional));
}

/** Rows with a day and both times become API meeting patterns. */
export function buildMeetingPatterns(
  types: MeetingTypeOption[],
  rows: MeetingPatternRows,
  timeZone: string,
) {
  return types.flatMap((type) => {
    const row = rows[type.activityTypeVersionId];
    if (!rowComplete(row)) return [];
    return [{
      activityTypeVersionId: type.activityTypeVersionId,
      label: type.label,
      daysOfWeek: PATTERN_DAYS.filter((day) => row!.days.includes(day.short)).map((day) => day.full),
      startTimeLocal: row.start,
      endTimeLocal: row.end,
      timeZone,
    }];
  });
}

export function patternsComplete(types: MeetingTypeOption[], rows: MeetingPatternRows) {
  let any = false;
  for (const type of types) {
    const row = rows[type.activityTypeVersionId];
    if (!rowStarted(row)) continue;
    // A partly entered row blocks the form; it is never dropped silently.
    if (!rowComplete(row)) return false;
    any = true;
  }
  return any;
}

export function commonTimeZones(): string[] {
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
    if (supported && supported.length > 0) return supported;
  } catch {
    // Fall through to the short list.
  }
  return ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "UTC"];
}

type Props = {
  types: MeetingTypeOption[];
  rows: MeetingPatternRows;
  timeZone: string;
  onChange: (rows: MeetingPatternRows) => void;
  onTimeZoneChange?: (timeZone: string) => void;
  // Where the zone came from, shown beside the field: "institution default" or "your browser".
  timeZoneSource?: string;
  // Each row edits its own zone, starting from `timeZone`; the shared zone field is hidden.
  perRowTimeZone?: boolean;
  addMeetingTypeHref?: string;
};

export default function MeetingPatternFields({ types, rows, timeZone, onChange, onTimeZoneChange, timeZoneSource, perRowTimeZone, addMeetingTypeHref }: Props) {
  function update(id: Id, patch: Partial<MeetingPatternRow>) {
    onChange({ ...rows, [id]: { ...(rows[id] ?? emptyPatternRow()), ...patch } });
  }

  if (types.length === 0) {
    return (
      <ActionNotice title="No meeting Activity Types available." {...(addMeetingTypeHref
        ? { action: { label: "Add a meeting Activity Type", href: addMeetingTypeHref } }
        : { reason: "Meeting patterns require an enabled meeting Activity Type. Activity Type creation is unavailable here." })} />
    );
  }

  return (
    <div className="mt-2 space-y-3">
      {types.map((type) => {
        const row = rows[type.activityTypeVersionId] ?? emptyPatternRow();
        const invalidRow = rowStarted(row) && !rowComplete(row, type.endTimeOptional);
        return (
          <div key={type.activityTypeVersionId} className="rounded-xl border border-slate-200 p-3" role="group" aria-label={`${type.choiceLabel ?? type.label} meeting pattern`}>
            <p className="text-sm font-medium text-slate-800">{type.choiceLabel ?? type.label}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {PATTERN_DAYS.map((day) => {
                const checked = row.days.includes(day.short);
                return (
                  <label
                    key={day.short}
                    className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-sky-600 ${
                      checked ? "border-sky-300 bg-sky-50 text-sky-800" : "border-slate-300 bg-white text-slate-700"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      aria-label={`${type.choiceLabel ?? type.label} ${day.short}`}
                      checked={checked}
                      onChange={() =>
                        update(type.activityTypeVersionId, {
                          days: checked ? row.days.filter((value) => value !== day.short) : [...row.days, day.short],
                        })
                      }
                    />
                    {day.short}
                  </label>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-3">
              <label className="text-sm text-slate-700">
                <span className="mr-2">Start time</span>
                <input aria-label={`${type.choiceLabel ?? type.label} start time`} type="time" value={row.start} onChange={(e) => update(type.activityTypeVersionId, { start: e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1" />
              </label>
              <label className="text-sm text-slate-700">
                <span className="mr-2">{type.endTimeOptional ? "End time (optional)" : "End time"}</span>
                <input aria-label={`${type.choiceLabel ?? type.label} end time`} type="time" value={row.end} onChange={(e) => update(type.activityTypeVersionId, { end: e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1" />
              </label>
            </div>
            {perRowTimeZone ? (
              <div className="mt-2">
                <label className="text-sm text-slate-700">
                  <span className="mr-2">Time zone</span>
                  <input
                    aria-label={`${type.choiceLabel ?? type.label} time zone`}
                    list="meeting-time-zones"
                    value={row.timeZone ?? timeZone}
                    onChange={(e) => update(type.activityTypeVersionId, { timeZone: e.target.value })}
                    placeholder="America/New_York"
                    className="rounded-lg border border-slate-300 px-2 py-1"
                  />
                </label>
                {!(row.timeZone ?? timeZone).trim() || !isValidTimeZone((row.timeZone ?? timeZone).trim()) ? (
                  <p className="mt-1 text-xs text-rose-700" role="alert">Enter an IANA time zone such as America/New_York.</p>
                ) : null}
              </div>
            ) : null}
            {invalidRow ? (
              <p className="mt-1 text-xs text-rose-700" role="alert">
                {row.days.length === 0
                  ? "Choose at least one day for these times, or clear this row."
                  : type.endTimeOptional
                    ? "Enter a start time. If you enter an end time, make it later than the start."
                    : "Enter a start time and a later end time."}
              </p>
            ) : null}
            {rowStarted(row) ? (
              <button type="button" className="mt-1 text-xs text-slate-600 underline" aria-label={`Clear ${type.choiceLabel ?? type.label} meeting pattern`} onClick={() => onChange({ ...rows, [type.activityTypeVersionId]: { ...emptyPatternRow(), timeZone: row.timeZone } })}>
                Clear row
              </button>
            ) : null}
          </div>
        );
      })}
      {perRowTimeZone ? (
        <datalist id="meeting-time-zones">
          {commonTimeZones().map((zone) => <option key={zone} value={zone} />)}
        </datalist>
      ) : <div>
        <label className="text-sm text-slate-700">
          <span className="mr-2 font-medium">Meeting time zone</span>
          <input
            aria-label="Meeting time zone"
            list="meeting-time-zones"
            value={timeZone}
            onChange={(event) => onTimeZoneChange?.(event.target.value)}
            readOnly={!onTimeZoneChange}
            placeholder="America/New_York"
            className="rounded-lg border border-slate-300 px-2 py-1"
          />
        </label>
        <datalist id="meeting-time-zones">
          {commonTimeZones().map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
        <p className="mt-1 text-xs text-slate-500">
          Meeting times are saved in {timeZone.trim() || "no time zone yet"}
          {timeZoneSource ? ` (${timeZoneSource})` : ""}.
        </p>
        {!timeZone.trim() || !isValidTimeZone(timeZone.trim()) ? (
          <p className="mt-1 text-xs text-rose-700" role="alert">Enter an IANA time zone such as America/New_York.</p>
        ) : null}
      </div>}
    </div>
  );
}
