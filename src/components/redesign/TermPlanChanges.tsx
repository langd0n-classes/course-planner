"use client";

import { useEffect, useRef, useState } from "react";
import { formatCalendarDateTime } from "@/lib/calendar-date-format";
import { formatEffortRange } from "@/lib/effort";
import type { Id, TermActivityRevisionDto, TermCalendarExceptionDto, UpsertTermActivityMilestoneRequest } from "@/lib/redesign-contract";
import { exceptionDates, exceptionScheduleProvenance } from "@/lib/term-calendar-exceptions";
import { requestFromRevision } from "@/lib/term-activity-request";
import { carriedTo, isNotCovered } from "@/lib/topic-action-delivery";
import { isValidTimeZone } from "@/lib/time-zone";

type RevisionPair = { planned: TermActivityRevisionDto; delivered: TermActivityRevisionDto };

const actionNames = { introduced: "introduction", practiced: "practice", assessed: "assessment" };

type FieldValue = string | number | null | undefined;

function displayDate(value: string | null | undefined, timeZone: string) {
  return value ? formatCalendarDateTime(value, timeZone) : null;
}

function revisionFields(revision: TermActivityRevisionDto, timeZone: string): Record<string, FieldValue> {
  const { detail } = revision;
  return {
    Title: revision.title,
    Preparation: revision.summary,
    "Activity family": detail.behaviorFamily,
    "Delivery mode": "modality" in detail ? detail.modality : null,
    ...(detail.behaviorFamily === "meeting" ? {
      "Meeting status": detail.status?.replaceAll("_", " "),
      "Meeting start": displayDate(detail.startsAt, timeZone),
      "Meeting end": displayDate(detail.endsAt, timeZone),
      "Calendar slot": detail.calendarSlotId,
      "Schedule override reason": detail.overrideReason,
    } : {
      "Delivery status": detail.lifecycleState?.replaceAll("_", " "),
      "Minimum effort (minutes)": detail.effortMinMinutes,
      "Maximum effort (minutes)": detail.effortMaxMinutes,
      "Delivery notes": detail.deliveryNotes,
    }),
  };
}

function milestoneFields(milestone: UpsertTermActivityMilestoneRequest, timeZone: string) {
  const zone = milestone.timeZone && isValidTimeZone(milestone.timeZone) ? milestone.timeZone : timeZone;
  return {
    label: milestone.label,
    role: milestone.role,
    date: displayDate(milestone.occursAt, zone),
    "time zone": milestone.timeZone,
    "anchor policy": milestone.anchorPolicy.replaceAll("_", " "),
    "linked Activity": milestone.linkedTermActivityId,
    notes: milestone.notes,
  };
}

