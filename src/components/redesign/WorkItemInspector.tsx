"use client";

import { useRef, useState } from "react";
import type { Id, TermActivityDto, TermActivityRevisionDto } from "@/lib/redesign-contract";
import { formatEffortRange } from "@/lib/effort";
import { milestoneDate, workItemEffort, workWindowDates } from "@/lib/term-calendar";
import { isValidTimeZone } from "@/lib/time-zone";
import { zoneAbbreviation } from "@/lib/zoned-time";
import ActionNotice from "./ActionNotice";
import TargetedScheduleForm from "./TargetedScheduleForm";
import InspectorDrawer from "./InspectorDrawer";
import { ACTION_LABEL, useMeetingMaterials } from "./MeetingInspector";
import { formatLongDate, formatTimeRange } from "./TermCalendarParts";

type Props = {
  activity: TermActivityDto;
  revision: TermActivityRevisionDto;
  delivered: boolean;
  timeZone: string;
  learningModuleLabels: Map<Id, string>;
  topicLabels: Map<Id, string>;
  onDateMilestones?: (milestoneId?: Id) => void;
  onClose: () => void;
  milestoneEditor?: {
    meetings: { id: Id; label: string }[];
    today: string;
    onApplied: () => Promise<void>;
  };
};

function DetailSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="mt-5 space-y-1 text-sm text-[#1a1c1b]">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[#50625b]">{label}</h3>
      {children}
    </section>
  );
}

export function WorkItemInspector({ activity, revision, delivered, timeZone, learningModuleLabels, topicLabels, onClose, onDateMilestones, milestoneEditor }: Props) {
  const [editing, setEditing] = useState<Id>();
  const [draftState, setDraftState] = useState({ dirty: false, busy: false });
  const addMilestone = useRef<HTMLButtonElement>(null);

  function closeEditor() {
    setEditing(undefined);
    setDraftState({ dirty: false, busy: false });
    addMilestone.current?.focus();
  }

  function switchEditor(next?: Id) {
    if (editing === next || draftState.busy) return;
    if (draftState.dirty && !window.confirm("Discard unsaved milestone changes?")) return;
    if (next) setEditing(next);
    else closeEditor();
  }

  const { start, end, phases } = workWindowDates(revision, timeZone);
  const effort = workItemEffort(revision);
  const materials = useMeetingMaterials(revision.topicActions.map(({ topicVersionId }) => topicVersionId));
  const missingDue = revision.milestones.find(({ role }) => role === "due")?.id ?? "new-due";
  const missingRelease = revision.milestones.find(({ role }) => role === "release")?.id ?? "new-release";
  const dating = onDateMilestones
    ? { action: { label: "Date milestones", onClick: () => onDateMilestones(end && !start ? missingRelease : missingDue) } }
    : { reason: "Milestone dating is unavailable for this Term." };
  const moduleId = activity.termLearningModuleId;

  return (
    <InspectorDrawer title={revision.title || activity.adoptedLabel} eyebrow={activity.adoptedLabel}
      metadata={delivered ? "Delivered revision" : "Planned revision"} onClose={onClose}>
      <DetailSection label="Learning Module">
        <p>{moduleId ? learningModuleLabels.get(moduleId) ?? "Adopted learning module" : "Not part of a module"}</p>
      </DetailSection>
      <DetailSection label="Work window">
        {start ? <p>Starts {formatLongDate(start.date)}</p> : null}
        {end ? <p>Due {formatLongDate(end.date)}</p> : null}
        {!start || !end ? <ActionNotice title={!start && !end ? "No dated start or due milestones." : !start ? "No dated start milestone." : "No dated due milestone."} {...dating} /> : null}
        {start && end && end.date < start.date ? <ActionNotice title="Due date is before the work window starts." {...dating} /> : null}
        {phases.length > 0 ? (
          <ul aria-label="Phases" className="list-disc pl-5">
            {phases.map(({ date, milestone }) => <li key={milestone.id}>{milestone.label} · {formatLongDate(date)}</li>)}
          </ul>
        ) : null}
      </DetailSection>
      <DetailSection label="Milestones">
        {revision.milestones.length ? (
          <ul className="space-y-1">
            {revision.milestones.map((milestone) => {
              const date = milestoneDate(milestone, timeZone);
              const zone = milestone.timeZone && isValidTimeZone(milestone.timeZone) ? milestone.timeZone : timeZone;
              return (
                <li key={milestone.id}>
                  <span className="font-medium capitalize">{milestone.role.replaceAll("_", " ")}</span>
                  {" · "}{milestone.label}{" · "}
                  {date && milestone.occursAt
                    ? `${formatLongDate(date)} · ${formatTimeRange(milestone.occursAt, null, zone)} ${zoneAbbreviation(milestone.occursAt, zone)}`
                    : "No date"}
                  {milestoneEditor ? <button type="button" className="ml-2 min-h-6 text-sky-800 underline"
                    aria-label={`Edit milestone ${milestone.label}`}
                    aria-expanded={editing === milestone.id} aria-disabled={draftState.busy}
                    onClick={() => switchEditor(milestone.id)}>Edit</button> : null}
                </li>
              );
            })}
          </ul>
        ) : <p>No milestones recorded.</p>}
        {milestoneEditor ? <>
          <button type="button" ref={addMilestone} className="min-h-6 text-sky-800 underline"
            aria-expanded={editing === "new-due"} aria-disabled={draftState.busy} onClick={() => switchEditor("new-due")}>Add milestone</button>
          {editing ? <div className="rounded border border-slate-200 p-3">
            <TargetedScheduleForm key={`${revision.id}:${editing}`} mode="milestone" candidates={[{ activity, revision }]}
              initialMilestoneId={editing} linkedMeetings={milestoneEditor.meetings}
              timeZone={timeZone} todayInTermZone={milestoneEditor.today} onDraftStateChange={setDraftState}
              onApplied={async () => { await milestoneEditor.onApplied(); closeEditor(); }} />
            <button type="button" onClick={() => switchEditor()} disabled={draftState.busy} className="mt-2 min-h-6 text-slate-700 underline">Close editor</button>
          </div> : null}
        </> : null}
      </DetailSection>
      <DetailSection label="Effort estimate">
        <p>{effort ? formatEffortRange(effort) : "Not sized"}</p>
      </DetailSection>
      <DetailSection label="Topic actions">
        {revision.topicActions.length ? (
          <ul className="space-y-1">
            {revision.topicActions.map((action) => (
              <li key={action.id}>
                <span className="font-mono text-xs text-[#50625b]">{ACTION_LABEL[action.action]}</span>{" "}
                {topicLabels.get(action.topicVersionId) ?? "Topic"}
              </li>
            ))}
          </ul>
        ) : <p>No Topic actions recorded.</p>}
      </DetailSection>
      <DetailSection label="Summary">
        <p className="whitespace-pre-wrap">{revision.summary || "No summary recorded."}</p>
      </DetailSection>
      <DetailSection label="Materials">
        {materials.status === "loading" ? <p>Loading materials…</p> : null}
        {materials.status === "failed" ? <p>Materials could not be loaded.</p> : null}
        {materials.status === "ready" && !materials.items.length ? <p>No materials linked to this item’s Topics.</p> : null}
        {materials.items.length ? (
          <ul className="space-y-1">
            {materials.items.map((item) => (
              <li key={item.id}><a href={item.uri} target="_blank" rel="noreferrer" className="text-[#1e4d40] underline">{item.title}</a></li>
            ))}
          </ul>
        ) : null}
      </DetailSection>
    </InspectorDrawer>
  );
}
