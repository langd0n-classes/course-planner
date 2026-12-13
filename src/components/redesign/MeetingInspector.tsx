"use client";

import { useEffect, useRef, useState } from "react";
import { redesignApi } from "@/lib/redesign-api-client";
import type { ArtifactDto, CalendarSlotDto, Id, TermActivityRevisionPreviewRequest } from "@/lib/redesign-contract";
import { requestFromRevision } from "@/lib/term-activity-request";
import { localDate } from "@/lib/term-revision-rules";
import {
  meetingSeriesLabel,
  relevantDeadlines,
  type CalendarMeeting,
  type TermCalendarModel,
} from "@/lib/term-calendar";
import { instantToZonedInput, readZonedInput, zoneAbbreviation, zoneLabel } from "@/lib/zoned-time";
import { formatLongDate, formatTimeRange, MeetingStateBadge } from "./TermCalendarParts";

const ACTION_LABEL = { introduced: "I · Introduced", practiced: "P · Practiced", assessed: "A · Assessed" } as const;

type Props = {
  meeting: CalendarMeeting;
  model: TermCalendarModel;
  timeZone: string;
  /** The zone that fits a start instant, by the meeting's Activity Type patterns. */
  zoneFor?: (startsAt: string, preferDate?: string | null) => string;
  calendarSlots: CalendarSlotDto[];
  learningModuleLabels: Map<Id, string>;
  topicLabels: Map<Id, string>;
  /** Delivery can be recorded only in an active Term. */
  editable: boolean;
  onClose: () => void;
  /** Called after a delivery record is applied; the parent reloads and closes the inspector. */
  onApplied: (message: string) => Promise<void>;
};

type Preview = {
  request: TermActivityRevisionPreviewRequest;
  token: string;
  expected: Id | null;
  issues: string[];
  label: string;
};

