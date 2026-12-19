"use client";

import type { CalendarEntry, CalendarGap, CalendarMilestone, MeetingState } from "@/lib/term-calendar";
import type { OpenCalendarItem } from "./useCalendarItemInspector";
import { meetingSeriesLabel } from "@/lib/term-calendar";
import { formatDate, formatShortDate } from "@/lib/calendar-date-format";

import ActionNotice, { type NoticeAction } from "./ActionNotice";

export { formatDate, formatShortDate };

export const formatLongDate = (date: string) => formatDate(date, { weekday: "short", month: "short", day: "numeric" });

export function formatTimeRange(startsAt: string, endsAt: string | null, timeZone: string): string {
  const format = (value: string) => {
    try {
      return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(value));
    } catch {
      return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(value));
    }
  };
  return endsAt ? `${format(startsAt)}–${format(endsAt)}` : format(startsAt);
}

export const MEETING_STATE_LABEL: Record<MeetingState, string> = {
  planned: "Planned",
  delivered: "Delivered",
  awaiting_confirmation: "Awaiting confirmation",
  cancelled: "Cancelled",
};

const STATE_STYLE: Record<MeetingState, { box: string; pill: string; glyph: string }> = {
  planned: { box: "border-[#c0c8c4] bg-white", pill: "bg-[#d3e7de] text-[#23342e]", glyph: "○" },
  delivered: { box: "border-[#1b5e3a]/40 bg-[#dcf3e5]", pill: "bg-[#dcf3e5] text-[#0e3b23]", glyph: "✓" },
  awaiting_confirmation: { box: "border-[#8f4e00]/60 bg-[#fff0db]", pill: "bg-[#fff0db] text-[#5c3100]", glyph: "!" },
  cancelled: { box: "border-[#ba1a1a]/50 bg-[#ffdad6]/50", pill: "bg-[#ffdad6] text-[#690005]", glyph: "×" },
};

export function MeetingStateBadge({ state }: { state: MeetingState }) {
  const style = STATE_STYLE[state];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${style.pill}`}>
      <span aria-hidden="true">{style.glyph}</span>
      {MEETING_STATE_LABEL[state]}
    </span>
  );
}

type EntryProps = {
  entry: CalendarEntry;
  timeZone: string;
  compact?: boolean;
  highlightedActivityIds: ReadonlySet<string>;
  learningModuleLabels: Map<string, string>;
  openItem: OpenCalendarItem;
  gapResolution?: (gap: CalendarGap) => { action: NoticeAction } | { reason: string };
  milestoneTitle: (entry: CalendarMilestone) => string;
};

/** One calendar entry: a meeting button, a gap, a holiday, a cancellation, or a milestone marker. */
export function CalendarEntryView({ entry, timeZone, compact, learningModuleLabels, openItem, milestoneTitle, gapResolution, highlightedActivityIds }: EntryProps) {
  if (entry.kind === "holiday") {
    return (
      <div className="rounded-lg border border-[#683a32]/30 bg-[#ffedea] px-2 py-1 text-xs text-[#4d251e]">
        <span className="font-semibold">{entry.label}</span>
        <span className="ml-1">· {entry.slotType === "holiday" ? "No class" : entry.slotType === "finals" ? "Finals" : "Break"}</span>
      </div>
    );
  }
  if (entry.kind === "gap") {
    return (
      <div data-entry="gap">
        <ActionNotice title={`Gap · no ${entry.typeLabel.toLowerCase()} scheduled${entry.startTimeLocal ? ` (${entry.startTimeLocal})` : ""}`}
          {...(gapResolution?.(entry) ?? { reason: "Meeting placement is unavailable here." })} />
      </div>
    );
  }
  if (entry.kind === "cancelled_occurrence") {
    return (
      <div className="rounded-lg border border-[#ba1a1a]/40 bg-[#ffdad6]/40 px-2 py-1 text-xs text-[#690005]">
        <span className="font-semibold">Cancelled</span> · {entry.typeLabel}{entry.reason ? ` · ${entry.reason}` : ""}
      </div>
    );
  }
  const highlighted = highlightedActivityIds.has(entry.activity.id);
  const highlightLabel = highlighted ? "In highlighted module. " : "";
  if (entry.kind === "milestone") {
    const role = entry.role.replace("_", " ");
    const title = milestoneTitle(entry);
    const date = formatLongDate(entry.date);
    const label = `${role} · ${entry.label}`;
    const context = [!label.includes(title) && title, !label.includes(date) && date].filter(Boolean);
    return (
      <button type="button" data-event-key={entry.key} data-event-activity-id={entry.activity.id}
        data-module-highlighted={highlighted ? "true" : undefined}
        aria-label={`${[label, ...context].join(", ")}. ${highlightLabel}Open details.`} onClick={(event) => openItem(entry.activity.id, event.currentTarget)}
        className="flex w-full items-center gap-1 rounded px-1 text-left text-xs text-[#4d251e] hover:bg-[#ffedea]">
        <span aria-hidden="true" className="text-[#683a32]">◆</span>
        <span className="font-semibold capitalize">{role}</span>
        <span className="truncate">· {entry.label}</span>
      </button>
    );
  }
  const style = STATE_STYLE[entry.state];
  const moduleLabel = entry.activity.termLearningModuleId ? learningModuleLabels.get(entry.activity.termLearningModuleId) : null;
  return (
    <button
      type="button"
      data-event-key={entry.key}
      data-event-activity-id={entry.activity.id}
      data-module-highlighted={highlighted ? "true" : undefined}
      onClick={(event) => openItem(entry.activity.id, event.currentTarget)}
      aria-label={`${meetingSeriesLabel(entry)}${entry.numberTentative ? " (tentative number)" : ""}, ${entry.title}, ${formatLongDate(entry.date)}, ${MEETING_STATE_LABEL[entry.state]}. ${highlightLabel}Open details.`}
      className={`block w-full rounded-lg border px-2 py-1.5 text-left text-xs transition-colors hover:border-[#00362a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00362a] ${style.box}`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="font-mono font-medium tabular-nums text-[#1a1c1b]">{meetingSeriesLabel(entry)}{entry.numberTentative ? <span className="ml-1 font-sans text-[10px] font-normal text-[#50625b]" title="Tentative until the Term is activated">tentative</span> : null}</span>
        <MeetingStateBadge state={entry.state} />
      </span>
      <span className={`mt-0.5 block text-[#1a1c1b] ${entry.state === "cancelled" ? "line-through decoration-[#ba1a1a]" : ""} ${compact ? "truncate" : ""}`}>{entry.title}</span>
      {entry.startsAt ? <span className="block tabular-nums text-[#404945]">{formatTimeRange(entry.startsAt, entry.endsAt, entry.timeZone || timeZone)}</span> : null}
      {!compact && moduleLabel ? <span className="block text-[#50625b]">{moduleLabel}</span> : null}
    </button>
  );
}
