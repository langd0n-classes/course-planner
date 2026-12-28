"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatCalendarDateTime, formatShortDate } from "@/lib/calendar-date-format";
import { redesignApi } from "@/lib/redesign-api-client";
import type { CalendarSlotDto, TermActivityDto, TermActivityRevisionDto, TermActivityRevisionPreviewRequest, TermActivityRevisionPreviewResponse, MilestoneRole } from "@/lib/redesign-contract";
import type { CalendarGap } from "@/lib/term-calendar";
import { requestFromRevision } from "@/lib/term-activity-request";
import TermAffectsSection from "./TermAffectsSection";
import { instantToZonedInput, readZonedInput, zonedInputToInstant } from "@/lib/zoned-time";

const ROLE_LABELS: Record<MilestoneRole, string> = {
  release: "Release", work: "Work", phase_release: "Phase release", review: "Review", due: "Due",
};

type Candidate = { activity: TermActivityDto; revision: TermActivityRevisionDto };
type Props = {
  candidates: Candidate[];
  gap?: CalendarGap;
  mode: "meeting" | "milestone";
  initialMilestoneId?: string;
  linkedMeetings?: { id: string; label: string }[];
  calendarSlots?: CalendarSlotDto[];
  timeZone: string;
  todayInTermZone: string;
  meetingTimeZone?: (activity: TermActivityDto) => string;
  onApplied: () => Promise<void>;
  onDraftStateChange?: (state: { dirty: boolean; busy: boolean }) => void;
};

