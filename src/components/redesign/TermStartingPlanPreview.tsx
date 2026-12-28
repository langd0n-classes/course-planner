"use client";

import { useId } from "react";
import type { TermStartingPlanPreview } from "@/lib/redesign-contract";
import TermPlanChanges from "./TermPlanChanges";
import { OrderFinding } from "./TermAffectsSection";
import { TermActivityLinkProvider } from "./TermActivityLink";

const changeLabels = {
  added: "Added",
  removed: "Removed",
  changed: "Revised",
  reordered: "Moved",
};

export default function TermStartingPlanReview({ plan }: { plan: TermStartingPlanPreview }) {
  const { delivery } = plan;
  const previewId = useId();
  const orderId = useId();
  const unplaced = plan.activities.filter(activity => activity.meeting && !activity.date).length;
  const milestones = plan.activities.flatMap(activity => activity.milestones);
  const undated = milestones.filter(milestone => milestone.linked && !milestone.date).length;
  const withoutLink = milestones.filter(milestone => !milestone.linked).length;

  return (
    <section aria-labelledby={previewId} className="mb-4 rounded-2xl border border-slate-200 p-4 text-sm text-slate-800">
      <h3 id={previewId} className="font-semibold">Starting plan preview</h3>
      <section aria-labelledby={orderId} className="mt-2">
        <h4 id={orderId} className="font-medium">Date order in this plan</h4>
        {plan.orderFindings.length ? (
          // The Activities belong to a Term that does not exist yet, so they are named but not linked.
          <TermActivityLinkProvider open={undefined}>
            <ul className="list-disc pl-5">
              {plan.orderFindings.map((finding) => (
                <li key={[finding.kind, finding.topicId, ...finding.termActivityIds, finding.milestoneId ?? ""].join(":")}>
                  <OrderFinding finding={finding} />
                </li>
              ))}
            </ul>
            <p className="mt-1 text-slate-600">These checks are advisory. You can still create the Term.</p>
          </TermActivityLinkProvider>
        ) : <p>No order problems found in this plan.</p>}
      </section>
      <div className="mt-2 grid gap-4 lg:grid-cols-2">
        <div className="min-w-0">
          <h4 className="font-medium">{plan.sourceTerm ? `Plan from ${plan.sourceTerm.name}` : "Adopt current Learning Module versions"}</h4>
          <p className="mt-1">
            {plan.modules.length} Learning Modules · {plan.activities.length} Activities · {milestones.length} milestone templates
          </p>
          {plan.modules.length > 0 && (
            <ol aria-label="Learning Modules to adopt" className="mt-2 space-y-1">
              {plan.modules.map(module => (
                <li key={module.id}>{module.sequence}. {module.title} · v{module.revision}</li>
              ))}
            </ol>
          )}
          {plan.activities.length > 0 && (
            <details open className="mt-3">
              <summary className="cursor-pointer font-medium">Activities and milestone dates</summary>
              {unplaced > 0 && <p className="mt-1 font-medium text-amber-900">{unplaced} meetings still need placement.</p>}
              {undated > 0 && <p className="mt-1 font-medium text-amber-900">{undated} linked milestones still need dates.</p>}
              {withoutLink > 0 && <p className="mt-1 font-medium text-amber-900">{withoutLink} templates need a linked Activity before a milestone can be created.</p>}
              <ul tabIndex={0} aria-label="Activities and milestone dates"
                className="mt-2 max-h-72 space-y-2 overflow-y-auto focus-visible:outline-2 focus-visible:outline-sky-700">
                {plan.activities.map(activity => (
                  <li key={activity.id}>
                    {activity.label} · v{activity.revision}
                    {activity.meeting && <> · {activity.date ?? <strong className="text-amber-900">Needs placement</strong>}</>}
                    {activity.droppedTopicActions.length > 0 && (
                      <ul aria-label="Dropped Topic actions" className="ml-4 text-amber-900">
                        {activity.droppedTopicActions.map(({ topicVersionId, title, action }) => (
                          <li key={`${topicVersionId}-${action}`}>Dropped Topic action · {title} ({action})</li>
                        ))}
                      </ul>
                    )}
                    {activity.milestones.length > 0 && (
                      <ul className="ml-4 text-slate-600">
                        {activity.milestones.map(milestone => (
                          <li key={milestone.id}>
                            {milestone.label} · {milestone.date ?? (
                              <strong className="text-amber-900">{milestone.linked ? "Needs a date" : "Needs a linked Activity"}</strong>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        {plan.sourceTerm && (
          <div className="min-w-0">
            <h4 className="mb-2 font-medium">Planned versus delivered in {plan.sourceTerm.name}</h4>
            <TermPlanChanges
              changes={delivery.changes}
              exceptions={delivery.exceptions}
              calendarSlots={delivery.slots}
              topicLabels={new Map(delivery.topicLabels.map(topic => [topic.id, topic.title]))}
              timeZoneFor={() => delivery.timeZone}
            />
            <ul className="mt-2 space-y-1">
              {delivery.deliveredOnly.map(activity => <li key={activity.id}>Added in delivery · {activity.title}</li>)}
              {delivery.archived.map(activity => <li key={activity.id}>Archived · {activity.title}</li>)}
              {plan.modules.flatMap(module => module.topicChanges.map(change => (
                <li key={`${module.id}-${change.topicId}`}>
                  {module.title} · {changeLabels[change.kind]} {change.title}
                  {change.plannedSequence !== null && change.deliveredSequence !== null &&
                    change.plannedSequence !== change.deliveredSequence &&
                    ` (${change.plannedSequence} → ${change.deliveredSequence})`}
                </li>
              )))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
