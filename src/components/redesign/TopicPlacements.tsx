"use client";

import Link from "next/link";
import type { Id } from "@/lib/redesign-contract";
import type { TopicFlowOccurrence } from "@/lib/redesign-workspace";
import { describeTopicFlowFinding, type TopicFlowFinding } from "@/lib/topic-flow-checks";

type Props = {
  courseId: Id;
  topicTitle: string;
  /** Null while loading. Occurrences arrive in Module sequence, then Activity sequence. */
  occurrences: TopicFlowOccurrence[] | null;
  findings: TopicFlowFinding[];
  error: string | null;
  onRetry: () => void;
};

const ACTION_LABEL = { introduced: "Introduced", practiced: "Practiced", assessed: "Assessed" } as const;

/** Design-level placements: Course Activities and their Learning Modules, not dated Term items. */
export default function TopicPlacements({ courseId, topicTitle, occurrences, findings, error, onRetry }: Props) {
  const boardHref = `/courses/${courseId}#activity-board`;
  // One row per Activity; an Activity in several Modules lists each of them.
  const rows = new Map<Id, { item: TopicFlowOccurrence; actions: string[]; places: string[] }>();
  for (const item of occurrences ?? []) {
    const row = rows.get(item.activityVersionId) ?? { item, actions: [], places: [] };
    rows.set(item.activityVersionId, row);
    if (!row.actions.includes(ACTION_LABEL[item.action])) row.actions.push(ACTION_LABEL[item.action]);
    if (!row.places.includes(item.columnLabel)) row.places.push(item.columnLabel);
  }
  return (
    <section aria-labelledby="topic-placements-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 id="topic-placements-heading" className="text-lg font-semibold text-slate-900">Where this Topic is used</h2>
      <p className="mt-1 text-sm text-slate-600">Course Activities that introduce, practice or assess this Topic, in Learning Module order.</p>
      {error ? (
        <div className="mt-3">
          <p role="alert" className="text-sm text-rose-800">Unable to load placements. {error}</p>
          <button type="button" onClick={onRetry} className="mt-2 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium">Retry placements</button>
        </div>
      ) : occurrences === null ? (
        <p role="status" className="mt-3 text-sm text-slate-600">Loading placements…</p>
      ) : rows.size === 0 ? (
        <p className="mt-3 text-sm text-slate-700">
          No Activity introduces, practices or assesses this Topic yet.{" "}
          <Link href={boardHref} className="font-medium text-sky-800 underline">Place it on the Activity board</Link>
        </p>
      ) : (
        <ol className="mt-3 space-y-2">
          {[...rows.values()].map(({ item, actions, places }) => (
            <li key={item.activityVersionId} className="text-sm text-slate-800">
              <Link href={`/courses/${courseId}?activity=${encodeURIComponent(item.activityId)}#activity-board`} className="font-medium text-sky-800 underline">{item.activityTitle}</Link>
              {` — ${actions.join(", ")} · ${places.join(", ")}`}
            </li>
          ))}
        </ol>
      )}
      {findings.length ? (
        <div role="group" className="mt-3 space-y-1 text-sm text-amber-800" aria-label="Flow findings (advisory)">
          {findings.map((finding) => <p key={finding.kind}>{describeTopicFlowFinding(finding, topicTitle)}</p>)}
        </div>
      ) : null}
    </section>
  );
}
