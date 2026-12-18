"use client";

import { useState, type FormEvent } from "react";
import { formatCalendarDateTime, formatShortDate } from "@/lib/calendar-date-format";
import { redesignApi } from "@/lib/redesign-api-client";
import type { CalendarSlotDto, TermActivityDto, TermActivityRevisionDto, TermActivityRevisionPreviewRequest, TermActivityRevisionPreviewResponse } from "@/lib/redesign-contract";
import type { CalendarGap } from "@/lib/term-calendar";
import { requestFromRevision } from "@/lib/term-activity-request";
import { instantToZonedInput, zonedInputToInstant } from "@/lib/zoned-time";

type Candidate = { activity: TermActivityDto; revision: TermActivityRevisionDto };
type Props = {
  candidates: Candidate[];
  gap?: CalendarGap;
  mode: "meeting" | "milestone";
  initialMilestoneId?: string;
  calendarSlots?: CalendarSlotDto[];
  timeZone: string;
  todayInTermZone: string;
  meetingTimeZone?: (activity: TermActivityDto) => string;
  onApplied: () => Promise<void>;
};

export default function TargetedScheduleForm({ candidates, gap, mode, initialMilestoneId, calendarSlots, timeZone: termTimeZone, todayInTermZone, meetingTimeZone, onApplied }: Props) {
  const [activityId, setActivityId] = useState(candidates[0].activity.id);
  const { activity, revision } = candidates.find((item) => item.activity.id === activityId) ?? candidates[0];
  const meeting = mode === "meeting" && revision.detail.behaviorFamily === "meeting" ? revision.detail : null;
  const timeZone = meeting ? meetingTimeZone?.(activity) ?? termTimeZone : termTimeZone;
  const [milestoneId, setMilestoneId] = useState(() =>
    initialMilestoneId ?? revision.milestones.find(({ role, occursAt }) => role === "due" && !occursAt)?.id
    ?? revision.milestones.find(({ occursAt }) => !occursAt)?.id
    ?? (revision.milestones.some(({ role }) => role === "due") ? "new-release" : "new-due"),
  );
  const selected = revision.milestones.find(({ id }) => id === milestoneId);
  const [when, setWhen] = useState(() => gap?.startTimeLocal ? `${gap.date}T${gap.startTimeLocal}` : instantToZonedInput(selected?.occursAt, timeZone));
  const [end, setEnd] = useState("");
  const [confirmedPast, setConfirmedPast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<{ request: TermActivityRevisionPreviewRequest; instant: string; result: TermActivityRevisionPreviewResponse }>();
  const isPast = preview !== undefined && instantToZonedInput(preview.instant, termTimeZone).slice(0, 10) < todayInTermZone;
  const applyBlocked = busy || (isPast && !confirmedPast)
    || preview?.result.impact.issues.some(({ severity }) => severity === "error");
  const advancePointer = activity.deliveredRevisionId === revision.id ? "delivered" : "planned";
  const editClass = "block w-full rounded border border-slate-300 p-1";

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setPreview(undefined);
    setConfirmedPast(false);
    const instant = zonedInputToInstant(when, timeZone);
    const endsAt = end ? zonedInputToInstant(gap ? `${gap.date}T${end}` : end, timeZone) : null;
    if (!instant || (end && (!endsAt || endsAt <= instant))) {
      setError("Enter valid local times. The end must be after the start.");
      return;
    }
    const role = milestoneId === "new-release" ? "release" : "due";
    const dateChange = {
      role, label: role === "release" ? "Release" : "Due", occursAt: instant, timeZone, anchorPolicy: "standalone",
    } as const;
    const milestones = selected ? revision.milestones.map((milestone) => milestone.id === selected.id ? {
      ...milestone, occursAt: instant, timeZone, anchorPolicy: milestone.linkedTermActivityId ? "fixed_instant" as const : "standalone" as const,
    } : milestone) : [...revision.milestones, dateChange];
    const request: TermActivityRevisionPreviewRequest = {
      ...requestFromRevision(revision, meeting ? "Place meeting on the Term calendar" : "Date Term milestone"),
      advancePointer,
      detail: meeting ? {
        ...meeting, startsAt: instant, endsAt,
        calendarSlotId: calendarSlots?.find((slot) => slot.date === when.slice(0, 10))?.id ?? null,
        status: "scheduled",
      } : revision.detail,
      milestones: meeting ? undefined : milestones,
    };
    setBusy(true);
    try {
      setPreview({ request, instant, result: await redesignApi.previewTermActivityRevision(activity.id, request) });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to preview the date.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview || applyBlocked) return;
    setBusy(true);
    setError(undefined);
    try {
      await redesignApi.applyTermActivityRevision(activity.id, {
        ...preview.request, advancePointer, previewToken: preview.result.previewToken,
        expectedCurrentRevisionId: preview.result.expectedCurrentRevisionId,
      });
      await onApplied();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save the date.");
    } finally {
      setPreview(undefined);
      setBusy(false);
    }
  }

  return (
    <form aria-label={meeting ? "Place a meeting" : "Date a milestone"} onSubmit={(event) => void prepare(event)} className="mt-3 space-y-2 text-sm">
      {candidates.length > 1 ? <label>Meeting<select className={editClass} value={activityId} disabled={busy}
        onChange={(event) => { setActivityId(event.target.value); setPreview(undefined); }}>
        {candidates.map(({ activity, revision }) => <option key={activity.id} value={activity.id}>{revision.title || activity.adoptedLabel}</option>)}
      </select></label> : <p className="font-semibold">{revision.title || activity.adoptedLabel}</p>}
      {!meeting ? <label>Milestone<select className={editClass} value={milestoneId} disabled={busy} onChange={(event) => {
        setMilestoneId(event.target.value);
        setWhen(instantToZonedInput(revision.milestones.find(({ id }) => id === event.target.value)?.occursAt, timeZone));
        setPreview(undefined);
      }}>
        {revision.milestones.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        <option value="new-release">Add a release milestone</option>
        <option value="new-due">Add a due milestone</option>
      </select></label> : null}
      {gap ? <p>{gap.typeLabel} · {formatShortDate(gap.date)}</p> : null}
      <label>{meeting ? "Starts at" : "Date and time"} ({timeZone})
        <input className={editClass} type={gap ? "time" : "datetime-local"} value={gap ? when.slice(11) : when} required disabled={busy}
          onChange={(event) => { setWhen(gap && event.target.value ? `${gap.date}T${event.target.value}` : event.target.value); setPreview(undefined); }} />
      </label>
      {meeting ? <label>Ends at ({timeZone})
        <input className={editClass} type={gap ? "time" : "datetime-local"} value={end} disabled={busy} onChange={(event) => { setEnd(event.target.value); setPreview(undefined); }} />
      </label> : null}
      <button type="submit" disabled={busy} className="min-h-6 min-w-6 text-sky-800 underline">Preview date</button>
      {error ? <p role="alert" className="text-rose-700">{error}</p> : null}
      {preview ? <div className="space-y-2">
        <p>{formatCalendarDateTime(preview.instant, timeZone)}</p>
        {preview.result.impact.issues.map(({ message }, index) => <p key={index}>{message}</p>)}
        {preview.result.impact.calendarConflicts.map(({ message }, index) => <p key={index}>{message}</p>)}
        {isPast ? <>
          <p>This date is in the past. Applying records it as scheduled on that date.</p>
          <label className="flex min-h-6 items-center gap-2">
            <input type="checkbox" checked={confirmedPast} disabled={busy} onChange={(event) => setConfirmedPast(event.target.checked)} />
            Confirm scheduling on this past date
          </label>
        </> : null}
        <button type="button" disabled={applyBlocked} onClick={() => void apply()} className="rounded bg-sky-800 px-3 py-1 text-white">Apply date</button>
      </div> : null}
    </form>
  );
}
