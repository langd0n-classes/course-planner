"use client";

import { formatCalendarDateTime } from "@/lib/calendar-date-format";

import { useMemo, useRef, useState } from "react";
import { redesignApi } from "@/lib/redesign-api-client";
import type {
  Id,
  TermActivityDto,
  TermActivityRevisionDto,
  TermActivityRevisionPreviewRequest,
  TermAffectsDto,
  TermCalendarExceptionDto,
} from "@/lib/redesign-contract";
import type { TermCalendarModel } from "@/lib/term-calendar";
import { isTermMeetingCancelled } from "@/lib/term-calendar-exceptions";
import { isUndatedMeeting, localDate } from "@/lib/term-revision-rules";
import { buildTermDailyDriver } from "@/lib/redesign-workspace";
import { requestFromRevision } from "@/lib/term-activity-request";
import { isValidTimeZone } from "@/lib/time-zone";
import { instantToZonedInput, readZonedInput, zoneLabel } from "@/lib/zoned-time";

import TermAffectsSection from "./TermAffectsSection";
import TermPlanChanges from "./TermPlanChanges";

type Props = {
  calendar?: TermCalendarModel;
  exceptions?: TermCalendarExceptionDto[];
  onPlaceMeetings?: () => void;
  calendarSlots?: { id: string; date: string }[];
  termActivities: TermActivityDto[];
  revisionsByTermActivityId: Record<
    Id,
    {
      planned: TermActivityRevisionDto | null;
      delivered: TermActivityRevisionDto | null;
    }
  >;
  today: string;
  timeZone?: string | null;
  /** The zone a meeting's times are read in (its pattern's zone); falls back to `timeZone`. */
  meetingTimeZone?: (activity: TermActivityDto, when?: { startsAt?: string | null; date?: string | null; preferDate?: string | null }) => string;
  learningModuleLabels: Map<Id, string>;
  topicLabels: Map<Id, string>;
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
};