export default function TargetedScheduleForm({ candidates, gap, mode, initialMilestoneId, linkedMeetings, calendarSlots, timeZone: termTimeZone, todayInTermZone, meetingTimeZone, onApplied, onDraftStateChange }: Props) {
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
  const authoring = linkedMeetings !== undefined;
  const [label, setLabel] = useState(selected?.label ?? "");
  const [role, setRole] = useState<MilestoneRole>(selected?.role ?? "due");
  const [linkedId, setLinkedId] = useState(selected?.linkedTermActivityId ?? "");
  const [when, setWhen] = useState(() => gap?.startTimeLocal ? `${gap.date}T${gap.startTimeLocal}` : instantToZonedInput(selected?.occursAt, timeZone));
  const [end, setEnd] = useState("");
  const [confirmedPast, setConfirmedPast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<{ request: TermActivityRevisionPreviewRequest; instant: string | null; remove?: boolean; result: TermActivityRevisionPreviewResponse }>();
  const isPast = Boolean(preview?.result.requiresPastConfirmation || (
    !authoring && preview?.instant && instantToZonedInput(preview.instant, termTimeZone).slice(0, 10) < todayInTermZone
  ));
  const applyBlocked = busy || (isPast && !confirmedPast)
    || preview?.result.impact.issues.some(({ severity }) => severity === "error");
  const advancePointer = meeting && activity.deliveredRevisionId === revision.id ? "delivered" : "planned";
  const labelInput = useRef<HTMLInputElement>(null);
  const dirty = label !== (selected?.label ?? "") || role !== (selected?.role ?? "due")
    || linkedId !== (selected?.linkedTermActivityId ?? "")
    || when !== instantToZonedInput(selected?.occursAt, timeZone) || Boolean(preview?.remove);

  useEffect(() => labelInput.current?.focus(), []);
  useEffect(() => onDraftStateChange?.({ dirty, busy }), [onDraftStateChange, dirty, busy]);
  const editClass = "block w-full rounded border border-slate-300 p-1";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void prepare();
  }

  async function prepare(remove = false) {
    if (busy) return;
    setError(undefined);
    setPreview(undefined);
    setConfirmedPast(false);
    const instant = remove ? null : readZonedInput(when, selected?.occursAt, timeZone);
    const keptUndated = authoring && selected && !selected.occursAt && !when
      && linkedId === (selected.linkedTermActivityId ?? "");
    const endsAt = end ? zonedInputToInstant(gap ? `${gap.date}T${end}` : end, timeZone) : null;
    if (!remove && ((!instant && !keptUndated) || (end && (!endsAt || (instant && endsAt <= instant))))) {
      setError(meeting ? "Enter valid local times. The end must be after the start." : "Enter a valid date and time in the Term time zone.");
      return;
    }
    if (authoring && !remove && !label.trim()) {
      setError("Enter a milestone label.");
      return;
    }
    const dateRole = milestoneId === "new-release" ? "release" : "due";
    const linkedTermActivityId = authoring ? linkedId || null : selected?.linkedTermActivityId ?? null;
    const preserveSchedule = authoring && selected && linkedTermActivityId === selected.linkedTermActivityId
      && when === instantToZonedInput(selected.occursAt, timeZone);
    const change = {
      ...selected,
      role: authoring ? role : selected?.role ?? dateRole,
      label: authoring ? label.trim() : selected?.label ?? ROLE_LABELS[dateRole],
      linkedTermActivityId,
      occursAt: preserveSchedule ? selected.occursAt : instant,
      timeZone: preserveSchedule ? selected.timeZone : timeZone,
      anchorPolicy: preserveSchedule ? selected.anchorPolicy : linkedTermActivityId ? "fixed_instant" as const : "standalone" as const,
    };
    const milestones = remove ? revision.milestones.filter(({ id }) => id !== selected?.id)
      : selected ? revision.milestones.map((milestone) => milestone.id === selected.id ? change : milestone)
        : [...revision.milestones, change];
    const request: TermActivityRevisionPreviewRequest = {
      ...requestFromRevision(revision, meeting ? "Place meeting on the Term calendar" : authoring ? "Edit Term milestones" : "Date Term milestone"),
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
      const result = await redesignApi.previewTermActivityRevision(activity.id, request);
      if (!meeting && result.expectedCurrentRevisionId !== revision.id) {
        setError("This Activity changed. Reload the Term to edit the latest revision.");
        return;
      }
      setPreview({ request, instant, remove, result });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to preview the change.");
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
        ...(confirmedPast && !meeting ? { confirmedPast: true } : {}),
      });
      await onApplied();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to apply the change.");
    } finally {
      setPreview(undefined);
      setBusy(false);
    }
  }

  if (mode === "milestone" && activity.deliveredRevisionId) {
    return <p className="mt-3 text-sm">Milestone dates can only be edited before delivery.</p>;
  }

  return (
    <form aria-label={meeting ? "Place a meeting" : authoring ? selected ? "Edit milestone" : "Add milestone" : "Date a milestone"} onSubmit={submit} className="mt-3 space-y-2 text-sm">
      {candidates.length > 1 ? <label>Meeting<select className={editClass} value={activityId} disabled={busy}
        onChange={(event) => { setActivityId(event.target.value); setPreview(undefined); }}>
        {candidates.map(({ activity, revision }) => <option key={activity.id} value={activity.id}>{revision.title || activity.adoptedLabel}</option>)}
      </select></label> : !authoring ? <p className="font-semibold">{revision.title || activity.adoptedLabel}</p> : null}
      {!meeting && !authoring ? <label>Milestone<select className={editClass} value={milestoneId} disabled={busy} onChange={(event) => {
        setMilestoneId(event.target.value);
        setWhen(instantToZonedInput(revision.milestones.find(({ id }) => id === event.target.value)?.occursAt, timeZone));
        setPreview(undefined);
      }}>
        {revision.milestones.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        <option value="new-release">Add a release milestone</option>
        <option value="new-due">Add a due milestone</option>
      </select></label> : null}
      {authoring ? (<>
        <label>Milestone label
          <input ref={labelInput} className={editClass} value={label} required disabled={busy}
            onChange={(event) => { setLabel(event.target.value); setPreview(undefined); }} />
        </label>
        <label>Role
          <select className={editClass} value={role} disabled={busy}
            onChange={(event) => { setRole(event.target.value as MilestoneRole); setPreview(undefined); }}>
            {Object.entries(ROLE_LABELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
        <label>Linked meeting
          <select className={editClass} value={linkedId} disabled={busy}
            onChange={(event) => { setLinkedId(event.target.value); setPreview(undefined); }}>
            <option value="">No linked meeting</option>
            {linkedMeetings.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            {selected?.linkedTermActivityId && !linkedMeetings.some(({ id }) => id === selected.linkedTermActivityId) ? (
              <option value={selected.linkedTermActivityId}>Current link (unavailable)</option>
            ) : null}
          </select>
        </label>
      </>) : null}
      {gap ? <p>{gap.typeLabel} · {formatShortDate(gap.date)}</p> : null}
      <label>{meeting ? "Starts at" : "Date and time"} ({timeZone})
        <input className={editClass} type={gap ? "time" : "datetime-local"} value={gap ? when.slice(11) : when} required={!authoring || !selected || Boolean(selected.occursAt)} disabled={busy}
          onChange={(event) => { setWhen(gap && event.target.value ? `${gap.date}T${event.target.value}` : event.target.value); setPreview(undefined); }} />
      </label>
      {meeting ? <label>Ends at ({timeZone})
        <input className={editClass} type={gap ? "time" : "datetime-local"} value={end} disabled={busy} onChange={(event) => { setEnd(event.target.value); setPreview(undefined); }} />
      </label> : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className="min-h-6 min-w-6 text-sky-800 underline">{authoring ? "Preview milestone" : "Preview date"}</button>
        {authoring && selected ? <button type="button" disabled={busy} className="min-h-6 text-rose-700 underline"
          onClick={() => void prepare(true)}>Preview removal</button> : null}
      </div>
      {error ? <p role="alert" className="text-rose-700">{error}</p> : null}
      <div aria-live="polite" aria-atomic="true" className={preview ? "space-y-2" : undefined}>
        {preview ? <>
          {authoring ? (
            <>
              <p className="font-semibold">{preview.remove ? "Remove milestone" : selected ? "Update milestone" : "Add milestone"}</p>
              {selected ? <p>Before · {selected.label} · {ROLE_LABELS[selected.role]} · {selected.occursAt ? formatCalendarDateTime(selected.occursAt, timeZone) : "No date"}
                {" · "}{linkedMeetings.find(({ id }) => id === selected.linkedTermActivityId)?.label ?? (selected.linkedTermActivityId ? "Current link (unavailable)" : "No linked meeting")}</p> : null}
              {!preview.remove ? <p>After · {label.trim()} · {ROLE_LABELS[role]} · {preview.instant ? formatCalendarDateTime(preview.instant, timeZone) : "No date"}
                {" · "}{linkedMeetings.find(({ id }) => id === linkedId)?.label ?? (linkedId ? "Current link (unavailable)" : "No linked meeting")}</p> : null}
            </>
          ) : preview.instant ? <p>{formatCalendarDateTime(preview.instant, timeZone)}</p> : null}
          {preview.result.impact.issues.map(({ message }, index) => <p key={index}>{message}</p>)}
          {preview.result.impact.calendarConflicts.map(({ message }, index) => <p key={index}>{message}</p>)}
          {preview.result.affects ? <TermAffectsSection affects={preview.result.affects} /> : null}
          {isPast ? <>
            <p>{meeting ? "This date is in the past. Applying records it as scheduled on that date." : "This change affects a milestone time in the past."}</p>
            <label className="flex min-h-6 items-center gap-2">
              <input type="checkbox" checked={confirmedPast} disabled={busy} onChange={(event) => setConfirmedPast(event.target.checked)} />
              {meeting ? "Confirm scheduling on this past date" : "Confirm changes to past milestone dates"}
            </label>
          </> : null}
          <button type="button" disabled={applyBlocked} onClick={() => void apply()} className="rounded bg-sky-800 px-3 py-1 text-white">{authoring ? preview.remove ? "Apply removal" : "Apply milestone" : "Apply date"}</button>
        </> : null}
      </div>
    </form>
  );
}
