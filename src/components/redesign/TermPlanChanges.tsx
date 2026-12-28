"use client";

import { useState } from "react";
import { formatCalendarDateTime } from "@/lib/calendar-date-format";
import { formatEffortRange } from "@/lib/effort";
import type { Id, TermActivityRevisionDto } from "@/lib/redesign-contract";
import { requestFromRevision } from "@/lib/term-activity-request";
import { isValidTimeZone } from "@/lib/time-zone";

type RevisionPair = { planned: TermActivityRevisionDto; delivered: TermActivityRevisionDto };

const actionNames = { introduced: "introduction", practiced: "practice", assessed: "assessment" };

function describeChanges({ planned, delivered }: RevisionPair, topicLabels: Map<Id, string>, timeZone: string) {
  const title = delivered.title;
  const before = requestFromRevision(planned, "", true);
  const after = requestFromRevision(delivered, "", true);
  const messages: string[] = [];
  for (const action of before.topicActions ?? []) {
    const updated = after.topicActions?.find((entry) => entry.topicVersionId === action.topicVersionId && entry.action === action.action);
    const label = `${topicLabels.get(action.topicVersionId) ?? "Topic"} ${actionNames[action.action]}`;
    if (!updated) messages.push(`${label} removed from ${title}`);
    else if (updated.notes !== action.notes) messages.push(`${label} notes updated for ${title}`);
  }
  for (const action of after.topicActions ?? []) {
    if (!before.topicActions?.some((entry) => entry.topicVersionId === action.topicVersionId && entry.action === action.action)) {
      messages.push(`${topicLabels.get(action.topicVersionId) ?? "Topic"} ${actionNames[action.action]} added to ${title}`);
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
      continue;
    }
    const [updated] = newMilestones.splice(match, 1);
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
  for (const milestone of newMilestones) messages.push(`${milestone.label} added to ${title}`);
  if (planned.title !== title) messages.push(`${planned.title} renamed to ${title}`);
  if (planned.summary !== delivered.summary) messages.push(`Preparation updated for ${title}`);
  return messages.length ? messages : [`${title} · ${delivered.changeReason || "New delivery revision recorded"}`];
}

export default function TermPlanChanges({ changes, topicLabels, timeZoneFor }: {
  changes: RevisionPair[];
  topicLabels: Map<Id, string>;
  timeZoneFor: (revision: TermActivityRevisionDto) => string;
}) {
  const [showRemaining, setShowRemaining] = useState(false);

  const revisions = changes.map((change) => {
    const { delivered } = change;
    const zone = timeZoneFor(delivered);
    return { ...change, zone, recordId: `term-activity-revision-${delivered.id}`, descriptions: describeChanges(change, topicLabels, zone) };
  });
  const summaries = revisions.flatMap(({ recordId, descriptions }) =>
    descriptions.map((text) => ({ recordId, text })),
  );
  const remainingCount = summaries.length - 3;

  return (
    <div className="min-w-0 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">
      <h3 className="text-xs font-medium uppercase tracking-wide">Changed from plan</h3>
      {summaries.length ? (
        <>
          <ul className="mt-2 space-y-2">
            {(showRemaining ? summaries : summaries.slice(0, 3)).map(({ recordId, text }, index) => (
              <li key={`${recordId}-${index}`} id={index === 3 ? "today-more-changes" : undefined} tabIndex={index === 3 ? -1 : undefined}>
                <a href={`#${recordId}`} className="break-words underline">{text}</a>
              </li>
            ))}
          </ul>
          {!showRemaining && remainingCount > 0 ? (
            <a href="#today-more-changes" className="mt-2 inline-block font-medium underline" onClick={() => setShowRemaining(true)}>
              See {remainingCount} more {remainingCount === 1 ? "change" : "changes"}
            </a>
          ) : null}
          {revisions.map(({ planned, delivered, zone, recordId }) => (
            <article key={recordId} id={recordId} tabIndex={-1} className="mt-2 hidden scroll-mt-4 rounded-lg border border-amber-200 bg-white p-3 target:block">
              <h4 className="font-semibold">Delivered revision {delivered.revision} · {delivered.title}</h4>
              <p>Compared with planned revision {planned.revision}.</p>
              <p>Recorded {formatCalendarDateTime(delivered.createdAt, zone)}.</p>
              {delivered.changeReason ? <p>{delivered.changeReason}</p> : null}
              <a href="#daily-driver-heading" className="underline">Back to Today</a>
            </article>
          ))}
        </>
      ) : <p className="mt-2">No changes recorded.</p>}
    </div>
  );
}
