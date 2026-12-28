"use client";

import type { TermStartingPlanPreview } from "@/lib/redesign-contract";
import TermPlanChanges from "./TermPlanChanges";

const changeLabels = {
  added: "Added",
  removed: "Removed",
  changed: "Revised",
  reordered: "Moved",
};

export default function TermStartingPlanReview({ plan }: { plan: TermStartingPlanPreview }) {
  const { delivery } = plan;
  const unplaced = plan.activities.filter(activity => activity.meeting && !activity.date).length;
  const milestones = plan.activities.flatMap(activity => activity.milestones);
  const undated = milestones.filter(milestone => milestone.linked && !milestone.date).length;
  const withoutLink = milestones.filter(milestone => !milestone.linked).length;

  return (
    <section aria-labelledby="starting-plan-preview" className="mb-4 rounded-xl border border-slate-200 p-4 text-sm text-slate-800">
      <h3 id="starting-plan-preview" className="font-semibold">Starting plan preview</h3>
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
              {unplaced > 0 && <p className="mt-1">{unplaced} meetings still need placement.</p>}
              {undated > 0 && <p className="mt-1">{undated} linked milestones still need dates.</p>}
              {withoutLink > 0 && <p className="mt-1">{withoutLink} templates need a linked Activity before a milestone can be created.</p>}
              <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto">
                {plan.activities.map(activity => (
                  <li key={activity.id}>
                    {activity.label} · v{activity.revision}{activity.meeting && ` · ${activity.date ?? "Needs placement"}`}
                    {activity.milestones.length > 0 && (
                      <ul className="ml-4 text-slate-600">
                        {activity.milestones.map(milestone => (
                          <li key={milestone.id}>{milestone.label} · {milestone.date ?? (milestone.linked ? "Needs a date" : "Needs a linked Activity")}</li>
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
