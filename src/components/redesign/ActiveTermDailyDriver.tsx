"use client";

import { formatCalendarDateTime } from "@/lib/calendar-date-format";

import { useMemo, useRef, useState } from "react";
import type {
  Id,
  TermActivityDto,
  TermActivityRevisionDto,
  TermCalendarExceptionDto,
} from "@/lib/redesign-contract";
import { meetingSeriesLabel, type TermCalendarModel } from "@/lib/term-calendar";
import { isTermMeetingCancelled } from "@/lib/term-calendar-exceptions";
import { isUndatedMeeting } from "@/lib/term-revision-rules";
import { buildTermDailyDriver } from "@/lib/redesign-workspace";
import { isValidTimeZone } from "@/lib/time-zone";

import { isNotCovered } from "@/lib/topic-action-delivery";
import DeliveryCorrections from "./DeliveryCorrections";
import TermPlanChanges from "./TermPlanChanges";
import type { CorrectionMeeting } from "./correction-ui";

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
  /** The meeting the corrections open on; the next meeting when unset. */
  correctionTargetId?: Id | null;
  onCorrectionTargetChange?: (id: Id) => void;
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
  const [announcement, setAnnouncement] = useState("");
  // The Apply and Keep editing buttons leave the page with the review panel; focus goes to the heading.
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const meetingStartsAt = meeting?.revision.detail.behaviorFamily === "meeting" ? meeting.revision.detail.startsAt : null;
  const meetingZone = meeting
    ? (props.meetingTimeZone?.(meeting.activity, {
      startsAt: meetingStartsAt,
      // The saved slot's date decides between patterns that both fit the start instant, as the calendar does.
      preferDate: meeting.revision.detail.behaviorFamily === "meeting" && meeting.revision.detail.calendarSlotId
        ? (props.calendarSlots?.find((slot) => slot.id === (meeting.revision.detail as { calendarSlotId: string }).calendarSlotId)?.date.slice(0, 10) ?? null)
        : null,
    }) ?? fallbackZone)
    : fallbackZone;
  const savedMilestoneZone = nextMilestone?.revision.milestones[nextMilestone.milestoneIndex]?.timeZone;
  const milestoneZone = savedMilestoneZone && isValidTimeZone(savedMilestoneZone) ? savedMilestoneZone : fallbackZone;
  const termId = props.termActivities[0]?.termId ?? null;
  // Any live meeting can be corrected; without the calendar only the next meeting is known.
  const correctionMeetings: CorrectionMeeting[] = props.calendar
    ? props.calendar.meetings
      .filter((candidate) => candidate.state !== "cancelled")
      .map((candidate) => ({
        activity: candidate.activity, revision: candidate.revision, date: candidate.date, state: candidate.state,
        label: `${meetingSeriesLabel(candidate)} · ${candidate.date}`, startsAt: candidate.startsAt,
      }))
    : meeting
      ? [{ activity: meeting.activity, revision: meeting.revision, date: null, state: null, label: `Next meeting: ${meeting.revision.title}`, startsAt: meetingStartsAt }]
      : [];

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
          topicLabels={props.topicLabels} meetingLabels={new Map(correctionMeetings.map((entry) => [entry.activity.id, entry.label]))} timeZoneFor={(revision) => {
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
              {meeting.revision.topicActions.map((topicAction) => { const { id, topicVersionId, action } = topicAction; return (
                <li key={id}><p>{props.topicLabels.get(topicVersionId) ?? topicVersionId} · {action}{isNotCovered(topicAction) ? " · not covered" : ""}</p></li>
              ); })}
            </ul>
          ) : <p className="mt-1 text-sm text-slate-700">No Topic actions recorded.</p>}
        </div>
      </div>
      {meeting || nextMilestone || termId ? (
        <DeliveryCorrections
          termId={termId}
          today={props.today}
          meetings={correctionMeetings}
          defaultMeetingId={meeting?.activity.id ?? null}
          selectedMeetingId={props.correctionTargetId}
          onSelectMeeting={props.onCorrectionTargetChange}
          nextMilestone={nextMilestone}
          fallbackZone={fallbackZone}
          calendarSlots={props.calendarSlots}
          meetingTimeZone={props.meetingTimeZone}
          topicLabels={props.topicLabels}
          headingRef={headingRef}
          onAnnounce={setAnnouncement}
          onApplied={props.onApplied}
        />
      ) : null}
    </section>
  );
}
