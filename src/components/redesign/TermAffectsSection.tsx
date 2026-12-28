import { useId } from "react";
import type { CoverageLevel, TermAffectsDto, TermAffectsOrderFindingDto } from "@/lib/redesign-contract";
import TermActivityLink, { GuardPreviewLinks } from "./TermActivityLink";
import { hasTermAffects } from "@/lib/term-affects";

const LEVEL_LABELS: Record<CoverageLevel, string> = { introduced: "Introduced", practiced: "Practiced", assessed: "Assessed" };

function meetings(count: number) {
  return `${count} ${count === 1 ? "meeting" : "meetings"}`;
}

const findingKey = ({ kind, topicId, termActivityIds, milestoneId }: TermAffectsOrderFindingDto) =>
  `${kind}:${topicId}:${termActivityIds.join(":")}:${milestoneId ?? ""}`;

/** A finding's sentence, then the Topic and each Activity it names with its date. */
export function OrderFinding({ finding }: { finding: TermAffectsOrderFindingDto }) {
  const { sentence, topicTitle, termActivityIds, activityTitles, dates } = finding;
  return (
    <>
      {sentence}
      <span className="block text-slate-600">
        {topicTitle ? <>Topic: {topicTitle} · </> : null}
        {termActivityIds.map((id, side) => id === null ? null : (
          <span key={side}>
            {side > 0 ? "; " : ""}
            <TermActivityLink termActivityId={id} title={activityTitles[side] ?? id} />
            {dates[side] ? <> (<time dateTime={dates[side]!}>{dates[side]}</time>)</> : null}
          </span>
        ))}
      </span>
    </>
  );
}

/** What a proposed change breaks for teaching. It informs; Apply stays available. */
export default function TermAffectsSection({ affects }: { affects: TermAffectsDto }) {
  const { lostTopicActions, orderFindings, resolvedOrderFindings, modules } = affects;
  const headingId = useId();
  return (
    <GuardPreviewLinks>
    <section aria-labelledby={headingId} className="space-y-1 text-sm">
      <h4 id={headingId} className="font-medium">Affects</h4>
      {hasTermAffects(affects) ? (<>
        {lostTopicActions.length + orderFindings.length + modules.length > 0 ? <ul className="list-disc pl-5">
          {lostTopicActions.map(({ topicId, title, actions }) => (
            <li key={`lost:${topicId}`}>
              {title} loses its only {actions.map((action) => LEVEL_LABELS[action]).join(" and ")} {actions.length === 1 ? "action" : "actions"}.
            </li>
          ))}
          {orderFindings.map((finding) => <li key={`order:${findingKey(finding)}`}><OrderFinding finding={finding} /></li>)}
          {modules.map(({ termLearningModuleId, title, meetingsBefore, meetingsAfter }) => (
            <li key={`module:${termLearningModuleId}`}>{title}: {meetings(meetingsAfter)} left (from {meetingsBefore}).</li>
          ))}
        </ul> : null}
        {resolvedOrderFindings.length ? (
          <div>
            <p className="font-medium">No longer reported</p>
            <ul className="list-disc pl-5">
              {resolvedOrderFindings.map((finding) => <li key={`resolved:${findingKey(finding)}`}><OrderFinding finding={finding} /></li>)}
            </ul>
          </div>
        ) : null}
      </>) : <p>Nothing in the teaching plan is affected.</p>}
    </section>
    </GuardPreviewLinks>
  );
}
