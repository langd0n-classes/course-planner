"use client";

import { useId } from "react";
import type { Id } from "@/lib/redesign-contract";
import ActionNotice from "./ActionNotice";
import TermActivityLink from "./TermActivityLink";
import type { TermOrderResult, UndatedTermOrderItem } from "@/lib/term-order-checks";

export type TermOrderFindingsPanelProps = {
  result: TermOrderResult;
  resolveUndated?: (item: UndatedTermOrderItem) => void;
  milestoneLabels?: Readonly<Record<Id, string>>;
  activityTitles?: Readonly<Record<Id, string>>;
  activityLabels: Readonly<Record<Id, string>>;
};

export default function TermOrderFindingsPanel({
  result,
  activityLabels,
  activityTitles,
  resolveUndated,
  milestoneLabels,
}: TermOrderFindingsPanelProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 text-sm text-slate-700"
    >
      <div>
        <h2 id={headingId} className="font-medium text-slate-900">
          Date order checks
        </h2>
        <p role="status" className="mt-1">
          {result.findings.length}{" "}
          {result.findings.length === 1 ? "finding" : "findings"}
        </p>
      </div>
      {result.findings.length === 0 ? (
        <p>No order problems found.</p>
      ) : (
        <ul
          role="list"
          aria-labelledby={headingId}
          className="divide-y divide-slate-200"
        >
          {result.findings.map((finding, index) => (
            <li
              key={`${finding.kind}-${finding.termActivityIds.join("-")}-${index}`}
              className="space-y-1 py-3 first:pt-0 last:pb-0"
            >
              <p>{finding.sentence}</p>
              <p>
                {finding.termActivityIds.map((id, side) =>
                  id === null ? null : (
                    <span key={side}>
                      {side > 0 ? "; " : ""}
                      <TermActivityLink termActivityId={id} title={activityTitles?.[id]?.trim() || activityLabels[id] || id} />
                      {finding.dates[side] ? (
                        <>
                          {" "}
                          (
                          <time dateTime={finding.dates[side]!}>
                            {finding.dates[side]}
                          </time>
                          )
                        </>
                      ) : null}
                    </span>
                  ),
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className={result.undated.count ? "text-amber-800" : "text-slate-600"}>
        {result.undated.count} undated{" "}
        {result.undated.count === 1
          ? "Activity or milestone"
          : "Activities or milestones"}
        .
        {result.undated.count > 0
          ? " Check is incomplete; undated items were not compared."
          : ""}
      </p>
      {result.undated.count > 0 && (
        <ul role="list" aria-label="Undated Activities" className="space-y-1">
          {result.undated.items.map((item) => {
            const { termActivityId, milestoneId } = item;
            return <li key={`${termActivityId}:${milestoneId ?? "activity"}`}>
              <ActionNotice title={`${activityTitles?.[termActivityId] ?? activityLabels[termActivityId] ?? termActivityId}${milestoneId ? ` · ${milestoneLabels?.[milestoneId] ?? "undated milestone"}` : ""}`}
                {...(resolveUndated ? { action: { label: milestoneId ? "Date milestone" : "Date Activity", onClick: () => resolveUndated(item) } }
                  : { reason: "Dating controls are unavailable for this Term." })} />
            </li>;
          })}
        </ul>
      )}
      {result.unmappedActionCount > 0 && (
        <p>
          {result.unmappedActionCount} Topic{" "}
          {result.unmappedActionCount === 1 ? "action could" : "actions could"}{" "}
          not be checked because the Topic version mapping is missing.
        </p>
      )}
    </section>
  );
}
