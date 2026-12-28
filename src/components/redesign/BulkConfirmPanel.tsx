"use client";

import { useEffect, useRef, useState } from "react";
import { redesignApi } from "@/lib/redesign-api-client";
import type { Id, TermBulkConfirmPreviewResponse } from "@/lib/redesign-contract";
import TermAffectsSection from "./TermAffectsSection";
import { CORRECTION_BUTTON, CORRECTION_FIELD, CORRECTION_GROUP, CORRECTION_LEGEND } from "./correction-ui";

const SKIP_TEXT = { cancelled: "cancelled", already_delivered: "already confirmed", not_yet_held: "not held yet" } as const;

/** Confirms every past, unconfirmed meeting in a date range as delivered exactly as planned. */
export default function BulkConfirmPanel({ termId, today, onApplied, onAnnounce }: {
  termId: Id;
  today: string;
  onApplied: () => Promise<void>;
  onAnnounce: (message: string) => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(today);
  const [preview, setPreview] = useState<{ from: string; to: string; result: TermBulkConfirmPreviewResponse } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runPreview() {
    if (!from || !to) return setError("Choose the first and last date.");
    if (from > to) return setError("The last date must not be before the first date.");
    setBusy(true);
    setError(null);
    try {
      setPreview({ from, to, result: await redesignApi.previewTermBulkConfirm(termId, { from, to }) });
    } catch (caught) {
      setPreview(null);
      setError(caught instanceof Error ? caught.message : "Unable to preview the confirmation.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const response = await redesignApi.applyTermBulkConfirm(termId, { from: preview.from, to: preview.to, previewToken: preview.result.previewToken });
      setPreview(null);
      onAnnounce(`Confirmed ${response.confirmed.length} ${response.confirmed.length === 1 ? "meeting" : "meetings"} as planned.`);
      await onApplied();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to confirm the meetings.");
    } finally {
      setBusy(false);
    }
  }

  const result = preview?.result;
  const reviewRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (result) reviewRef.current?.focus(); }, [result]);
  return (
    <fieldset className={CORRECTION_GROUP}>
      <legend className={CORRECTION_LEGEND}>Confirm as planned</legend>
      <p className="text-xs text-slate-600">Records each past meeting in the range as delivered exactly as planned. The plan stays as it was.</p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-600">
          From
          <input type="date" aria-label="Confirm from" value={from} onChange={(event) => { setFrom(event.target.value); setPreview(null); }} className={`${CORRECTION_FIELD} sm:ml-2`} />
        </label>
        <label className="text-xs text-slate-600">
          To
          <input type="date" aria-label="Confirm to" value={to} onChange={(event) => { setTo(event.target.value); setPreview(null); }} className={`${CORRECTION_FIELD} sm:ml-2`} />
        </label>
        <button type="button" onClick={() => void runPreview()} disabled={busy} className={CORRECTION_BUTTON}>Preview confirm as planned</button>
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p> : null}
      {result ? (
        <div ref={reviewRef} tabIndex={-1} className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3" role="group" aria-label="Review confirmation">
          <h4 className="text-sm font-semibold text-slate-900">Review confirmation</h4>
          {result.meetings.length ? (
            <>
              <p className="mt-1 text-sm text-slate-700">{result.meetings.length} {result.meetings.length === 1 ? "meeting" : "meetings"} will be confirmed as planned:</p>
              <ul className="mt-1 list-disc pl-5 text-sm text-slate-800">
                {result.meetings.map((meeting) => <li key={meeting.termActivityId}>{meeting.label} · {meeting.date} · {meeting.title}</li>)}
              </ul>
            </>
          ) : <p className="mt-1 text-sm text-slate-700">No meeting in this range needs confirmation.</p>}
          {result.skipped.length ? (
            <>
              <p className="mt-2 text-sm text-slate-700">Skipped:</p>
              <ul className="mt-1 list-disc pl-5 text-sm text-slate-700">
                {result.skipped.map((meeting) => <li key={meeting.termActivityId}>{meeting.label} · {meeting.date} · {SKIP_TEXT[meeting.reason]}</li>)}
              </ul>
            </>
          ) : null}
          <div className="mt-3"><TermAffectsSection affects={result.affects} /></div>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy || !result.meetings.length} onClick={() => void apply()} className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">Confirm meetings</button>
            <button type="button" disabled={busy} onClick={() => setPreview(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Keep editing</button>
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}
