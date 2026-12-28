"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { redesignApi } from "@/lib/redesign-api-client";
import { isValidTimeZone } from "@/lib/time-zone";
import type { ActivityTypeVersionDto, Id, TermCalendarPreviewResponse, TermDto, TermMeetingPatternDto } from "@/lib/redesign-contract";
import { meetingTypeOptions } from "./CourseWorkspacePage";
import MeetingPatternFields, {
  PATTERN_DAYS,
  emptyPatternRow,
  rowComplete,
  rowStarted,
  type MeetingPatternRow,
  type MeetingPatternRows,
  type MeetingTypeOption,
} from "./MeetingPatternFields";
import ScheduleEffectList from "./ScheduleEffectList";
import TermAffectsSection from "./TermAffectsSection";

type Props = { term: TermDto; onApplied: () => void | Promise<void>; onReload?: () => void | Promise<void> };
type Pattern = {
  activityTypeVersionId: Id;
  label: string | null;
  daysOfWeek: string[];
  startTimeLocal: string;
  endTimeLocal: string | null;
  timeZone: string;
  startsOn: string;
  endsOn: string;
};

// A holiday or finals day on a usual meeting date is informational; the other conflicts block apply.
const INFORMATIONAL_CONFLICT = "meeting_day_blocked";
const buttonClass = "w-full rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800 disabled:opacity-50 sm:w-auto";
const secondaryButtonClass = "w-full rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 sm:w-auto";

function matchingWeekdays(days: string[]) {
  const weekdays = new Set(days.map((day) => day.toLowerCase()));
  return PATTERN_DAYS.filter((day) => weekdays.has(day.full) || weekdays.has(day.short.toLowerCase()));
}

function rowFromPattern(pattern: TermMeetingPatternDto): MeetingPatternRow {
  return {
    days: matchingWeekdays(pattern.daysOfWeek).map((day) => day.short),
    start: pattern.startTimeLocal,
    end: pattern.endTimeLocal ?? "",
    timeZone: pattern.timeZone,
  };
}

function samePattern(stored: TermMeetingPatternDto, next: Pattern) {
  return stored.startTimeLocal === next.startTimeLocal
    && (stored.endTimeLocal ?? "") === (next.endTimeLocal ?? "")
    && stored.timeZone === next.timeZone
    && matchingWeekdays(stored.daysOfWeek).map((day) => day.full).join() === next.daysOfWeek.join();
}

function fromStored(pattern: TermMeetingPatternDto): Pattern {
  return {
    activityTypeVersionId: pattern.activityTypeVersionId,
    label: pattern.label,
    daysOfWeek: pattern.daysOfWeek.map((day) => day.toLowerCase()),
    startTimeLocal: pattern.startTimeLocal,
    endTimeLocal: pattern.endTimeLocal,
    timeZone: pattern.timeZone,
    startsOn: pattern.startsOn,
    endsOn: pattern.endsOn,
  };
}

function describePattern(pattern: { daysOfWeek: string[]; startTimeLocal: string; endTimeLocal: string | null; timeZone: string }) {
  const days = matchingWeekdays(pattern.daysOfWeek).map((day) => day.short).join(", ");
  return `${days} ${pattern.startTimeLocal}${pattern.endTimeLocal ? `–${pattern.endTimeLocal}` : ""} (${pattern.timeZone})`;
}

// One editor row: a saved window (keyed by its pattern ID) or a meeting type with no window yet.
type Entry = { key: string; versionId: Id; option: MeetingTypeOption; stored: TermMeetingPatternDto | null };

