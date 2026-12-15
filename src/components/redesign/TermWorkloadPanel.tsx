import { formatEffortRange, type EffortRange } from "@/lib/effort";
import type { OutsideTermEffort, TermWeekWorkload } from "@/lib/term-workload";
import type { ItemControl } from "./useCalendarItemInspector";
import { formatLongDate } from "./TermCalendarParts";

export function formatWorkloadEffort({ minMinutes, maxMinutes }: EffortRange): string {
  return formatEffortRange({ minMinutes: Math.round(minMinutes), maxMinutes: Math.round(maxMinutes) });
}

export function WorkloadItemList({ label, items, itemControl, eventKey = label }: {
  label: string;
  itemControl?: ItemControl;
  eventKey?: string;
  items: readonly { activity: { id: string }; title: string }[];
}) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className="font-medium">{label}</h3>
      <ul className="list-disc pl-5">
        {items.map(({ activity, title }) => <li key={activity.id}>
          {itemControl ? <button {...itemControl(activity.id, eventKey, title)} className="text-left text-[#1e4d40] underline">{title}</button> : title}
        </li>)}
      </ul>
    </div>
  );
}

export function OutsideTermEffortList({ items, itemControl }: { items: readonly OutsideTermEffort[]; itemControl: ItemControl }) {
  if (!items.length) return null;
  return (
    <section aria-label="Effort outside this Term" className="rounded-xl border border-[#c0c8c4] bg-white p-4 text-sm">
      <h2 className="font-semibold text-[#1a1c1b]">Effort outside this Term</h2>
      <ul className="mt-2 list-disc pl-5">
        {items.map(({ window, share }) => (
          <li key={window.activity.id}>
            <button {...itemControl(window.activity.id, "outside-effort", window.title)} className="text-left font-medium text-[#1e4d40] underline">{window.title}</button>
            {" · "}{formatLongDate(window.start.date)} – {formatLongDate(window.end.date)}
            {" · "}{formatWorkloadEffort(share)}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function TermWorkloadPanel({ week, itemControl }: { week: TermWeekWorkload; itemControl: ItemControl }) {
  const { weekStart, inClassMinutes, workEffort, total } = week;
  const title = `Workload for ${formatLongDate(weekStart)}`;
  return (
    <section aria-label={title} className="space-y-3 rounded-xl border border-[#c0c8c4] bg-white p-4 text-sm">
      <h2 className="font-semibold text-[#1a1c1b]">{title}</h2>
      <dl className="flex flex-wrap gap-x-8 gap-y-2 tabular-nums">
        <div><dt>In class</dt><dd className="font-semibold">{formatWorkloadEffort({ minMinutes: inClassMinutes, maxMinutes: inClassMinutes })}</dd></div>
        <div><dt>Work effort</dt><dd className="font-semibold">{formatWorkloadEffort(workEffort)}</dd></div>
        <div><dt>Total</dt><dd className="font-semibold">{formatWorkloadEffort(total)}</dd></div>
      </dl>
      {week.openItems.some(({ share }) => share) ? (
        <div>
          <h3 className="font-medium">Open work</h3>
          <ul className="list-disc pl-5">
            {week.openItems.map(({ window, share }) => share && window.effort ? (
              <li key={window.activity.id}>
                <button {...itemControl(window.activity.id, `open-work:${weekStart}`, window.title)} className="text-left font-medium text-[#1e4d40] underline">{window.title}</button>{" "}
                <span>{formatWorkloadEffort(share)} this week · {formatEffortRange(window.effort)} full estimate</span>
              </li>
            ) : null)}
          </ul>
        </div>
      ) : null}
      {week.hasOverlap ? <p>Overlapping work: {week.overlappingItems.map(({ title }) => title).join(", ")}</p> : null}
      <WorkloadItemList label="Not sized" items={week.notSized} itemControl={itemControl} eventKey={`not-sized:${weekStart}`} />
      <WorkloadItemList label="Not dated" items={week.notDated} itemControl={itemControl} eventKey={`not-dated:${weekStart}`} />
      <WorkloadItemList label="Meetings without a duration" items={week.meetingsWithoutDuration} />
      {week.holidays.length || week.cancelledDays.length ? (
        <ul aria-label="Calendar context" className="list-disc pl-5">
          {week.holidays.map(({ key, date, label }) => <li key={key}>{formatLongDate(date)} · {label}</li>)}
          {week.cancelledDays.map((entry) => (
            <li key={entry.key}>
              {formatLongDate(entry.date)} · Cancelled: {entry.kind === "meeting" ? entry.title : entry.typeLabel}
              {entry.kind === "cancelled_occurrence" && entry.reason ? ` · ${entry.reason}` : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
