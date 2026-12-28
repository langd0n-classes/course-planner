"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { countMilestoneDatingChanges } from "@/lib/milestone-dating-count";
import { redesignApi } from "@/lib/redesign-api-client";
import type {
  Id,
  MilestoneDatingPreviewResponse,
  MilestoneDatingReason,
} from "@/lib/redesign-contract";

import ActionNotice from "./ActionNotice";
import { formatCalendarDateTime } from "@/lib/calendar-date-format";
import TermAffectsSection from "./TermAffectsSection";

const reasons: Record<MilestoneDatingReason, string> = {
  invalid_time_zone: "The template has an invalid time zone.",
  invalid_default_time: "The template time must use HH:MM in 24-hour time.",
  linked_meeting_canceled: "The linked meeting is canceled.",
  linked_activity_archived: "The linked Activity is archived.",
  linked_meeting_undated: "The linked meeting has no date.",
  linked_activity_not_a_meeting: "The linked Activity is not a meeting.",
  no_template: "The source template is missing.",
  no_default_time: "The template has no default time.",
  no_time_zone: "The template has no time zone.",
  local_time_does_not_exist:
    "The template time falls in the hour skipped when the clocks move forward.",
};
type Props = {
  termId: string;
  timeZone: string | null;
  onEditItem?: (activityId: Id, milestoneId?: Id) => void;
  onApplied: (count: number) => void | Promise<void>;
};
export default function DateMilestonesPanel({
  termId,
  timeZone,
  onApplied,
  onEditItem,
}: Props) {
  const headingId = useId();
  const [preview, setPreview] = useState<MilestoneDatingPreviewResponse | null>(
    null,
  );
  const [busy, setBusy] = useState(true);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const applying = useRef(false);
  const generation = useRef({ value: 0 });
  const load = useCallback(async () => {
    const request = ++generation.current.value;
    setBusy(true);
    setError(null);
    setFresh(false);
    try {
      const result = await redesignApi.previewMilestoneDating(termId, {});
      if (request !== generation.current.value) return;
      setPreview(result);
      setFresh(true);
    } catch (caught) {
      if (request === generation.current.value)
        setError(
          caught instanceof Error
            ? caught.message
            : "Unable to preview milestones.",
        );
    } finally {
      if (request === generation.current.value) setBusy(false);
    }
  }, [termId]);
  useEffect(() => {
    const requests = generation.current;
    void load();
    return () => {
      requests.value++;
    };
  }, [load]);
  async function apply() {
    if (applying.current || busy || !fresh || !preview) return;
    applying.current = true;
    setBusy(true);
    setError(null);
    setFresh(false);
    try {
      await redesignApi.applyMilestoneDating(termId, {
        previewToken: preview.previewToken,
      });
      await onApplied(countMilestoneDatingChanges(preview));
    } catch (caught) {
      setError(
        typeof caught === "object" &&
          caught !== null &&
          "status" in caught &&
          caught.status === 409
          ? "The Term changed. Preview again."
          : caught instanceof Error
            ? caught.message
            : "Unable to date milestones.",
      );
    } finally {
      applying.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      aria-labelledby={headingId}
      aria-busy={busy}
      className="mt-4 space-y-4 border-t border-slate-200 pt-4 text-sm text-slate-700"
    >
      <h2 id={headingId} className="text-lg font-semibold text-slate-900">
        Date milestones
      </h2>
      <p>Moving a meeting later leaves dated milestones at their recorded times.</p>
      <div aria-live="polite">
        {busy
          ? "Working…"
          : preview
            ? `${countMilestoneDatingChanges(preview)} milestone(s) ready to date or create.`
            : ""}
      </div>
      {error ? (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => void load()}
        className="font-medium text-sky-800 underline disabled:opacity-50"
      >
        Preview again
      </button>
      {preview ? (
        <>
          <p>{preview.alreadyDatedCount} milestone(s) already dated.</p>
          <h3 className="font-medium text-slate-900">
            Milestones to date ({preview.dates.length})
          </h3>
          <ul className="divide-y divide-slate-100">
            {preview.dates.map((m) => {
              const zone = timeZone ?? m.timeZone;
              return (
                <li
                  key={`${m.termActivityId}:${m.milestoneId ?? m.sourceTemplateId}`}
                  className="py-2"
                >
                  {m.adoptedLabel} · {m.label} ·{" "}
                  {formatCalendarDateTime(m.occursAt, zone)} · follows {m.linkedMeetingLabel}
                </li>
              );
            })}
          </ul>
          <h3 className="font-medium text-slate-900">
            Milestones to create ({preview.creates.length})
          </h3>
          <ul>
            {preview.creates.map((m) => (
              <li key={`${m.termActivityId}:${m.sourceTemplateId}`}>
                {m.adoptedLabel} · {m.label} · follows {m.linkedMeetingLabel}
              </li>
            ))}
          </ul>
          {preview.undated.length ? (
            <>
              <h3 className="font-medium text-slate-900">
                Milestones that cannot be dated
              </h3>
              <ul>
                {preview.undated.map((m) => (
                  <li
                    key={`${m.termActivityId}:${m.milestoneId ?? m.sourceTemplateId}`}
                  >
                    <ActionNotice title={`${m.label}: ${reasons[m.reason]}`}
                      {...(onEditItem ? { action: { label: "Set date manually", onClick: () => onEditItem(m.termActivityId, m.milestoneId ?? undefined) } }
                        : { reason: "A valid template and a dated linked meeting are required for automatic dating." })} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {!preview.dates.length && !preview.creates.length ? (
            <p>No milestones ready to date or create.</p>
          ) : <TermAffectsSection affects={preview.affects} />}
        </>
      ) : null}
      <button
        type="button"
        disabled={
          busy ||
          !fresh ||
          !preview ||
          (!preview.dates.length && !preview.creates.length)
        }
        onClick={() => void apply()}
        className="rounded-lg bg-sky-700 px-4 py-2 font-medium text-white hover:bg-sky-800 disabled:opacity-50"
      >
        Apply
      </button>
    </section>
  );
}