function describeChanges({ planned, delivered }: RevisionPair, topicLabels: Map<Id, string>, timeZone: string, plannedZone: string, meetingLabels?: Map<Id, string>) {
  const title = delivered.title;
  const before = requestFromRevision(planned, "", true);
  const after = requestFromRevision(delivered, "", true);
  const messages: string[] = [];
  const fields: { label: string; before: FieldValue; after: FieldValue }[] = [];
  function compare(label: string, before: FieldValue, after: FieldValue) {
    if ((before ?? null) !== (after ?? null)) fields.push({ label, before, after });
  }

  function compareFields(previous: Record<string, FieldValue>, current: Record<string, FieldValue>, prefix = "") {
    for (const label of new Set([...Object.keys(previous), ...Object.keys(current)])) {
      compare(prefix + label, previous[label], current[label]);
    }
  }

  compareFields(revisionFields(planned, plannedZone), revisionFields(delivered, timeZone));
  for (const action of before.topicActions ?? []) {
    const updated = after.topicActions?.find((entry) => entry.topicVersionId === action.topicVersionId && entry.action === action.action);
    const label = `${topicLabels.get(action.topicVersionId) ?? "Topic"} ${actionNames[action.action]}`;
    if (!updated) {
      messages.push(`${label} removed from ${title}`);
      compare("Topic action", label, null);
    }
    compare(`${label} notes`, action.notes, updated?.notes);
    if (updated && updated.notes !== action.notes) messages.push(`${label} notes updated for ${title}`);
    if (updated && isNotCovered(updated) !== isNotCovered(action)) {
      const target = carriedTo(updated);
      const targetLabel = target ? meetingLabels?.get(target) ?? "a later meeting" : null;
      messages.push(isNotCovered(updated)
        ? `${label} not covered in ${title}${targetLabel ? `, carried to ${targetLabel}` : ""}`
        : `${label} covered in ${title}`);
      compare(`${label} coverage`, isNotCovered(action) ? "Not covered" : "Covered", isNotCovered(updated) ? `Not covered${targetLabel ? `, carried to ${targetLabel}` : ""}` : "Covered");
    }
  }
  for (const action of after.topicActions ?? []) {
    if (!before.topicActions?.some((entry) => entry.topicVersionId === action.topicVersionId && entry.action === action.action)) {
      const label = `${topicLabels.get(action.topicVersionId) ?? "Topic"} ${actionNames[action.action]}`;
      messages.push(`${label} added to ${title}`);
      compare("Topic action", null, label);
      compare(`${label} notes`, null, action.notes);
    }
  }

  const previous = planned.detail;
  const current = delivered.detail;
  if (previous.behaviorFamily === "meeting" && current.behaviorFamily === "meeting") {
    if (previous.status !== current.status) {
      messages.push(`${title} ${current.status ? `marked ${current.status.replaceAll("_", " ")}` : "meeting status cleared"}`);
    }
    if (previous.startsAt !== current.startsAt || previous.endsAt !== current.endsAt) {
      messages.push(current.startsAt
        ? `${title} rescheduled to ${formatCalendarDateTime(current.startsAt, timeZone)}${current.endsAt ? ` – ${formatCalendarDateTime(current.endsAt, timeZone)}` : ""}`
        : `Meeting time removed from ${title}`);
    } else if (previous.calendarSlotId !== current.calendarSlotId) {
      messages.push(`Calendar placement changed for ${title}`);
    }
  } else if (previous.behaviorFamily !== "meeting" && current.behaviorFamily !== "meeting") {
    if (previous.lifecycleState !== current.lifecycleState) {
      messages.push(`${title} ${current.lifecycleState ? `marked ${current.lifecycleState.replaceAll("_", " ")}` : "delivery status cleared"}`);
    }
    if (previous.effortMinMinutes !== current.effortMinMinutes || previous.effortMaxMinutes !== current.effortMaxMinutes) {
      messages.push(delivered.effectiveEffort
        ? `Student effort estimate changed to ${formatEffortRange(delivered.effectiveEffort)} for ${title}`
        : `Student effort estimate changed for ${title}`);
    }
    if (previous.deliveryNotes !== current.deliveryNotes) messages.push(`Delivery notes updated for ${title}`);
  }
  const previousModality = "modality" in previous ? previous.modality : null;
  const currentModality = "modality" in current ? current.modality : null;
  if (previousModality !== currentModality) {
    messages.push(currentModality ? `Delivery mode changed to ${currentModality} for ${title}` : `Delivery mode cleared for ${title}`);
  }

  const oldMilestones = before.milestones ?? [];
  const newMilestones = [...(after.milestones ?? [])];
  for (const milestone of oldMilestones) {
    const match = newMilestones.findIndex((entry) => milestone.sourceTemplateId
      ? entry.sourceTemplateId === milestone.sourceTemplateId
      : !entry.sourceTemplateId && entry.role === milestone.role && entry.label === milestone.label);
    if (match === -1) {
      messages.push(`${milestone.label} removed from ${title}`);
      compareFields(milestoneFields(milestone, plannedZone), {}, `${milestone.label} · `);
      continue;
    }
    const [updated] = newMilestones.splice(match, 1);
    compareFields(milestoneFields(milestone, plannedZone), milestoneFields(updated, timeZone), `${milestone.label} · `);
    if (JSON.stringify(milestone) === JSON.stringify(updated)) continue;

    if (milestone.occursAt !== updated.occursAt || milestone.timeZone !== updated.timeZone) {
      const milestoneZone = updated.timeZone && isValidTimeZone(updated.timeZone) ? updated.timeZone : timeZone;
      messages.push(updated.occursAt
        ? `${updated.label} moved to ${formatCalendarDateTime(updated.occursAt, milestoneZone)} for ${title}`
        : `${updated.label} date cleared for ${title}`);
    } else {
      messages.push(`${updated.label} milestone updated for ${title}`);
    }
  }
  for (const milestone of newMilestones) {
    messages.push(`${milestone.label} added to ${title}`);
    compareFields({}, milestoneFields(milestone, timeZone), `${milestone.label} · `);
  }
  if (planned.title !== title) messages.push(`${planned.title} renamed to ${title}`);
  if (planned.summary !== delivered.summary) messages.push(`Preparation updated for ${title}`);
  return {
    descriptions: messages.length ? messages : [`${title} · ${delivered.changeReason || "New delivery revision recorded"}`],
    fields,
  };
}

