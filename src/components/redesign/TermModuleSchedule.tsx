import { formatShortDate } from "@/lib/calendar-date-format";
import type { CoverageLevel, Id } from "@/lib/redesign-contract";
import type { ModuleDates } from "@/lib/term-module-dates";
import ActionNotice from "./ActionNotice";
import type { OpenCalendarItem } from "./useCalendarItemInspector";

const ACTION_LABELS: Record<CoverageLevel, string> = {
  introduced: "Introduce",
  practiced: "Practice",
  assessed: "Assess",
};

export default function TermModuleSchedule({ schedule, closed, onOpen, onDate, onShowCalendar }: {
  schedule: ModuleDates;
  closed: boolean;
  onOpen: OpenCalendarItem;
  onDate: (id: Id, meeting: boolean) => void;
  onShowCalendar: (date: string) => void;
}) {
  const { dated, undated, topics } = schedule;
  const topicRows = [...topics].sort(([aId, a], [bId, b]) => a.title.localeCompare(b.title) || (aId ?? "").localeCompare(bId ?? ""));
  const itemClass = "min-h-6 break-words text-left font-medium text-[#1e4d40] underline";
  return (
    <div className="mt-3 space-y-3">
      {dated.length > 0 ? (
        <>
          <button type="button" className={itemClass} onClick={() => onShowCalendar(dated[0].date)}>Show on calendar</button>
          <ol aria-label="Dated activities" className="divide-y divide-slate-200 rounded-lg border border-slate-200">
            {dated.map(({ id, date, title, cancelled }) => (
              <li key={id} className="grid grid-cols-[4rem_minmax(0,1fr)] items-baseline gap-2 px-3 py-1.5">
                <time dateTime={date} className="text-slate-600">{formatShortDate(date)}</time>
                <div>
                  <button type="button" className={itemClass} onClick={(event) => onOpen(id, event.currentTarget)}>{title}</button>
                  {cancelled ? <span className="ml-2 text-xs text-slate-600">Cancelled</span> : null}
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : <p className="text-slate-600">No dated activities.</p>}
      {undated.length > 0 ? (
        <details>
          <summary className="cursor-pointer font-medium">Undated activities ({undated.length})</summary>
          <ul className="mt-2 space-y-2">
            {undated.map(({ id, title, meeting, cancelled, hasRevision }) => (
              <li key={id} className="break-words">
                <ActionNotice {...(closed ? { reason: "This Term is closed." }
                  : cancelled ? { reason: "This Activity is cancelled." }
                  : !hasRevision ? { reason: "This Activity has no Term revision to date." }
                  : { action: { label: meeting ? "Place meeting" : "Date milestones", onClick: () => onDate(id, meeting) } })}>
                  {hasRevision ? <button type="button" className={itemClass} onClick={(event) => onOpen(id, event.currentTarget)}>{title}</button>
                    : <p>{title}</p>}
                </ActionNotice>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details>
        <summary className="cursor-pointer font-medium">Topics covered</summary>
        {topicRows.length ? <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
          {topicRows.map(([id, { title, actions }]) => (
            <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-3 break-words px-3 py-2">
              <span className="min-w-0 font-medium">{title}</span>
              <span className="text-slate-600">{(Object.keys(ACTION_LABELS) as CoverageLevel[])
                .filter((action) => actions.has(action)).map((action) => ACTION_LABELS[action]).join(" · ")}</span>
            </li>
          ))}
        </ul> : <p className="mt-2 text-slate-600">No Topic actions recorded.</p>}
      </details>
    </div>
  );
}
