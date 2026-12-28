"use client";

import { useState } from "react";
import type { CoverageLevel, TermActivityCarryForward, TermActivityDto, TermActivityRevisionPreviewRequest } from "@/lib/redesign-contract";
import { carriedTo, isNotCovered, withCoverage } from "@/lib/topic-action-delivery";
import { localDate } from "@/lib/term-revision-rules";
import { requestFromRevision } from "@/lib/term-activity-request";
import { instantToZonedInput, readZonedInput, zoneLabel } from "@/lib/zoned-time";
import { ACTION_LABEL } from "./MeetingInspector";
import { CORRECTION_BUTTON, CORRECTION_FIELD, CORRECTION_GROUP, CORRECTION_LEGEND, type CorrectionMeeting } from "./correction-ui";

type Props = {
  meeting: CorrectionMeeting;
  /** Meetings that can take a carried Topic action, in date order. */
  laterMeetings: CorrectionMeeting[];
  calendarSlots?: { id: string; date: string }[];
  meetingZone: string;
  meetingTimeZone?: (activity: TermActivityDto, when?: { startsAt?: string | null; date?: string | null; preferDate?: string | null }) => string;
  topicLabels: Map<string, string>;
  onPreview: (activity: TermActivityDto, request: TermActivityRevisionPreviewRequest, label: string) => void;
  onError: (message: string | null) => void;
};

type CoverageRow = { covered: boolean; carryTo: string };