export default function ActiveTermDailyDriver(props: Props) {
  const driver = useMemo(
    () =>
      buildTermDailyDriver({
        termActivities: props.termActivities,
        revisionsByTermActivityId: props.revisionsByTermActivityId,
        today: props.today,
        timeZone: props.timeZone,
        calendar: props.calendar,
      }),
    [props.termActivities, props.revisionsByTermActivityId, props.today, props.timeZone, props.calendar],
  );
  const meeting = driver.nextMeeting;
  const nextMilestone = driver.nextMilestone;
  const fallbackZone = props.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const changes = driver.changedActivityIds.flatMap((id) => {
    const { planned, delivered } = props.revisionsByTermActivityId[id];
    return planned && delivered ? [{ planned, delivered }] : [];
  });
  const meetingStartsAt = meeting?.revision.detail.behaviorFamily === "meeting" ? meeting.revision.detail.startsAt : null;
  // The saved slot's date decides between patterns that both fit the start instant, as the calendar does.
  const savedSlotId = meeting?.revision.detail.behaviorFamily === "meeting" ? meeting.revision.detail.calendarSlotId : null;
  const savedSlotDate = savedSlotId ? (props.calendarSlots?.find((slot) => slot.id === savedSlotId)?.date.slice(0, 10) ?? null) : null;
  const meetingZone = meeting ? (props.meetingTimeZone?.(meeting.activity, { startsAt: meetingStartsAt, preferDate: savedSlotDate }) ?? fallbackZone) : fallbackZone;
  const savedMilestoneZone = nextMilestone?.revision.milestones[nextMilestone.milestoneIndex]?.timeZone;
  const milestoneZone = savedMilestoneZone && isValidTimeZone(savedMilestoneZone) ? savedMilestoneZone : fallbackZone;
  const meetingDetail = meeting?.revision.detail.behaviorFamily === "meeting" ? meeting.revision.detail : null;
  const [preview, setPreview] = useState<Preview | null>(null);
  // The Apply and Keep editing buttons leave the page with the review panel; focus goes to the heading.
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState<string | null>(null);
  const meetingTargetId = meeting?.activity.id ?? null;
  const milestoneTargetId = nextMilestone ? `${nextMilestone.activity.id}:${nextMilestone.milestoneIndex}` : null;
  const [moveStartsAt, setMoveStartsAt] = useState({ targetId: meetingTargetId, value: instantToZonedInput(meetingDetail?.startsAt, meetingZone) });
  const [moveEndsAt, setMoveEndsAt] = useState({ targetId: meetingTargetId, value: instantToZonedInput(meetingDetail?.endsAt, meetingZone) });
  const [milestoneOccursAt, setMilestoneOccursAt] = useState({ targetId: milestoneTargetId, value: instantToZonedInput(nextMilestone?.occursAt, milestoneZone) });
  if (moveStartsAt.targetId !== meetingTargetId) setMoveStartsAt({ targetId: meetingTargetId, value: instantToZonedInput(meetingDetail?.startsAt, meetingZone) });
  if (moveEndsAt.targetId !== meetingTargetId) setMoveEndsAt({ targetId: meetingTargetId, value: instantToZonedInput(meetingDetail?.endsAt, meetingZone) });
  if (milestoneOccursAt.targetId !== milestoneTargetId) setMilestoneOccursAt({ targetId: milestoneTargetId, value: "" });
  const [topicAction, setTopicAction] = useState<
    "introduced" | "practiced" | "assessed"
  >("practiced");
  const [selectedTopicActionVersionId, setSelectedTopicActionVersionId] = useState(meeting?.revision.topicActions[0]?.topicVersionId ?? "");
  const [selectedTopicAction, setSelectedTopicAction] = useState<"introduced" | "practiced" | "assessed">(meeting?.revision.topicActions[0]?.action ?? "practiced");
  const [topicVersionId, setTopicVersionId] = useState("");
  const selectedTopicActionEntry = meeting?.revision.topicActions.find((action) => action.topicVersionId === selectedTopicActionVersionId && action.action === selectedTopicAction);

  async function previewCorrection(
    activity: TermActivityDto,
    request: TermActivityRevisionPreviewRequest,
    label: string,
  ) {
    const deliveryRequest = { ...request, advancePointer: "delivered" as const };
    try {
      setError(null);
      const response = await redesignApi.previewTermActivityRevision(
        activity.id,
        deliveryRequest,
      );
      setPreview({
        activity,
        request: deliveryRequest,
        token: response.previewToken,
        expected: response.expectedCurrentRevisionId,
        issues: response.impact.issues.map((issue) => issue.message),
        affects: response.affects ?? null,
        label,
      });
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to preview correction.",
      );
    }
  }

  async function applyPreview() {
    if (!preview) return;
    try {
      setError(null);
      const response = await redesignApi.applyTermActivityRevision(
        preview.activity.id,
        {
          ...preview.request,
          previewToken: preview.token,
          expectedCurrentRevisionId: preview.expected,
          advancePointer: "delivered",
        },
      );
      setPreview(null);
      headingRef.current?.focus();
      setAnnouncement(`${preview.label} applied: ${response.revision.title}.`);
      await props.onApplied();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to apply correction.",
      );
    }
  }

  function previewCancellation() {
    if (!meeting || meeting.revision.detail.behaviorFamily !== "meeting")
      return;
    const request = requestFromRevision(
      meeting.revision,
      "Canceled during delivery.",
    );
    request.detail = { ...meeting.revision.detail, status: "canceled" };
    void previewCorrection(meeting.activity, request, "Delivery correction");
  }

  function previewMove() {
    if (
      !meeting ||
      meeting.revision.detail.behaviorFamily !== "meeting" ||
      !moveStartsAt.value
    )
      return;
    const request = requestFromRevision(
      meeting.revision,
      "Meeting moved during delivery.",
    );
    const startsAt = readZonedInput(moveStartsAt.value, meeting.revision.detail.startsAt, meetingZone);
    const endsAt = moveEndsAt.value ? readZonedInput(moveEndsAt.value, meeting.revision.detail.endsAt, meetingZone) : meeting.revision.detail.endsAt;
    if (!startsAt || !endsAt) {
      setError(`Enter valid meeting start and end times in ${zoneLabel(meetingZone, meeting.revision.detail.startsAt)}. A time the clock change skips is not valid.`);
      return;
    }
    // The typed date picks the pattern when the new time fits more than one zone.
    const typedDate = moveStartsAt.value.slice(0, 10);
    request.detail = {
      ...meeting.revision.detail,
      startsAt,
      endsAt,
      calendarSlotId: props.calendarSlots?.find(slot => slot.date.slice(0, 10) === localDate(startsAt, props.meetingTimeZone?.(meeting.activity, { startsAt, preferDate: typedDate }) ?? meetingZone))?.id ?? null,
    };
    if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
      setError("The moved meeting must end after it starts.");
      return;
    }
    void previewCorrection(meeting.activity, request, "Meeting move");
  }

  function previewMilestoneChange() {
    if (!nextMilestone || !milestoneOccursAt.value) return;
    const request = requestFromRevision(
      nextMilestone.revision,
      "Milestone anchor changed during delivery.",
    );
    const occursAt = readZonedInput(milestoneOccursAt.value, nextMilestone.occursAt, milestoneZone);
    if (!occursAt) {
      setError(`Enter a valid milestone time in ${zoneLabel(milestoneZone, nextMilestone.occursAt)}.`);
      return;
    }
    request.milestones = nextMilestone.revision.milestones.map((milestone, milestoneIndex) =>
      milestoneIndex === nextMilestone.milestoneIndex
        ? { ...milestone, occursAt }
        : milestone,
    );
    void previewCorrection(
      nextMilestone.activity,
      request,
      "Milestone correction",
    );
  }

  function previewTopicChange(remove = false) {
    if (!meeting) return;
    const request = requestFromRevision(
      meeting.revision,
      "Delivered Topic action changed.",
    );
    const existing = request.topicActions?.find(
      (action) => action.topicVersionId === selectedTopicActionEntry?.topicVersionId && action.action === selectedTopicActionEntry?.action,
    );
    if (existing && remove)
      request.topicActions = request.topicActions?.filter(
        (action) => !(action.topicVersionId === selectedTopicActionEntry?.topicVersionId && action.action === selectedTopicActionEntry?.action),
      );
    else if (existing)
      request.topicActions = request.topicActions?.map((action) =>
          action.topicVersionId === selectedTopicActionEntry?.topicVersionId && action.action === selectedTopicActionEntry?.action
          ? { ...action, action: topicAction }
          : action,
      );
    void previewCorrection(
      meeting.activity,
      request,
      "Topic-action correction",
    );
  }

  function previewTopicAddition() {
    if (!meeting || !topicVersionId) return;
    const request = requestFromRevision(
      meeting.revision,
      "Delivered Topic action added.",
    );
    request.topicActions = [
      ...(request.topicActions ?? []),
      { topicVersionId, action: topicAction, notes: null, provenance: null },
    ];
    void previewCorrection(
      meeting.activity,
      request,
      "Topic-action correction",
    );
  }

  return (
    <section
      className="rounded-2xl border border-sky-200 bg-white p-4 shadow-sm"
      aria-labelledby="daily-driver-heading"
    >
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <h2
        id="daily-driver-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-2xl font-semibold text-slate-950"
      >
        Today
      </h2>
      <div className="mt-3 grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.2fr_1fr_1fr]">
        <div className="rounded-2xl bg-sky-50 p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-sky-800">
            Next meeting
          </p>
          {meeting ? (
            <>
              <p className="mt-2 font-semibold text-slate-950">
                {meeting.revision.title}
              </p>
              <p className="text-sm text-slate-600">
                {meetingStartsAt
                  ? formatCalendarDateTime(meetingStartsAt, meetingZone)
                  : ""}{" "}
                · meeting {meeting.meetingOrdinal} of {driver.totalMeetings}
              </p>
              <p className="mt-2 text-sm text-slate-700">
                {meeting.revision.summary || "No preparation notes recorded."}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-slate-600">
              No future meeting is scheduled.
              {props.onPlaceMeetings && props.termActivities.some(activity => {
                const revision = props.revisionsByTermActivityId[activity.id]?.planned;
                return !activity.archivedAt && revision?.detail.behaviorFamily === "meeting" && !isTermMeetingCancelled(activity, revision) && isUndatedMeeting({ delivered: props.revisionsByTermActivityId[activity.id]?.delivered, planned: revision.detail });
              }) ? <button type="button" onClick={props.onPlaceMeetings} className="mt-2 block text-sm font-medium text-sky-800 underline">Place meetings on the calendar</button> : null}
            </p>
          )}
        </div>
        <TermPlanChanges changes={changes} exceptions={props.exceptions ?? []} calendarSlots={props.calendarSlots ?? []}
          topicLabels={props.topicLabels} timeZoneFor={(revision) => {
          const activity = props.termActivities.find(({ id }) => id === revision.termActivityId);
          if (!activity || revision.detail.behaviorFamily !== "meeting") return fallbackZone;
          const detail = revision.detail;
          const slotDate = props.calendarSlots?.find(({ id }) => id === detail.calendarSlotId)?.date.slice(0, 10);
          return props.meetingTimeZone?.(activity, { startsAt: detail.startsAt, preferDate: slotDate }) ?? fallbackZone;
        }} />
        <div className="rounded-2xl bg-slate-50 p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Next due or release
          </p>
          {nextMilestone ? (
            <>
              <p className="mt-2 font-semibold text-slate-950">
                {nextMilestone.label}
              </p>
              <p className="text-sm text-slate-600">{formatCalendarDateTime(nextMilestone.occursAt, milestoneZone)}</p>
            </>
          ) : (
            <p className="mt-2 text-sm text-slate-600">
              No upcoming milestone is anchored.
            </p>
          )}
        </div>
        <div className="rounded-2xl bg-slate-50 p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Current learning module
          </p>
          <p className="mt-2 font-semibold text-slate-950">
            {driver.currentLearningModuleId
              ? (props.learningModuleLabels.get(
                  driver.currentLearningModuleId,
                ) ?? "Adopted learning module")
              : "Cross-cutting or unassigned"}
          </p>
          <p className="mt-4 text-xs font-medium uppercase tracking-wide text-slate-500">
            Active topics
          </p>
          {meeting?.revision.topicActions.length ? (
            <ul className="mt-1 space-y-1 text-sm text-slate-700">
              {meeting.revision.topicActions.map(({ id, topicVersionId, action }) => (
                <li key={id}><p>{props.topicLabels.get(topicVersionId) ?? topicVersionId} · {action}</p></li>
              ))}
            </ul>
          ) : <p className="mt-1 text-sm text-slate-700">No Topic actions recorded.</p>}
        </div>
      </div>
      {meeting || nextMilestone ? (
        <div className="mt-4 border-t border-slate-200 pt-3">
          <h3 className="text-sm font-semibold text-slate-900">Delivery corrections</h3>
          <div className="mt-2 grid gap-4 md:grid-cols-2">
            {meeting ? (
              <div className="min-w-0 space-y-2">
                <h4 className="text-sm font-medium text-slate-900">Meeting</h4>
                <button
                  type="button"
                  onClick={previewCancellation}
                  className="text-sm font-medium text-sky-800 underline"
                >
                  Preview cancellation
                </button>
                <label className="block text-xs text-slate-600">
                  Current Topic action
                  <select
                    aria-label="Current Topic action"
                    value={selectedTopicActionEntry?.id ?? ""}
                    onChange={(event) => {
                      const selected = meeting.revision.topicActions.find((action) => action.id === event.target.value);
                      if (selected) {
                        setSelectedTopicActionVersionId(selected.topicVersionId);
                        setSelectedTopicAction(selected.action);
                      }
                    }}
                    className="mt-1 block max-w-full rounded border border-slate-300 p-1 sm:ml-2 sm:mt-0 sm:inline-block"
                  >
                    {meeting.revision.topicActions.map((action) => (
                      <option key={action.id} value={action.id}>
                        {props.topicLabels.get(action.topicVersionId) ?? action.topicVersionId} ({action.action})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs text-slate-600">
                  Move start
                  <input
                    aria-label="Move meeting start"
                    type="datetime-local"
                    value={moveStartsAt.value}
                    onChange={(event) => setMoveStartsAt({ targetId: meetingTargetId, value: event.target.value })}
                    className="mt-1 block max-w-full rounded border border-slate-300 p-1 sm:ml-2 sm:mt-0 sm:inline-block"
                  />
                  <span data-testid="move-start-zone" className="ml-2 tabular-nums">{zoneLabel(meetingZone, meetingDetail?.startsAt)}</span>
                </label>
                <label className="block text-xs text-slate-600">
                  Move end
                  <input
                    aria-label="Move meeting end"
                    type="datetime-local"
                    value={moveEndsAt.value}
                    onChange={(event) => setMoveEndsAt({ targetId: meetingTargetId, value: event.target.value })}
                    className="mt-1 block max-w-full rounded border border-slate-300 p-1 sm:ml-2 sm:mt-0 sm:inline-block"
                  />
                  <span data-testid="move-end-zone" className="ml-2 tabular-nums">{zoneLabel(meetingZone, meetingDetail?.endsAt ?? meetingDetail?.startsAt)}</span>
                </label>
                <button
                  type="button"
                  onClick={previewMove}
                  className="text-sm font-medium text-sky-800 underline"
                >
                  Preview move
                </button>
                <label className="block text-xs text-slate-600">
                  Delivered Topic action
                  <select
                    aria-label="Delivered Topic action"
                    value={topicAction}
                    onChange={(event) =>
                      setTopicAction(event.target.value as typeof topicAction)
                    }
                    className="mt-1 block max-w-full rounded border border-slate-300 p-1 sm:ml-2 sm:mt-0 sm:inline-block"
                  >
                    <option value="introduced">Introduced</option>
                    <option value="practiced">Practiced</option>
                    <option value="assessed">Assessed</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => previewTopicChange()}
                  disabled={!meeting.revision.topicActions.length}
                  className="text-sm font-medium text-sky-800 underline"
                >
                  Preview Topic action
                </button>
                <button
                  type="button"
                  onClick={() => previewTopicChange(true)}
                  disabled={!meeting.revision.topicActions.length}
                  className="text-sm font-medium text-sky-800 underline"
                >
                  Preview remove Topic action
                </button>
                <label className="block text-xs text-slate-600">
                  Add Topic action
                  <select
                    id="today-add-topic-action"
                    aria-label="Add Topic action"
                    value={topicVersionId}
                    onChange={(event) =>
                      setTopicVersionId(event.target.value)
                    }
                    className="mt-1 block max-w-full rounded border border-slate-300 p-1 sm:ml-2 sm:mt-0 sm:inline-block"
                  >
                    <option value="">Choose a Topic</option>
                    {[...props.topicLabels.entries()].map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={previewTopicAddition}
                  className="text-sm font-medium text-sky-800 underline"
                >
                  Preview add Topic action
                </button>
              </div>
            ) : null}
            {nextMilestone ? (
              <div>
                <h4 className="text-sm font-medium text-slate-900">Milestone</h4>
                <label className="mt-3 block text-xs text-slate-600">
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
                <button
                  type="button"
                  onClick={previewMilestoneChange}
                  className="mt-2 text-sm font-medium text-sky-800 underline"
                >
                  Preview milestone change
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}
      {preview ? (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <h3 className="font-semibold text-slate-900">
            Review delivery correction
          </h3>
          <p className="mt-1 text-sm text-slate-700">
            {preview.label} will create a new delivered revision; the plan
            remains unchanged.
          </p>
          {preview.issues.map((issue) => (
            <p key={issue} className="mt-1 text-sm text-amber-900">
              {issue}
            </p>
          ))}
          {preview.affects ? <div className="mt-3"><TermAffectsSection affects={preview.affects} /></div> : null}
          <div className="mt-3 flex gap-3">
            <button
              type="button"
              onClick={() => void applyPreview()}
              className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white"
            >
              Apply correction
            </button>
            <button
              type="button"
              onClick={() => { setPreview(null); headingRef.current?.focus(); }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              Keep editing
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
