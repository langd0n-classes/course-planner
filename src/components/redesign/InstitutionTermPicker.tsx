"use client";

import { useCallback, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { Id, InstitutionTermDto } from "@/lib/redesign-contract";
import { redesignApi } from "@/lib/redesign-api-client";

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type HolidayRow = { label: string; startsOn: string; endsOn: string };
type SwapRow = { date: string; effectiveWeekday: string };

export type InstitutionTermPickerHandle = { focus: () => void };

type Props = {
  ref?: Ref<InstitutionTermPickerHandle>;
  academicCalendarId: Id;
  terms: InstitutionTermDto[];
  selectedName: string;
  disabled?: boolean;
  onSelect: (name: string) => void;
  onCreated: (term: InstitutionTermDto) => void;
};

/** Source and inherited dates for a selected institution term. */
export function InstitutionTermSource({ term }: { term: InstitutionTermDto }) {
  return (
    <section aria-label="Institution term dates" className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm">
      <p className="font-medium text-slate-900">
        {term.name}: {term.instructionalStart} to {term.instructionalEnd}
      </p>
      <p className="mt-1 text-xs text-slate-600">
        Source: {term.academicCalendarName} calendar, version {term.version} ({term.academicYear}). These dates are shared
        with every course that selects this term.
      </p>
      {term.finalsStart && term.finalsEnd ? (
        <p className="mt-2 text-xs text-slate-700">
          Finals: {term.finalsStart} to {term.finalsEnd}
        </p>
      ) : null}
      {term.breaks.length > 0 ? (
        <ul className="mt-2 list-disc pl-4 text-xs text-slate-700">
          {term.breaks.map((row) => (
            <li key={row.id}>
              Break: {row.label} ({row.startsOn} to {row.endsOn})
            </li>
          ))}
        </ul>
      ) : null}
      {term.holidays.length > 0 ? (
        <ul className="mt-2 list-disc pl-4 text-xs text-slate-700">
          {term.holidays.map((holiday) => (
            <li key={holiday.id}>
              Holiday: {holiday.label} ({holiday.startsOn}
              {holiday.endsOn !== holiday.startsOn ? ` to ${holiday.endsOn}` : ""})
            </li>
          ))}
        </ul>
      ) : null}
      {term.swaps.length > 0 ? (
        <ul className="mt-2 list-disc pl-4 text-xs text-slate-700">
          {term.swaps.map((swap) => (
            <li key={swap.id}>
              Swap: {swap.date} follows the {WEEKDAY_NAMES[swap.effectiveWeekday]} schedule
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export default function InstitutionTermPicker({
  ref,
  academicCalendarId,
  terms,
  selectedName,
  disabled,
  onSelect,
  onCreated,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [finalsStart, setFinalsStart] = useState("");
  const [finalsEnd, setFinalsEnd] = useState("");
  const [holidays, setHolidays] = useState<HolidayRow[]>([]);
  const [breaks, setBreaks] = useState<HolidayRow[]>([]);
  const [swaps, setSwaps] = useState<SwapRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectRef = useRef<HTMLSelectElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const focusName = useCallback((element: HTMLInputElement | null) => {
    nameRef.current = element;
    element?.focus();
  }, []);
  useImperativeHandle(ref, () => ({
    focus() {
      if (creating) nameRef.current?.focus();
      else if (terms.length > 0) selectRef.current?.focus();
      else setCreating(true);
    },
  }), [creating, terms.length]);

  const ready = Boolean(name.trim() && start && end);

  // A row is either empty (dropped) or complete. A half-filled row is an error
  // the instructor sees; it is never saved as a guess or silently dropped.
  function checkRows(): string | null {
    if (Boolean(finalsStart) !== Boolean(finalsEnd)) return "Finals need both a start and an end date, or neither.";
    for (const [kind, rows] of [["Holiday", holidays], ["Break", breaks]] as const) {
      for (const [index, row] of rows.entries()) {
        const filled = [row.label.trim(), row.startsOn, row.endsOn].filter(Boolean).length;
        if (filled > 0 && filled < 3) return `${kind} ${index + 1} needs a label, a start date, and an end date. Fill it in or remove it.`;
      }
    }
    for (const [index, swap] of swaps.entries()) {
      if (!swap.date) return `Teaching-day swap ${index + 1} needs a date. Fill it in or remove it.`;
    }
    return null;
  }

  async function save() {
    setError(null);
    setMessage(null);
    const problem = checkRows();
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      const complete = (rows: HolidayRow[]) =>
        rows.filter((row) => row.label.trim() && row.startsOn && row.endsOn).map((row) => ({ label: row.label.trim(), startsOn: row.startsOn, endsOn: row.endsOn }));
      const result = await redesignApi.findOrCreateInstitutionTerm(academicCalendarId, {
        name,
        instructionalStart: start,
        instructionalEnd: end,
        finals: finalsStart && finalsEnd ? { startsOn: finalsStart, endsOn: finalsEnd } : null,
        holidays: complete(holidays),
        breaks: complete(breaks),
        swaps: swaps.map((swap) => ({ date: swap.date, effectiveWeekday: Number(swap.effectiveWeekday) })),
      });
      setMessage(
        result.created
          ? `Added ${result.term.name} to the institution calendar.`
          : `${result.term.name} already exists. Using its saved dates.`,
      );
      setCreating(false);
      onCreated(result.term);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save the institution term.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="md:col-span-2">
      <label className="text-sm text-slate-700">
        <span className="mb-1 block font-medium">
          Institution Term <span className="text-rose-700">(required)</span>
        </span>
        <select
          ref={selectRef}
          aria-label="Institution Term"
          value={selectedName}
          onChange={(event) => onSelect(event.target.value)}
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
          disabled={disabled || terms.length === 0}
        >
          {terms.length === 0 ? <option value="">No terms in this calendar yet</option> : null}
          {terms.map((term) => (
            <option key={term.name} value={term.name}>
              {term.name} ({term.instructionalStart} to {term.instructionalEnd})
            </option>
          ))}
        </select>
      </label>
      {message ? (
        <p className="mt-2 text-xs text-emerald-700" role="status">
          {message}
        </p>
      ) : null}

      {!creating ? (
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="mt-2 text-sm text-sky-800 underline"
          disabled={disabled}
        >
          Add a new institution term
        </button>
      ) : (
        <fieldset className="mt-3 rounded-xl border border-slate-200 p-3">
          <legend className="px-1 text-sm font-medium text-slate-700">New institution term</legend>
          <p className="text-xs text-slate-500">
            Other courses at this institution select it by name and inherit these dates.
          </p>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <label className="text-sm text-slate-700">
              <span className="mb-1 block">Term name</span>
              <input ref={focusName} aria-label="Term name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Spring 2027" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <span />
            <label className="text-sm text-slate-700">
              <span className="mb-1 block">Instructional start</span>
              <input aria-label="Instructional start" type="date" value={start} onChange={(e) => setStart(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-sm text-slate-700">
              <span className="mb-1 block">Instructional end</span>
              <input aria-label="Instructional end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-sm text-slate-700">
              <span className="mb-1 block">Finals start (optional)</span>
              <input aria-label="Finals start" type="date" value={finalsStart} onChange={(e) => setFinalsStart(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-sm text-slate-700">
              <span className="mb-1 block">Finals end (optional)</span>
              <input aria-label="Finals end" type="date" value={finalsEnd} onChange={(e) => setFinalsEnd(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
          </div>

          <div className="mt-3">
            <p className="text-sm font-medium text-slate-700">Breaks</p>
            <p className="text-xs text-slate-500">A range with no instruction, such as spring break.</p>
            {breaks.map((row, index) => (
              <div key={index} className="mt-2 flex flex-wrap gap-2">
                <input aria-label={`Break ${index + 1} label`} placeholder="Label" value={row.label} onChange={(e) => setBreaks((rows) => rows.map((r, i) => (i === index ? { ...r, label: e.target.value } : r)))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <input aria-label={`Break ${index + 1} start`} type="date" value={row.startsOn} onChange={(e) => setBreaks((rows) => rows.map((r, i) => (i === index ? { ...r, startsOn: e.target.value } : r)))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <input aria-label={`Break ${index + 1} end`} type="date" value={row.endsOn} onChange={(e) => setBreaks((rows) => rows.map((r, i) => (i === index ? { ...r, endsOn: e.target.value } : r)))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <button type="button" className="text-xs underline" onClick={() => setBreaks((rows) => rows.filter((_, i) => i !== index))}>Remove</button>
              </div>
            ))}
            <button type="button" className="mt-2 text-sm text-sky-800 underline" onClick={() => setBreaks((rows) => [...rows, { label: "", startsOn: "", endsOn: "" }])}>Add break</button>
          </div>

          <div className="mt-3">
            <p className="text-sm font-medium text-slate-700">Holidays</p>
            {holidays.map((holiday, index) => (
              <div key={index} className="mt-2 flex flex-wrap gap-2">
                <input aria-label={`Holiday ${index + 1} label`} placeholder="Label" value={holiday.label} onChange={(e) => setHolidays((rows) => rows.map((row, i) => (i === index ? { ...row, label: e.target.value } : row)))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <input aria-label={`Holiday ${index + 1} start`} type="date" value={holiday.startsOn} onChange={(e) => setHolidays((rows) => rows.map((row, i) => (i === index ? { ...row, startsOn: e.target.value } : row)))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <input aria-label={`Holiday ${index + 1} end`} type="date" value={holiday.endsOn} onChange={(e) => setHolidays((rows) => rows.map((row, i) => (i === index ? { ...row, endsOn: e.target.value } : row)))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <button type="button" className="text-xs underline" onClick={() => setHolidays((rows) => rows.filter((_, i) => i !== index))}>Remove</button>
              </div>
            ))}
            <button type="button" className="mt-2 text-sm text-sky-800 underline" onClick={() => setHolidays((rows) => [...rows, { label: "", startsOn: "", endsOn: "" }])}>Add holiday</button>
          </div>

          <div className="mt-3">
            <p className="text-sm font-medium text-slate-700">Teaching-day swaps</p>
            <p className="text-xs text-slate-500">The date keeps its place on the calendar and follows the chosen weekday&apos;s meeting patterns.</p>
            {swaps.map((swap, index) => (
              <div key={index} className="mt-2 flex flex-wrap items-center gap-2">
                <input aria-label={`Swap ${index + 1} date`} type="date" value={swap.date} onChange={(e) => setSwaps((rows) => rows.map((row, i) => (i === index ? { ...row, date: e.target.value } : row)))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <span className="text-sm text-slate-600">follows</span>
                <select aria-label={`Swap ${index + 1} weekday`} value={swap.effectiveWeekday} onChange={(e) => setSwaps((rows) => rows.map((row, i) => (i === index ? { ...row, effectiveWeekday: e.target.value } : row)))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm">
                  {WEEKDAY_NAMES.map((weekday, value) => (
                    <option key={weekday} value={value}>{weekday}</option>
                  ))}
                </select>
                <span className="text-sm text-slate-600">schedule</span>
                <button type="button" className="text-xs underline" onClick={() => setSwaps((rows) => rows.filter((_, i) => i !== index))}>Remove</button>
              </div>
            ))}
            <button type="button" className="mt-2 text-sm text-sky-800 underline" onClick={() => setSwaps((rows) => [...rows, { date: "", effectiveWeekday: "1" }])}>Add teaching-day swap</button>
          </div>

          {error ? <p className="mt-3 text-sm text-rose-700" role="alert">{error}</p> : null}
          <div className="mt-3 flex gap-3">
            <button type="button" onClick={() => setCreating(false)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700">Cancel</button>
            <button type="button" onClick={() => void save()} disabled={!ready || saving} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm text-white disabled:bg-slate-400">
              {saving ? "Saving..." : "Save institution term"}
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