export default function EditCalendarPanel({ term, onApplied, onReload }: Props) {
  const stored = useMemo(() => term.meetingPatterns ?? [], [term.meetingPatterns]);
  const defaultZone = stored[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [offered, setOffered] = useState<MeetingTypeOption[]>([]);
  const [preview, setPreview] = useState<{ response: TermCalendarPreviewResponse; key: string } | null>(null);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const [types, enabled] = await Promise.all([redesignApi.listActivityTypes(), redesignApi.listCourseActivityTypeVersions(term.courseId)]);
      const versions = await Promise.all(types.map((type) => redesignApi.listActivityTypeVersions(type.id)));
      const byType = new Map<Id, ActivityTypeVersionDto[]>(types.map((type, index) => [type.id, versions[index]]));
      return meetingTypeOptions(types, byType, new Set(enabled.map((row) => row.activityTypeVersionId)));
    })()
      .then((options) => { if (active) setOffered(options); })
      .catch(() => { /* The stored patterns' types stay editable. */ });
    return () => { active = false; };
  }, [term.courseId]);

  const entries = useMemo<Entry[]>(() => {
    const optionFor = new Map(offered.map((option) => [option.activityTypeVersionId, option]));
    const windows = new Map<Id, number>();
    for (const pattern of stored) windows.set(pattern.activityTypeVersionId, (windows.get(pattern.activityTypeVersionId) ?? 0) + 1);
    const rowsOut: Entry[] = [...stored]
      .sort((left, right) => left.startsOn.localeCompare(right.startsOn) || left.id.localeCompare(right.id))
      .map((pattern) => {
        const known = optionFor.get(pattern.activityTypeVersionId);
        const base = known?.choiceLabel ?? known?.label ?? pattern.label ?? "Meeting";
        const choiceLabel = (windows.get(pattern.activityTypeVersionId) ?? 0) > 1 ? `${base} (${pattern.startsOn} to ${pattern.endsOn})` : known?.choiceLabel;
        return {
          key: `pattern:${pattern.id}`,
          versionId: pattern.activityTypeVersionId,
          option: { activityTypeVersionId: `pattern:${pattern.id}`, label: known?.label ?? pattern.label ?? "Meeting", choiceLabel, endTimeOptional: pattern.endTimeLocal === null },
          stored: pattern,
        };
      });
    for (const option of offered) {
      if (windows.has(option.activityTypeVersionId)) continue;
      rowsOut.push({ key: `new:${option.activityTypeVersionId}`, versionId: option.activityTypeVersionId, option: { ...option, activityTypeVersionId: `new:${option.activityTypeVersionId}` }, stored: null });
    }
    return rowsOut;
  }, [offered, stored]);

  const initialRows = useMemo<MeetingPatternRows>(
    () => Object.fromEntries(entries.filter((entry) => entry.stored).map((entry) => [entry.key, rowFromPattern(entry.stored!)])),
    [entries],
  );
  const [edited, setEdited] = useState<MeetingPatternRows>({});
  const rows = useMemo<MeetingPatternRows>(() => ({ ...initialRows, ...edited }), [initialRows, edited]);
  const types = useMemo(() => entries.map((entry) => entry.option), [entries]);

  const defaultStart = term.calendarSource?.instructionalStart ?? term.startDate;
  const defaultEnd = term.calendarSource?.instructionalEnd ?? term.endDate;

  // A version with any edited window is submitted whole, with its untouched windows as saved,
  // because the apply contract replaces patterns by meeting-type version.
  const { patterns, invalid, removed, changes } = useMemo(() => {
    const bad: string[] = [];
    const gone: string[] = [];
    const built = new Map<string, Pattern>();
    const editedKeys = new Set<string>();
    for (const entry of entries) {
      const row = rows[entry.key] ?? emptyPatternRow();
      const label = entry.option.choiceLabel ?? entry.option.label;
      if (entry.stored && !rowStarted(row)) { gone.push(label); continue; }
      if (!rowStarted(row)) continue;
      const initial = initialRows[entry.key];
      const unchanged = initial && JSON.stringify(initial) === JSON.stringify(row);
      if (unchanged) continue;
      const zone = (row.timeZone ?? defaultZone).trim();
      if (!rowComplete(row, entry.option.endTimeOptional) || zone === "" || !isValidTimeZone(zone)) { bad.push(label); continue; }
      const next: Pattern = {
        activityTypeVersionId: entry.versionId,
        label: entry.stored?.label ?? entry.option.label,
        daysOfWeek: PATTERN_DAYS.filter((day) => row.days.includes(day.short)).map((day) => day.full),
        startTimeLocal: row.start,
        endTimeLocal: row.end || null,
        timeZone: zone,
        startsOn: entry.stored?.startsOn ?? defaultStart,
        endsOn: entry.stored?.endsOn ?? defaultEnd,
      };
      if (!entry.stored || !samePattern(entry.stored, next)) { built.set(entry.key, next); editedKeys.add(entry.key); }
    }
    const versions = new Set(entries.filter((entry) => editedKeys.has(entry.key)).map((entry) => entry.versionId));
    const out: Pattern[] = [];
    const diff: Array<{ label: string; before: string | null; after: string }> = [];
    for (const entry of entries) {
      if (!versions.has(entry.versionId)) continue;
      const next = built.get(entry.key);
      if (next) {
        out.push(next);
        diff.push({ label: entry.option.choiceLabel ?? entry.option.label, before: entry.stored ? describePattern(entry.stored) : null, after: describePattern(next) });
      } else if (entry.stored) out.push(fromStored(entry.stored));
    }
    return { patterns: out, invalid: bad, removed: gone, changes: diff };
  }, [entries, rows, initialRows, defaultZone, defaultStart, defaultEnd]);

  const key = JSON.stringify(patterns);
  const valid = invalid.length === 0 && removed.length === 0;
  const canPreview = !busy && changes.length > 0 && valid && !outdated;
  // An incomplete or emptied row leaves the serialized patterns unchanged, so validity gates the preview too.
  const current = preview && valid && preview.key === key ? preview.response : null;
  const stale = preview !== null && (!valid || preview.key !== key);
  const dirty = Object.keys(edited).length > 0;
  const blocking = current ? current.conflicts.filter((conflict) => conflict.code !== INFORMATIONAL_CONFLICT) : [];
  const skipped = current ? current.conflicts.filter((conflict) => conflict.code === INFORMATIONAL_CONFLICT) : [];
  const canApply = !busy && current !== null && blocking.length === 0 && !refused;

  async function runPreview(event?: FormEvent) {
    event?.preventDefault();
    if (!canPreview) return;
    setBusy(true);
    setError(null);
    setRefused(false);
    try {
      const response = await redesignApi.previewTermCalendar(term.id, patterns, stored.map((pattern) => pattern.id));
      setPreview({ response, key });
    } catch (caught) {
      setPreview(null);
      const status = typeof caught === "object" && caught !== null && "status" in caught ? caught.status : null;
      if (status === 409) {
        setOutdated(true);
        setError("The saved meeting windows changed since this editor loaded them, so this draft is out of date.");
      } else setError(caught instanceof Error ? caught.message : "Unable to preview the calendar.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!canApply || !current) return;
    setBusy(true);
    setError(null);
    try {
      await redesignApi.applyTermCalendar(term.id, {
        previewToken: current.previewToken,
        expectedCurrentCalendarSlotCount: current.expectedCurrentCalendarSlotCount,
        meetingPatterns: patterns,
      });
      setPreview(null);
      await onApplied();
    } catch (caught) {
      setRefused(true);
      const message = caught instanceof Error ? caught.message : "";
      const status = typeof caught === "object" && caught !== null && "status" in caught ? caught.status : null;
      setError(
        status === 409 && message.startsWith("Cannot remove calendar date")
          ? `${message} Preview again after changing the pattern.`
          : status === 409
            ? "The Term changed since this preview. Preview again."
            : message || "Unable to apply the calendar changes.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function reload() {
    setBusy(true);
    try {
      await onReload?.();
      setEdited({});
      setPreview(null);
      setRefused(false);
      setOutdated(false);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to reload the saved meeting windows.");
    } finally {
      setBusy(false);
    }
  }

  function edit(next: MeetingPatternRows) { setEdited(next); setError(null); }

  const classDays = current?.calendarSlotCandidates.filter((candidate) => candidate.slotType === "class_day").length ?? 0;

  return (
    <section aria-labelledby="edit-calendar-heading" className="mt-4 space-y-4 border-t border-slate-200 pt-4" aria-busy={busy}>
      <h2 id="edit-calendar-heading" className="text-lg font-semibold text-slate-900">Edit calendar</h2>
      <p className="text-sm text-slate-600">
        Set the days and times each meeting type repeats. This Term keeps its pinned university term, its recorded delivery and its calendar exceptions.
      </p>
      <form aria-label="Edit calendar" onSubmit={runPreview} className="space-y-3">
        <MeetingPatternFields
          types={types}
          rows={rows}
          timeZone={defaultZone}
          onChange={edit}
          addMeetingTypeHref={`/courses/${term.courseId}#new-activity-type`}
          perRowTimeZone
        />
        {removed.length > 0 ? (
          <p role="alert" className="text-xs text-rose-700">
            A saved meeting pattern can be changed but not removed here ({removed.join(", ")}). Choose a day and times again to keep it.
          </p>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="submit" className={secondaryButtonClass} disabled={!canPreview}>Preview calendar changes</button>
          <button type="button" className={buttonClass} disabled={!canApply} onClick={apply}>Apply calendar changes</button>
        </div>
      </form>
      {busy ? <p role="status" className="text-sm text-slate-600">Working…</p> : null}
      {stale ? <p role="status" className="text-sm text-amber-700">You changed the pattern after this preview. Preview again before applying.</p> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {outdated && onReload ? (
        <button type="button" className={secondaryButtonClass} disabled={busy} onClick={reload}>
          {dirty ? "Reload saved windows and discard my edits" : "Reload saved windows"}
        </button>
      ) : null}
      {current ? (
        <div role="region" aria-label="Calendar change preview" className="space-y-3 rounded-xl border border-slate-200 p-3 text-sm text-slate-700">
          <p>
            The calendar will have {current.calendarSlotCandidates.length} dates, {classDays} of them class days (now {current.expectedCurrentCalendarSlotCount} dates).
            {" "}{current.affectedMeetingCount === 1
              ? "1 meeting sits on a date that would be removed."
              : `${current.affectedMeetingCount} meetings sit on dates that would be removed.`}
          </p>
          <div>
            <p className="font-medium text-slate-800">Recurrence changes</p>
            <ul className="mt-1 list-disc pl-4 text-xs">
              {changes.map((change, index) => (
                <li key={`${change.label}-${index}`}>
                  {change.label}: {change.before ? <>was {change.before}, now {change.after}</> : <>new, {change.after}</>}
                </li>
              ))}
            </ul>
          </div>
          {blocking.length > 0 ? (
            <div role="alert" className="text-rose-700">
              <p className="font-medium">Resolve these conflicts before applying</p>
              <ul className="list-disc pl-4 text-xs">{blocking.map((conflict, index) => <li key={`${conflict.code}-${conflict.date}-${index}`}>{conflict.message}</li>)}</ul>
            </div>
          ) : null}
          <div>
            <p className="font-medium text-slate-800">Teaching-day swaps</p>
            <ScheduleEffectList effects={current.scheduleEffects} />
          </div>
          {skipped.length > 0 ? (
            <div>
              <p className="font-medium text-slate-800">Meetings that fall on a holiday or finals day</p>
              <ul className="mt-1 list-disc pl-4 text-xs">{skipped.map((conflict, index) => <li key={`${conflict.date}-${index}`}>{conflict.message}</li>)}</ul>
            </div>
          ) : null}
          <TermAffectsSection affects={current.affects} />
          {current.warnings.length > 0 ? <ul className="list-disc pl-4 text-xs text-amber-700">{current.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul> : null}
        </div>
      ) : null}
    </section>
  );
}