/** The corrections for one meeting. The parent keys this by meeting, so each meeting starts with its own fields. */
export default function MeetingCorrections({ meeting: target, laterMeetings, calendarSlots, meetingZone, meetingTimeZone, topicLabels, onPreview, onError }: Props) {
  const { activity, revision } = target;
  const detail = revision.detail.behaviorFamily === "meeting" ? revision.detail : null;
  const [moveStartsAt, setMoveStartsAt] = useState(instantToZonedInput(detail?.startsAt, meetingZone));
  const [moveEndsAt, setMoveEndsAt] = useState(instantToZonedInput(detail?.endsAt, meetingZone));
  const [topicAction, setTopicAction] = useState<CoverageLevel>("practiced");
  const [selected, setSelected] = useState({ versionId: revision.topicActions[0]?.topicVersionId ?? "", action: (revision.topicActions[0]?.action ?? "practiced") as CoverageLevel });
  const [topicVersionId, setTopicVersionId] = useState("");
  const [coverage, setCoverage] = useState<Record<string, CoverageRow>>(() => Object.fromEntries(
    revision.topicActions.map((action) => [action.id, { covered: !isNotCovered(action), carryTo: carriedTo(action) ?? "" }]),
  ));
  const selectedEntry = revision.topicActions.find((action) => action.topicVersionId === selected.versionId && action.action === selected.action);
  const label = (versionId: string) => topicLabels.get(versionId) ?? versionId;
  // Covered or not covered is a record of teaching, so it applies once the meeting has been held.
  const held = target.state === "delivered" || target.state === "awaiting_confirmation";

  function previewCancellation() {
    if (!detail) return;
    const request = requestFromRevision(revision, "Canceled during delivery.");
    request.detail = { ...detail, status: "canceled" };
    onPreview(activity, request, "Delivery correction");
  }

  function previewMove() {
    if (!detail || !moveStartsAt) return;
    const request = requestFromRevision(revision, "Meeting moved during delivery.");
    const startsAt = readZonedInput(moveStartsAt, detail.startsAt, meetingZone);
    const endsAt = moveEndsAt ? readZonedInput(moveEndsAt, detail.endsAt, meetingZone) : detail.endsAt;
    if (!startsAt || !endsAt) {
      onError(`Enter valid meeting start and end times in ${zoneLabel(meetingZone, detail.startsAt)}. A time the clock change skips is not valid.`);
      return;
    }
    // The typed date picks the pattern when the new time fits more than one zone.
    const typedDate = moveStartsAt.slice(0, 10);
    request.detail = {
      ...detail,
      startsAt,
      endsAt,
      calendarSlotId: calendarSlots?.find((slot) => slot.date.slice(0, 10) === localDate(startsAt, meetingTimeZone?.(activity, { startsAt, preferDate: typedDate }) ?? meetingZone))?.id ?? null,
    };
    if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
      onError("The moved meeting must end after it starts.");
      return;
    }
    onPreview(activity, request, "Meeting move");
  }

  const isSelected = (action: { topicVersionId: string; action: string }) =>
    action.topicVersionId === selectedEntry?.topicVersionId && action.action === selectedEntry?.action;

  function previewTopicChange(remove = false) {
    const request = requestFromRevision(revision, "Delivered Topic action changed.");
    const existing = request.topicActions?.find(isSelected);
    if (existing && remove) request.topicActions = request.topicActions?.filter((action) => !isSelected(action));
    else if (existing) request.topicActions = request.topicActions?.map((action) => (isSelected(action) ? { ...action, action: topicAction } : action));
    onPreview(activity, request, "Topic-action correction");
  }

  function previewTopicAddition() {
    if (!topicVersionId) return;
    const request = requestFromRevision(revision, "Delivered Topic action added.");
    request.topicActions = [...(request.topicActions ?? []), { topicVersionId, action: topicAction, notes: null, provenance: null }];
    onPreview(activity, request, "Topic-action correction");
  }

  function previewCoverage() {
    const request = requestFromRevision(revision, "Topic coverage recorded.");
    const carryForward: TermActivityCarryForward[] = [];
    request.topicActions = revision.topicActions.map((action) => {
      const row = coverage[action.id] ?? { covered: true, carryTo: "" };
      const kept = { topicVersionId: action.topicVersionId, action: action.action, notes: action.notes, provenance: action.provenance };
      // A carry that is already recorded is not made again; the target already plans the action.
      if (!row.covered && row.carryTo && row.carryTo !== carriedTo(action)) {
        carryForward.push({ topicVersionId: action.topicVersionId, action: action.action, targetTermActivityId: row.carryTo });
      }
      return { ...kept, provenance: withCoverage(action.provenance, row.covered, row.covered ? null : row.carryTo || carriedTo(action)) };
    });
    if (carryForward.length) request.carryForward = carryForward;
    onPreview(activity, request, "Topic coverage");
  }

  const setRow = (id: string, change: Partial<CoverageRow>) =>
    setCoverage((current) => ({ ...current, [id]: { ...(current[id] ?? { covered: true, carryTo: "" }), ...change } }));

  return (
    <div className="min-w-0 space-y-3">
      <h4 className="text-sm font-medium text-slate-900">Meeting</h4>

      <fieldset className={CORRECTION_GROUP}>
        <legend className={CORRECTION_LEGEND}>What was covered</legend>
        {held && revision.topicActions.length ? (
          <>
            <ul className="space-y-2">
              {revision.topicActions.map((action) => {
                const row = coverage[action.id] ?? { covered: true, carryTo: "" };
                return (
                  <li key={action.id}>
                    <fieldset>
                      <legend className="text-xs text-slate-700">{label(action.topicVersionId)} · {ACTION_LABEL[action.action]}</legend>
                      <label className="mr-3 text-sm">
                        <input type="radio" name={`coverage-${action.id}`} checked={row.covered} onChange={() => setRow(action.id, { covered: true })} /> Covered
                      </label>
                      <label className="text-sm">
                        <input type="radio" name={`coverage-${action.id}`} checked={!row.covered} onChange={() => setRow(action.id, { covered: false })} /> Not covered
                      </label>
                      {!row.covered ? (
                        <label className="mt-1 block text-xs text-slate-600">
                          {carriedTo(action) ? "Carried to" : "Carry to"}
                          <select
                            aria-label={`Carry ${label(action.topicVersionId)} to`}
                            value={row.carryTo}
                            disabled={Boolean(carriedTo(action))}
                            onChange={(event) => setRow(action.id, { carryTo: event.target.value })}
                            className={CORRECTION_FIELD}
                          >
                            <option value="">Do not carry</option>
                            {laterMeetings.map((later) => <option key={later.activity.id} value={later.activity.id}>{later.label}</option>)}
                          </select>
                        </label>
                      ) : null}
                    </fieldset>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-xs text-slate-600">The plan stays as it was. A carried Topic action becomes a new planned action on the later meeting.</p>
            <button type="button" onClick={previewCoverage} className={`mt-2 ${CORRECTION_BUTTON}`}>Preview coverage</button>
          </>
        ) : (
          <p className="text-sm text-slate-600">
            {held ? "This meeting has no Topic actions to record." : "Coverage can be recorded once the meeting has been held."}
          </p>
        )}
      </fieldset>

      <fieldset className={CORRECTION_GROUP}>
        <legend className={CORRECTION_LEGEND}>Cancel or move</legend>
        <div className="space-y-2">
          <button type="button" onClick={previewCancellation} className={CORRECTION_BUTTON}>Preview cancellation</button>
          <label className="block text-xs text-slate-600">
            Move start
            <input aria-label="Move meeting start" type="datetime-local" value={moveStartsAt} onChange={(event) => setMoveStartsAt(event.target.value)} className={CORRECTION_FIELD} />
            <span data-testid="move-start-zone" className="ml-2 tabular-nums">{zoneLabel(meetingZone, detail?.startsAt)}</span>
          </label>
          <label className="block text-xs text-slate-600">
            Move end
            <input aria-label="Move meeting end" type="datetime-local" value={moveEndsAt} onChange={(event) => setMoveEndsAt(event.target.value)} className={CORRECTION_FIELD} />
            <span data-testid="move-end-zone" className="ml-2 tabular-nums">{zoneLabel(meetingZone, detail?.endsAt ?? detail?.startsAt)}</span>
          </label>
          <button type="button" onClick={previewMove} className={CORRECTION_BUTTON}>Preview move</button>
        </div>
      </fieldset>

      <fieldset className={CORRECTION_GROUP}>
        <legend className={CORRECTION_LEGEND}>Topic actions</legend>
        <div className="space-y-2">
          <label className="block text-xs text-slate-600">
            Current Topic action
            <select
              aria-label="Current Topic action"
              value={selectedEntry?.id ?? ""}
              onChange={(event) => {
                const chosen = revision.topicActions.find((action) => action.id === event.target.value);
                if (chosen) setSelected({ versionId: chosen.topicVersionId, action: chosen.action });
              }}
              className={CORRECTION_FIELD}
            >
              {revision.topicActions.map((action) => (
                <option key={action.id} value={action.id}>{label(action.topicVersionId)} ({action.action})</option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-slate-600">
            Delivered Topic action
            <select aria-label="Delivered Topic action" value={topicAction} onChange={(event) => setTopicAction(event.target.value as CoverageLevel)} className={CORRECTION_FIELD}>
              <option value="introduced">Introduced</option>
              <option value="practiced">Practiced</option>
              <option value="assessed">Assessed</option>
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => previewTopicChange()} disabled={!revision.topicActions.length} className={CORRECTION_BUTTON}>Preview Topic action</button>
            <button type="button" onClick={() => previewTopicChange(true)} disabled={!revision.topicActions.length} className={CORRECTION_BUTTON}>Preview remove Topic action</button>
          </div>
          <p className="text-xs text-slate-600">Removing an action deletes it from the record. To record an action that was not taught, use What was covered.</p>
          <label className="block text-xs text-slate-600">
            Add Topic action
            <select id="today-add-topic-action" aria-label="Add Topic action" value={topicVersionId} onChange={(event) => setTopicVersionId(event.target.value)} className={CORRECTION_FIELD}>
              <option value="">Choose a Topic</option>
              {[...topicLabels.entries()].map(([id, text]) => <option key={id} value={id}>{text}</option>)}
            </select>
          </label>
          <button type="button" onClick={previewTopicAddition} className={CORRECTION_BUTTON}>Preview add Topic action</button>
        </div>
      </fieldset>
    </div>
  );
}