export default function TermPlanChanges({ changes, exceptions, calendarSlots, topicLabels, timeZoneFor, meetingLabels }: {
  /** Meeting names by Term Activity id, to say where a not covered action was carried. */
  meetingLabels?: Map<Id, string>;
  changes: RevisionPair[];
  exceptions: TermCalendarExceptionDto[];
  calendarSlots: { id: string; date: string }[];
  topicLabels: Map<Id, string>;
  timeZoneFor: (revision: TermActivityRevisionDto) => string;
}) {
  const [showRemaining, setShowRemaining] = useState(false);
  const [openRecordId, setOpenRecordId] = useState<string | null>(null);
  const firstRevealedRef = useRef<HTMLElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const openRecordRef = useRef<HTMLElement>(null);
  const recordTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (showRemaining) firstRevealedRef.current?.focus();
  }, [showRemaining]);

  useEffect(() => {
    if (openRecordId) openRecordRef.current?.focus();
  }, [openRecordId]);

  function closeRecord(trigger = recordTriggerRef.current) {
    setOpenRecordId(null);
    (trigger?.isConnected ? trigger : moreButtonRef.current)?.focus();
  }

  const revisions = changes.map((change) => {
    const { delivered } = change;
    const zone = timeZoneFor(delivered);
    return { ...change, zone, recordId: `term-activity-revision-${delivered.id}`, ...describeChanges(change, topicLabels, zone, timeZoneFor(change.planned), meetingLabels) };
  });
  const summaries: { key: string; recordId: string | null; text: string }[] = exceptions.flatMap((exception) => {
    const schedule = exceptionScheduleProvenance(exception.provenance);
    if (!schedule) return [];
    const slotDate = calendarSlots.find(({ id }) => id === exception.calendarSlotId)?.date ?? null;
    const { source, target } = exceptionDates(exception, slotDate, schedule.timeZone);
    const date = source && target && source !== target ? `${source} → ${target}` : target ?? source;
    const action = exception.action[0].toUpperCase() + exception.action.slice(1);
    return [{ key: exception.id, recordId: null, text: `${action} · ${date ?? "No date"}` }];
  });
  for (const { recordId, descriptions } of revisions) {
    descriptions.forEach((text, index) => summaries.push({ key: `${recordId}-${index}`, recordId, text }));
  }
  const remainingCount = summaries.length - 3;

  return (
    <div className="min-w-0 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">
      <h3 className="text-xs font-medium uppercase tracking-wide">Changed from plan</h3>
      {summaries.length ? (
        <>
          <ul className="mt-2 space-y-2">
            {(showRemaining ? summaries : summaries.slice(0, 3)).map(({ key, recordId, text }, index) => (
              <li key={key}>
                {recordId ? (
                  <button
                    type="button"
                    ref={index === 3 ? (element) => { firstRevealedRef.current = element; } : undefined}
                    aria-expanded={openRecordId === recordId}
                    aria-controls={recordId}
                    className="break-words text-left underline"
                    onClick={(event) => {
                      if (openRecordId === recordId) closeRecord(event.currentTarget);
                      else {
                        recordTriggerRef.current = event.currentTarget;
                        setOpenRecordId(recordId);
                      }
                    }}
                  >
                    {text}
                  </button>
                ) : (
                  <span ref={index === 3 ? (element) => { firstRevealedRef.current = element; } : undefined} tabIndex={-1}>{text}</span>
                )}
              </li>
            ))}
          </ul>
          {remainingCount > 0 ? (
            <button
              type="button"
              ref={moreButtonRef}
              aria-expanded={showRemaining}
              className="mt-2 inline-block font-medium underline"
              onClick={() => {
                if (showRemaining && !summaries.slice(0, 3).some(({ recordId }) => recordId === openRecordId)) {
                  setOpenRecordId(null);
                }
                setShowRemaining(!showRemaining);
              }}
            >
              {showRemaining ? "Show fewer changes" : `See ${remainingCount} more ${remainingCount === 1 ? "change" : "changes"}`}
            </button>
          ) : null}
          {revisions.map(({ planned, delivered, zone, recordId, fields }) => (
            <article
              key={recordId}
              id={recordId}
              ref={openRecordId === recordId ? openRecordRef : undefined}
              hidden={openRecordId !== recordId}
              tabIndex={-1}
              className="mt-2 scroll-mt-4 break-words rounded-lg border border-amber-200 bg-white p-3"
            >
              {openRecordId === recordId ? (
                <>
                  <h4 className="font-semibold">Delivered revision {delivered.revision} · {delivered.title}</h4>
                  <p>Compared with planned revision {planned.revision}.</p>
                  <p>Each revision is a saved version. The plan records what you intended to teach. The delivered version records what happened.</p>
                  <p>Recorded {formatCalendarDateTime(delivered.createdAt, zone)}.</p>
                  {delivered.changeReason ? <p>{delivered.changeReason}</p> : null}
                  {fields.length ? (
                    <dl className="mt-2 space-y-2">
                      {fields.map(({ label, before, after }, index) => (
                        <div key={`${label}-${index}`}>
                          <dt className="font-medium">{label}</dt>
                          <dd className="whitespace-pre-wrap">Planned: {before ?? "Not set"}</dd>
                          <dd className="whitespace-pre-wrap">Delivered: {after ?? "Not set"}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  <button type="button" className="mt-2 underline" onClick={() => closeRecord()}>Close revision record</button>
                </>
              ) : null}
            </article>
          ))}
        </>
      ) : <p className="mt-2">No changes recorded.</p>}
    </div>
  );
}
