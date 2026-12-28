import { useId } from "react";
import type { CoverageLevel, TermAffectsDto } from "@/lib/redesign-contract";
import { hasTermAffects } from "@/lib/term-affects";

const LEVEL_LABELS: Record<CoverageLevel, string> = { introduced: "Introduced", practiced: "Practiced", assessed: "Assessed" };

function meetings(count: number) {
  return `${count} ${count === 1 ? "meeting" : "meetings"}`;
}

/** What a proposed change breaks for teaching. It informs; Apply stays available. */
export default function TermAffectsSection({ affects }: { affects: TermAffectsDto }) {
  const { lostTopicActions, orderFindings, modules } = affects;
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-1 text-sm">
      <h4 id={headingId} className="font-medium">Affects</h4>
      {hasTermAffects(affects) ? (
        <ul className="list-disc pl-5">
          {lostTopicActions.map(({ topicId, title, actions }) => (
            <li key={`lost:${topicId}`}>
              {title} loses its only {actions.map((action) => LEVEL_LABELS[action]).join(" and ")} {actions.length === 1 ? "action" : "actions"}.
            </li>
          ))}
          {orderFindings.map(({ kind, topicId, termActivityIds, milestoneId, sentence }) => (
            <li key={`order:${kind}:${topicId}:${termActivityIds.join(":")}:${milestoneId ?? ""}`}>{sentence}</li>
          ))}
          {modules.map(({ termLearningModuleId, title, meetingsBefore, meetingsAfter }) => (
            <li key={`module:${termLearningModuleId}`}>{title}: {meetings(meetingsAfter)} left (from {meetingsBefore}).</li>
          ))}
        </ul>
      ) : <p>Nothing in the teaching plan is affected.</p>}
    </section>
  );
}
