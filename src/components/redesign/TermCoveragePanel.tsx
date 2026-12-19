import { COVERAGE_LABELS, type CoverageEvent, type TermCoverage } from "@/lib/term-coverage";
import { formatShortDate } from "@/lib/calendar-date-format";
import type { ItemControl } from "./useCalendarItemInspector";

export function coverageSignals(events: readonly CoverageEvent[]) {
  return Object.entries(COVERAGE_LABELS).flatMap(([action, symbol]) => {
    const count = events.filter((event) => event.action === action).length;
    return count ? [{ symbol: `${symbol}${count}`, label: `${count} ${action}` }] : [];
  });
}

export default function TermCoveragePanel({ coverage, topicId, onTopic, itemControl }: {
  coverage: TermCoverage;
  topicId: string;
  onTopic: (id: string) => void;
  itemControl: ItemControl;
}) {
  const selected = coverage.topics.find(({ id }) => id === topicId);
  const gaps = coverage.topics.filter((topic) => topic.gaps.length > 0);
  return (
    <section aria-label="Coverage health" className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
      <p>{coverage.fullyCovered} complete · {coverage.topics.length - coverage.fullyCovered - coverage.uncovered} partial · {coverage.uncovered} uncovered · {coverage.topics.length} Topics</p>
      <p>I Introduce · P Practice · A Assess</p>
      <label className="flex flex-wrap items-center gap-2">
        Topic
        <select value={topicId} onChange={(event) => onTopic(event.target.value)} className="max-w-full rounded border border-slate-300 p-1">
          <option value="">All Topics</option>
          {coverage.topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
        </select>
      </label>
      {selected ? (
        <div className="space-y-1">
          {selected.gaps.length ? <p className="font-medium text-amber-800">{selected.gaps.join(" · ")}</p> : null}
          {selected.events.length ? <ul aria-label={`${selected.title} dates across the Term`} className="max-h-60 space-y-1 overflow-auto">
            {selected.events.map(({ date, action, title, activityId }) => {
              const label = `${formatShortDate(date)} · ${COVERAGE_LABELS[action]} · ${title}`;
              return <li key={`${date}:${activityId}:${action}`}><button {...itemControl(activityId, `coverage:${date}:${action}`, label)} className="min-h-6 min-w-6 text-left text-[#1e4d40] underline">{label}</button></li>;
            })}
          </ul> : null}
        </div>
      ) : null}
      {gaps.length ? <details>
        <summary className="cursor-pointer text-amber-800">{gaps.length} Topics with coverage gaps</summary>
        <ul className="mt-1 max-h-64 space-y-1 overflow-auto">
          {gaps.map((topic) => <li key={topic.id}><button type="button" className="min-h-6 min-w-6 text-left text-[#1e4d40] underline" onClick={() => onTopic(topic.id)}>{topic.title}</button> · {topic.gaps.join(" · ")}</li>)}
        </ul>
      </details> : null}
    </section>
  );
}