/** Materials linked to the Topics a meeting covers. */
export function useMeetingMaterials(topicVersionIds: Id[]) {
  const topicKey = [...new Set(topicVersionIds)].join(",");
  const [state, setState] = useState<{ key: string; status: "ready" | "failed"; items: ArtifactDto[] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const ids = topicKey ? topicKey.split(",") : [];
    Promise.all(ids.map((id) => redesignApi.listArtifactsForTopicVersion(id)))
      .then((lists) => {
        if (!cancelled) setState({ key: topicKey, status: "ready", items: lists.flat().filter((item) => !item.archivedAt) });
      })
      .catch(() => {
        if (!cancelled) setState({ key: topicKey, status: "failed", items: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [topicKey]);
  return state && state.key === topicKey ? state : { key: topicKey, status: "loading" as const, items: [] as ArtifactDto[] };
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Right-hand drawer with the meeting's module, Topic actions, deadlines,
 * materials, and delivery controls. Delivery changes go through the same
 * preview and apply calls as the daily driver and create a delivered revision;
 * the planned revision stays as recorded.
 */
export default function MeetingInspector(props: Props) {
  const { meeting, model } = props;
  const panelRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Previewing replaces the controls that started it with the review panel. The panel takes focus;
  // Keep editing returns focus to the control that started the preview.
  const reviewRef = useRef<HTMLDivElement | null>(null);
  const initiatorButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  const initiator = useRef<string | null>(null);
  const returnToInitiator = useRef(false);
  // The meeting's own clock: its pattern's zone, else the Term's. The browser's zone plays no part.
  const zone = meeting.timeZone || props.timeZone;
  const [moveStart, setMoveStart] = useState(instantToZonedInput(meeting.startsAt, zone));
  const [moveEnd, setMoveEnd] = useState(instantToZonedInput(meeting.endsAt, zone));

  const revision = meeting.revision;
  const detail = revision.detail.behaviorFamily === "meeting" ? revision.detail : null;
  const topicActions = revision.topicActions;
  const materials = useMeetingMaterials(topicActions.map((action) => action.topicVersionId));
  const deadlines = relevantDeadlines(model, meeting);
  const moduleId = meeting.activity.termLearningModuleId;
  const siblingMeetings = moduleId
    ? model.meetings.filter((other) => other.activity.termLearningModuleId === moduleId && other.activity.id !== meeting.activity.id)
    : [];

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    if (preview) {
      reviewRef.current?.focus();
    } else if (returnToInitiator.current) {
      returnToInitiator.current = false;
      initiatorButtons.current[initiator.current ?? ""]?.focus();
    }
  }, [preview]);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      props.onClose();
      return;
    }
    if (event.key !== "Tab" || !panelRef.current) return;
    const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function startPreview(request: TermActivityRevisionPreviewRequest, label: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await redesignApi.previewTermActivityRevision(meeting.activity.id, request);
      setPreview({
        request,
        token: response.previewToken,
        expected: response.expectedCurrentRevisionId,
        issues: response.impact.issues.map((issue) => issue.message),
        label,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to preview the change.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      await redesignApi.applyTermActivityRevision(meeting.activity.id, {
        ...preview.request,
        previewToken: preview.token,
        expectedCurrentRevisionId: preview.expected,
        advancePointer: "delivered",
      });
      await props.onApplied(`${preview.label} recorded for ${meetingSeriesLabel(meeting)}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to apply the change.");
      setBusy(false);
    }
  }

  function keepEditing() {
    returnToInitiator.current = true;
    setPreview(null);
  }

  function confirmDelivery() {
    initiator.current = "confirm";
    void startPreview(requestFromRevision(revision, "Confirmed as delivered."), "Delivery confirmation");
  }

  function cancelMeeting() {
    if (!detail) return;
    initiator.current = "cancel";
    const request = requestFromRevision(revision, "Canceled during delivery.");
    request.detail = { ...detail, status: "canceled" };
    void startPreview(request, "Cancellation");
  }

  function moveMeeting() {
    if (!detail) return;
    initiator.current = "move";
    const startsAt = readZonedInput(moveStart, meeting.startsAt, zone);
    const endsAt = moveEnd ? readZonedInput(moveEnd, meeting.endsAt, zone) : detail.endsAt;
    if (!startsAt || !endsAt) return setError(`Enter a valid start and end time in ${zoneLabel(zone, meeting.startsAt)}. A time the clock change skips is not valid.`);
    if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) return setError("The moved meeting must end after it starts.");
    const request = requestFromRevision(revision, "Meeting moved during delivery.");
    // The new time can fall under another pattern, so its date is read in the zone that fits it.
    const date = localDate(startsAt, props.zoneFor?.(startsAt, moveStart.slice(0, 10)) ?? zone);
    request.detail = {
      ...detail,
      startsAt,
      endsAt,
      calendarSlotId: props.calendarSlots.find((slot) => slot.date.slice(0, 10) === date)?.id ?? null,
    };
    void startPreview(request, "Move");
  }

  const plannedDiffers = meeting.changedFromPlan && meeting.activity.plannedRevisionId !== revision.id;
  const canRecord = props.editable && !preview;
  const heading = `${meetingSeriesLabel(meeting)}${meeting.numberTentative ? " (tentative number)" : ""}`;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#1a1c1b]/30" onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}>
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="meeting-inspector-title"
        onKeyDown={onKeyDown}
        className="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-[#c0c8c4] bg-white p-5 shadow-xl sm:rounded-l-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-medium tabular-nums text-[#50625b]">{heading}</p>
            <h2 id="meeting-inspector-title" className="mt-1 text-lg font-semibold text-[#1a1c1b]">{meeting.title}</h2>
            <p className="mt-1 text-sm tabular-nums text-[#404945]">
              {formatLongDate(meeting.date)}
              {meeting.startsAt ? ` · ${formatTimeRange(meeting.startsAt, meeting.endsAt, zone)} ${zoneAbbreviation(meeting.startsAt, zone)}` : ""}
            </p>
          </div>
          <button ref={closeRef} type="button" onClick={props.onClose} className="rounded-lg border border-[#c0c8c4] px-3 py-1.5 text-sm font-medium text-[#1a1c1b] hover:bg-[#f3f4f1]">
            Close
          </button>
        </div>
        <div className="mt-3"><MeetingStateBadge state={meeting.state} /></div>
        {meeting.state === "awaiting_confirmation" ? (
          <p className="mt-2 text-sm text-[#5c3100]">This meeting is in the past and its delivery is not confirmed.</p>
        ) : null}
        {plannedDiffers ? (
          <p className="mt-2 rounded-lg bg-[#fff0db] px-3 py-2 text-sm text-[#5c3100]">
            Delivered differently from the plan. The planned record is kept in the revision history.
          </p>
        ) : null}

        <section className="mt-5" aria-labelledby="inspector-module">
          <h3 id="inspector-module" className="text-xs font-semibold uppercase tracking-wide text-[#50625b]">Module</h3>
          <p className="mt-1 text-sm text-[#1a1c1b]">{moduleId ? (props.learningModuleLabels.get(moduleId) ?? "Adopted learning module") : "Not part of a module"}</p>
          {siblingMeetings.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm text-[#404945]">
              {siblingMeetings.slice(0, 6).map((other) => (
                <li key={other.key} className="tabular-nums">{meetingSeriesLabel(other)} · {formatLongDate(other.date)}{other.state === "cancelled" ? " · cancelled" : ""}</li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="mt-5" aria-labelledby="inspector-topics">
          <h3 id="inspector-topics" className="text-xs font-semibold uppercase tracking-wide text-[#50625b]">Topic actions</h3>
          {topicActions.length === 0 ? (
            <p className="mt-1 text-sm text-[#404945]">No Topic actions recorded.</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm text-[#1a1c1b]">
              {topicActions.map((action) => (
                <li key={action.id}>
                  <span className="font-mono text-xs tabular-nums text-[#50625b]">{ACTION_LABEL[action.action]}</span>{" "}
                  {props.topicLabels.get(action.topicVersionId) ?? "Topic"}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-5" aria-labelledby="inspector-notes">
          <h3 id="inspector-notes" className="text-xs font-semibold uppercase tracking-wide text-[#50625b]">Notes</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm text-[#1a1c1b]">{revision.summary || "No preparation notes recorded."}</p>
          {detail?.modality ? <p className="mt-1 text-sm text-[#404945]">Modality: {detail.modality}</p> : null}
        </section>

        <section className="mt-5" aria-labelledby="inspector-deadlines">
          <h3 id="inspector-deadlines" className="text-xs font-semibold uppercase tracking-wide text-[#50625b]">Relevant deadlines</h3>
          {deadlines.length === 0 ? (
            <p className="mt-1 text-sm text-[#404945]">No deadlines linked to this meeting.</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm text-[#1a1c1b]">
              {deadlines.map((deadline) => (
                <li key={deadline.key} className="tabular-nums">{deadline.label} · {formatLongDate(deadline.date)} <span className="text-[#50625b]">({deadline.activity.adoptedLabel})</span></li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-5" aria-labelledby="inspector-materials">
          <h3 id="inspector-materials" className="text-xs font-semibold uppercase tracking-wide text-[#50625b]">Materials</h3>
          {materials.status === "loading" ? <p className="mt-1 text-sm text-[#404945]">Loading materials…</p> : null}
          {materials.status === "failed" ? <p className="mt-1 text-sm text-[#5c3100]">Materials could not be loaded.</p> : null}
          {materials.status === "ready" && materials.items.length === 0 ? <p className="mt-1 text-sm text-[#404945]">No materials linked to this meeting’s Topics.</p> : null}
          {materials.items.length > 0 ? (
            <ul className="mt-1 space-y-1 text-sm">
              {materials.items.map((item) => (
                <li key={item.id}><a href={item.uri} target="_blank" rel="noreferrer" className="text-[#1e4d40] underline">{item.title}</a></li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="mt-6 border-t border-[#c0c8c4] pt-4" aria-labelledby="inspector-delivery">
          <h3 id="inspector-delivery" className="text-xs font-semibold uppercase tracking-wide text-[#50625b]">Delivery</h3>
          {!props.editable ? (
            <p className="mt-1 text-sm text-[#404945]">Delivery can be recorded once the Term is active.</p>
          ) : null}
          {canRecord ? (
            <div className="mt-2 space-y-3">
              {meeting.state !== "cancelled" ? (
                <div className="flex flex-wrap gap-2">
                  {meeting.state !== "delivered" ? (
                    <button type="button" ref={(node) => { initiatorButtons.current.confirm = node; }} disabled={busy} onClick={confirmDelivery} className="rounded-lg bg-[#00362a] px-3 py-2 text-sm font-medium text-white disabled:opacity-60">Confirm delivery</button>
                  ) : null}
                  <button type="button" ref={(node) => { initiatorButtons.current.cancel = node; }} disabled={busy} onClick={cancelMeeting} className="rounded-lg border border-[#c0c8c4] px-3 py-2 text-sm font-medium text-[#ba1a1a] hover:bg-[#ffdad6]/40 disabled:opacity-60">Mark cancelled</button>
                </div>
              ) : (
                <p className="text-sm text-[#404945]">Cancelled. The series number and date are kept.</p>
              )}
              {meeting.state !== "cancelled" ? (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-[#1a1c1b]">Correct date or time</legend>
                  <label className="block text-xs text-[#404945]">Start
                    <input aria-label="Meeting start" type="datetime-local" value={moveStart} onChange={(event) => setMoveStart(event.target.value)} className="ml-2 rounded border border-[#c0c8c4] p-1" />
                    <span data-testid="meeting-start-zone" className="ml-2 tabular-nums">{zoneLabel(zone, meeting.startsAt)}</span>
                  </label>
                  <label className="block text-xs text-[#404945]">End
                    <input aria-label="Meeting end" type="datetime-local" value={moveEnd} onChange={(event) => setMoveEnd(event.target.value)} className="ml-2 rounded border border-[#c0c8c4] p-1" />
                    <span data-testid="meeting-end-zone" className="ml-2 tabular-nums">{zoneLabel(zone, meeting.endsAt ?? meeting.startsAt)}</span>
                  </label>
                  <button type="button" ref={(node) => { initiatorButtons.current.move = node; }} disabled={busy} onClick={moveMeeting} className="text-sm font-medium text-[#1e4d40] underline disabled:opacity-60">Preview move</button>
                </fieldset>
              ) : null}
            </div>
          ) : null}
          {preview ? (
            <div className="mt-3 rounded-xl border border-[#8f4e00]/40 bg-[#fff0db] p-3" role="group" aria-label="Review delivery change" ref={reviewRef} tabIndex={-1}>
              <p className="text-sm font-semibold text-[#5c3100]">Review {preview.label.toLowerCase()}</p>
              <p className="mt-1 text-sm text-[#5c3100]">This adds a delivered revision. The plan stays as recorded.</p>
              {preview.issues.map((issue) => <p key={issue} className="mt-1 text-sm text-[#5c3100]">{issue}</p>)}
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={busy} onClick={() => void apply()} className="rounded-lg bg-[#00362a] px-3 py-2 text-sm font-medium text-white disabled:opacity-60">Apply</button>
                <button type="button" disabled={busy} onClick={keepEditing} className="rounded-lg border border-[#c0c8c4] bg-white px-3 py-2 text-sm">Keep editing</button>
              </div>
            </div>
          ) : null}
          {error ? <p role="alert" className="mt-2 text-sm text-[#ba1a1a]">{error}</p> : null}
          <p className="mt-3 text-xs text-[#50625b]">Topic-action corrections are on the daily driver below.</p>
        </section>
      </aside>
    </div>
  );
}
