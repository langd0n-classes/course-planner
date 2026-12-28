"use client";

import { useState, type RefObject } from "react";
import { carriedTo, isNotCovered } from "@/lib/topic-action-delivery";
import { ACTION_LABEL } from "./MeetingInspector";
import { redesignApi } from "@/lib/redesign-api-client";
import type {
  Id, TermActivityDto, TermActivityRevisionPreviewRequest, TermAffectsDto,
} from "@/lib/redesign-contract";
import { requestFromRevision } from "@/lib/term-activity-request";
import type { buildTermDailyDriver } from "@/lib/redesign-workspace";
import { isValidTimeZone } from "@/lib/time-zone";
import { instantToZonedInput, readZonedInput, zoneLabel } from "@/lib/zoned-time";
import BulkConfirmPanel from "./BulkConfirmPanel";
import MeetingCorrections from "./MeetingCorrections";
import TermAffectsSection from "./TermAffectsSection";
import { CORRECTION_BUTTON, CORRECTION_FIELD, CORRECTION_GROUP, CORRECTION_LEGEND, type CorrectionMeeting } from "./correction-ui";

type Props = {
  termId: Id | null;
  today: string;
  /** Meetings that can be corrected, in date order. */
  meetings: CorrectionMeeting[];
  /** The meeting shown first: the next one. */
  defaultMeetingId: Id | null;
  selectedMeetingId?: Id | null;
  onSelectMeeting?: (id: Id) => void;
  nextMilestone: ReturnType<typeof buildTermDailyDriver>["nextMilestone"];
  fallbackZone: string;
  calendarSlots?: { id: string; date: string }[];
  meetingTimeZone?: (activity: TermActivityDto, when?: { startsAt?: string | null; date?: string | null; preferDate?: string | null }) => string;
  topicLabels: Map<Id, string>;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onAnnounce: (message: string) => void;
  onApplied: () => Promise<void>;
};

type Preview = {
  activity: TermActivityDto;
  request: TermActivityRevisionPreviewRequest;
  token: string;
  expected: Id | null;
  issues: string[];
  affects: TermAffectsDto | null;
  label: string;
  requiresPastConfirmation: boolean;
};

/**
 * Corrections to what was delivered. The instructor picks the meeting first; the corrections for that
 * meeting follow, grouped by task. Every correction is previewed and applied through the revision path.
 */
export default function DeliveryCorrections(props: Props) {
  const { meetings, nextMilestone } = props;
  const [localSelection, setLocalSelection] = useState<Id | null>(null);
  const selectedId = props.selectedMeetingId ?? localSelection ?? props.defaultMeetingId;
  const target = meetings.find((meeting) => meeting.activity.id === selectedId) ?? meetings.find((meeting) => meeting.activity.id === props.defaultMeetingId) ?? meetings[0] ?? null;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmedPast, setConfirmedPast] = useState(false);

  const savedMilestoneZone = nextMilestone?.revision.milestones[nextMilestone.milestoneIndex]?.timeZone;
  const milestoneZone = savedMilestoneZone && isValidTimeZone(savedMilestoneZone) ? savedMilestoneZone : props.fallbackZone;
  const milestoneTargetId = nextMilestone ? `${nextMilestone.activity.id}:${nextMilestone.milestoneIndex}` : null;
  const [milestoneOccursAt, setMilestoneOccursAt] = useState({ targetId: milestoneTargetId, value: instantToZonedInput(nextMilestone?.occursAt, milestoneZone) });
  if (milestoneOccursAt.targetId !== milestoneTargetId) setMilestoneOccursAt({ targetId: milestoneTargetId, value: "" });

  const targetZone = (() => {
    if (!target) return props.fallbackZone;
    const detail = target.revision.detail.behaviorFamily === "meeting" ? target.revision.detail : null;
    const slotDate = detail?.calendarSlotId ? (props.calendarSlots?.find((slot) => slot.id === detail.calendarSlotId)?.date.slice(0, 10) ?? null) : null;
    return props.meetingTimeZone?.(target.activity, { startsAt: detail?.startsAt ?? null, preferDate: slotDate }) ?? props.fallbackZone;
  })();
  const targetOrder = target ? `${target.date ?? ""}|${target.startsAt ?? ""}` : "";
  const laterMeetings = target?.date
    ? meetings.filter((meeting) => meeting.date && meeting.state !== "delivered" && meeting.state !== "cancelled" && `${meeting.date}|${meeting.startsAt ?? ""}` > targetOrder)
    : [];

  async function previewCorrection(activity: TermActivityDto, request: TermActivityRevisionPreviewRequest, label: string) {
    const deliveryRequest = { ...request, advancePointer: "delivered" as const };
    try {
      setError(null);
      const response = await redesignApi.previewTermActivityRevision(activity.id, deliveryRequest);
      setConfirmedPast(false);
      setPreview({
        activity, request: deliveryRequest, token: response.previewToken, expected: response.expectedCurrentRevisionId,
        issues: response.impact.issues.map((issue) => issue.message), affects: response.affects ?? null, label,
        requiresPastConfirmation: Boolean(response.requiresPastConfirmation),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to preview correction.");
    }
  }

  async function applyPreview() {
    if (!preview) return;
    try {
      setError(null);
      const response = await redesignApi.applyTermActivityRevision(preview.activity.id, {
        ...preview.request,
        previewToken: preview.token,
        expectedCurrentRevisionId: preview.expected,
        advancePointer: "delivered",
        ...(preview.requiresPastConfirmation ? { confirmedPast: true } : {}),
      });
      setPreview(null);
      props.headingRef.current?.focus();
      props.onAnnounce(`${preview.label} applied: ${response.revision.title}.`);
      await props.onApplied();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to apply correction.");
    }
  }

  function previewMilestoneChange() {
    if (!nextMilestone || !milestoneOccursAt.value) return;
    const request = requestFromRevision(nextMilestone.revision, "Milestone anchor changed during delivery.");
    const occursAt = readZonedInput(milestoneOccursAt.value, nextMilestone.occursAt, milestoneZone);
    if (!occursAt) {
      setError(`Enter a valid milestone time in ${zoneLabel(milestoneZone, nextMilestone.occursAt)}.`);
      return;
    }
    request.milestones = nextMilestone.revision.milestones.map((milestone, milestoneIndex) =>
      milestoneIndex === nextMilestone.milestoneIndex ? { ...milestone, occursAt } : milestone);
    void previewCorrection(nextMilestone.activity, request, "Milestone correction");
  }

  const labelOf = (id: Id) => meetings.find((meeting) => meeting.activity.id === id)?.label ?? "a later meeting";
  const carries = preview?.request.carryForward ?? [];
  // A carried action that stops being "not covered" leaves its planned copy on the later meeting.
  const strandedCarries = preview
    ? (meetings.find((meeting) => meeting.activity.id === preview.activity.id)?.revision.topicActions ?? []).flatMap((saved) => {
        const sent = preview.request.topicActions?.find((entry) => entry.topicVersionId === saved.topicVersionId && entry.action === saved.action);
        const to = carriedTo(saved);
        return to && (!sent || !isNotCovered(sent)) ? [{ saved, to }] : [];
      })
    : [];

  if (!target && !nextMilestone && !props.termId) return null;
  return (
    <div className="mt-4 border-t border-slate-200 pt-3">
      <h3 className="text-sm font-semibold text-slate-900">Delivery corrections</h3>
      {target ? (
        <label className="mt-2 block text-sm text-slate-700">
          Meeting to correct
          <select
            id="today-correct-meeting"
            aria-label="Meeting to correct"
            value={target.activity.id}
            onChange={(event) => { setLocalSelection(event.target.value); props.onSelectMeeting?.(event.target.value); setPreview(null); }}
            className={CORRECTION_FIELD}
          >
            {meetings.map((meeting) => (
              <option key={meeting.activity.id} value={meeting.activity.id}>
                {meeting.label}{meeting.state === "awaiting_confirmation" ? " · awaiting confirmation" : meeting.state === "delivered" ? " · delivered" : ""}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        {target ? (
          <MeetingCorrections
            key={target.activity.id}
            meeting={target}
            laterMeetings={laterMeetings}
            calendarSlots={props.calendarSlots}
            meetingZone={targetZone}
            meetingTimeZone={props.meetingTimeZone}
            topicLabels={props.topicLabels}
            onPreview={(activity, request, label) => void previewCorrection(activity, request, label)}
            onError={setError}
          />
        ) : null}
        <div className="min-w-0 space-y-3">
          {nextMilestone ? (
            <fieldset className={CORRECTION_GROUP}>
              <legend className={CORRECTION_LEGEND}>Milestone</legend>
              <label className="block text-xs text-slate-600">
                Milestone time
                <input
                  aria-label="Milestone time"
                  type="datetime-local"
                  value={milestoneOccursAt.value}
                  onChange={(event) => setMilestoneOccursAt({ targetId: milestoneTargetId, value: event.target.value })}
                  className="ml-2 rounded border border-slate-300 p-1"
                />
                <span data-testid="milestone-zone" className="ml-2 tabular-nums">{zoneLabel(milestoneZone, nextMilestone.occursAt)}</span>
              </label>
              <button type="button" onClick={previewMilestoneChange} className={`mt-2 ${CORRECTION_BUTTON}`}>Preview milestone change</button>
            </fieldset>
          ) : null}
          {props.termId ? <BulkConfirmPanel termId={props.termId} today={props.today} onApplied={props.onApplied} onAnnounce={props.onAnnounce} /> : null}
        </div>
      </div>
      {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}
      {preview ? (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <h3 className="font-semibold text-slate-900">Review delivery correction</h3>
          <p className="mt-1 text-sm text-slate-700">{preview.label} will create a new delivered revision; the plan remains unchanged.</p>
          {carries.map((carry) => (
            <p key={`${carry.topicVersionId}:${carry.action}`} className="mt-1 text-sm text-slate-800">
              {props.topicLabels.get(carry.topicVersionId) ?? "Topic"} ({ACTION_LABEL[carry.action]}) will be planned on {labelOf(carry.targetTermActivityId)}.
            </p>
          ))}
          {strandedCarries.map(({ saved, to }) => (
            <p key={`${saved.topicVersionId}:${saved.action}`} role="alert" className="mt-1 text-sm text-amber-900">
              Warning: {props.topicLabels.get(saved.topicVersionId) ?? "Topic"} ({ACTION_LABEL[saved.action]}) was carried to {labelOf(to)}. This change does not remove the planned copy there; remove it from that meeting separately.
            </p>
          ))}
          {preview.issues.map((issue) => <p key={issue} className="mt-1 text-sm text-amber-900">{issue}</p>)}
          {preview.affects ? <div className="mt-3"><TermAffectsSection affects={preview.affects} /></div> : null}
          {preview.requiresPastConfirmation ? (
            <label className="mt-3 flex items-start gap-2 text-sm text-slate-900">
              <input type="checkbox" checked={confirmedPast} onChange={(event) => setConfirmedPast(event.target.checked)} className="mt-1" />
              <span>This changes a meeting that has already happened. I am correcting the record.</span>
            </label>
          ) : null}
          <div className="mt-3 flex gap-3">
            <button
              type="button"
              onClick={() => void applyPreview()}
              disabled={preview.requiresPastConfirmation && !confirmedPast}
              className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              Apply correction
            </button>
            <button type="button" onClick={() => { setPreview(null); props.headingRef.current?.focus(); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              Keep editing
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
