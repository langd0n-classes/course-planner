"use client";

import Link from "next/link";
import { useNarrowWorkspace } from "./useNarrowWorkspace";
import { Fragment, useImperativeHandle, useMemo, useState, type ReactNode, type Ref } from "react";
import { isNotCovered } from "@/lib/topic-action-delivery";
import type {
  CalendarSlotDto,
  CalendarSlotTeachingDaySwapDto,
  CourseDto,
  Id,
  TermActivityDto,
  TermActivityRevisionDto,
  TermCalendarExceptionDto,
  TermDto,
} from "@/lib/redesign-contract";
import {
  addDays,
  buildTermWorkspaceModel,
  clipWorkWindows,
  defaultCalendarView,
  DEFAULT_ROLLING_DAYS,
  meetingSeriesLabel,
  meetingZoneResolver,
  monthWeeks,
  ROLLING_DAY_OPTIONS,
  shiftAnchor,
  termMonths,
  todayOrNextMeetings,
  visibleRange,
  workWindowDates,
  workWindowTypeOrder,
  type CalendarMeeting,
  type CalendarGap,
  type CalendarMilestone,
  type CalendarView,
  type ClippedWorkWindow,
  type TermCalendarModel,
} from "@/lib/term-calendar";
import type { CoverageEvent, TermCoverage } from "@/lib/term-coverage";
import TermCoveragePanel, { coverageSignals } from "./TermCoveragePanel";
import ActionNotice from "./ActionNotice";
import { effectiveRevision } from "@/lib/term-revision-rules";
import { buildTermWorkload } from "@/lib/term-workload";
import TermWorkloadPanel, { formatWorkloadEffort, OutsideTermEffortList, WorkloadItemList } from "./TermWorkloadPanel";
import { useCalendarItemInspector, type OpenCalendarItem, type ItemControl } from "./useCalendarItemInspector";
import { WorkItemInspector } from "./WorkItemInspector";
import LifecycleBadge from "./LifecycleBadge";
import MeetingInspector, { useMeetingMaterials } from "./MeetingInspector";
import {
  CalendarEntryView,
  formatDate,
  formatLongDate,
  formatShortDate,
  MeetingStateBadge,
} from "./TermCalendarParts";

export type ModuleCalendarControls = {
  openItem: OpenCalendarItem;
  showModule: (id: Id, firstDate: string) => void;
};

type Props = {
  moduleControlsRef?: Ref<ModuleCalendarControls>;
  onReturnToModule?: (id: Id) => void;
  term: TermDto;
  course: CourseDto;
  siblingTerms: TermDto[];
  today: string;
  timeZone: string;
  calendarSlots: CalendarSlotDto[];
  teachingDaySwaps?: CalendarSlotTeachingDaySwapDto[];
  exceptions: TermCalendarExceptionDto[];
  termActivities: TermActivityDto[];
  revisionsByTermActivityId: Record<Id, { planned: TermActivityRevisionDto | null; delivered: TermActivityRevisionDto | null }>;
  learningModuleLabels: Map<Id, string>;
  learningModuleSequences?: Map<Id, number>;
  topicLabels: Map<Id, string>;
  /** Setup, adoption, placement, and lifecycle controls rendered beside the calendar title. */
  headerActions?: React.ReactNode;
  todayPanel?: ReactNode;
  onPlaceMeetings?: (gap?: CalendarGap) => void;
  onDateMilestones?: (activityId?: Id, milestoneId?: Id) => void;
  coverage?: TermCoverage;
  calendarModel?: TermCalendarModel;
  onCorrectTopicActions?: (id: Id) => (() => void) | undefined;
  attentionExtras?: ReactNode;
  effortEditor?: ReactNode;
  onApplied: () => Promise<void>;
};

const VIEW_LABEL: Record<CalendarView, string> = {
  whole_term: "Whole term",
  work_week: "Work week",
  rolling_days: "Rolling days",
};

const WEEKDAY_HEADERS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const WEEKDAY_LABEL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function clamp(date: string, low: string, high: string) {
  return date < low ? low : date > high ? high : date;
}

function MobileNextMeeting(props: {
  meetings: CalendarMeeting[];
  isToday: boolean;
  timeZone: string;
  learningModuleLabels: Map<Id, string>;
  topicLabels: Map<Id, string>;
  openItem: OpenCalendarItem;
}) {
  const primary = props.meetings[0] ?? null;
  const materials = useMeetingMaterials(primary?.revision.topicActions.map((action) => action.topicVersionId) ?? []);
  if (!primary) {
    return (
      <section aria-label="Today or next meeting" className="rounded-xl border border-[#c0c8c4] bg-white p-4 md:hidden">
        <p className="text-sm text-[#404945]">No upcoming meeting is scheduled.</p>
      </section>
    );
  }
  return (
    <section aria-label="Today or next meeting" className="space-y-3 md:hidden">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-[#50625b]">
        {props.isToday ? "Today" : `Next meeting · ${formatLongDate(primary.date)}`}
      </h2>
      {props.meetings.map((meeting, index) => (
        <article key={meeting.key} className="rounded-xl border border-[#c0c8c4] bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-sm font-medium tabular-nums">{meetingSeriesLabel(meeting)}{meeting.numberTentative ? <span className="ml-1 font-sans text-[10px] font-normal text-[#50625b]" title="Tentative until the Term is activated">tentative</span> : null}</p>
            <MeetingStateBadge state={meeting.state} />
          </div>
          <p className="mt-1 text-base font-semibold text-[#1a1c1b]">{meeting.title}</p>
          <p className="mt-1 text-sm text-[#404945]">{meeting.revision.summary || "No preparation notes recorded."}</p>
          {meeting.revision.topicActions.length > 0 ? (
            <p className="mt-2 text-sm text-[#404945]">
              Topics: {meeting.revision.topicActions.map((action) => `${props.topicLabels.get(action.topicVersionId) ?? "Topic"}${isNotCovered(action) ? " (not covered)" : ""}`).join(", ")}
            </p>
          ) : null}
          {index === 0 && materials.items.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm">
              {materials.items.map((item) => (
                <li key={item.id}><a href={item.uri} target="_blank" rel="noreferrer" className="text-[#1e4d40] underline">{item.title}</a></li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            data-event-key={`phone:${meeting.key}`}
            data-event-activity-id={meeting.activity.id}
            onClick={(event) => props.openItem(meeting.activity.id, event.currentTarget)}
            className="mt-3 w-full rounded-lg bg-[#00362a] px-4 py-3 text-sm font-medium text-white"
          >
            Open details and delivery controls
          </button>
        </article>
      ))}
    </section>
  );
}

const WINDOW_COLORS = [
  "border-emerald-700 bg-emerald-50 text-emerald-950",
  "border-blue-700 bg-blue-50 text-blue-950",
  "border-violet-700 bg-violet-50 text-violet-950",
  "border-amber-700 bg-amber-50 text-amber-950",
  "border-rose-700 bg-rose-50 text-rose-950",
  "border-cyan-700 bg-cyan-50 text-cyan-950",
  "border-orange-700 bg-orange-50 text-orange-950",
  "border-fuchsia-700 bg-fuchsia-50 text-fuchsia-950",
];

function WorkWindows({ windows, dates, itemControl, typeOrder }: {
  windows: ClippedWorkWindow[];
  dates: string[];
  /** Activity Type keys in a stable order. Each type takes the color at its position until the palette runs out. */
  typeOrder: readonly string[];
  itemControl: ItemControl;
}) {
  if (windows.length === 0) return null;
  const workWindowColor = (typeKey: string) => WINDOW_COLORS[Math.max(0, typeOrder.indexOf(typeKey)) % WINDOW_COLORS.length];
  return (
    <section aria-label="Work windows" className="mb-3 space-y-2">
      <h2 className="text-sm font-semibold text-[#1a1c1b]">Work windows</h2>
      <ul aria-label="Visible work windows" className="space-y-2 md:hidden">
        {windows.map(({ activity, title, typeKey, start, end, phases, continuesBefore, continuesAfter }) => {
          const heading = `${title} · ${activity.adoptedLabel}`;
          const datesLabel = `Starts ${formatLongDate(start.date)} · Due ${formatLongDate(end.date)}`;
          const before = continuesBefore ? "Continues before this range" : null;
          const after = continuesAfter ? "Continues after this range" : null;
          const phaseLabels = phases.map(({ date, milestone }) => `${milestone.label} · ${formatLongDate(date)}`);
          const visibleLabel = [heading, datesLabel, before, after, ...phaseLabels].filter(Boolean).join(" ");
          return (
            <li key={activity.id}>
              <button {...itemControl(activity.id, "window-list", visibleLabel)} className={`block w-full break-words rounded-lg border p-2 text-left text-sm ${workWindowColor(typeKey)}`}>
                <span className="block font-semibold">{heading}</span>
                <span className="block">{datesLabel}</span>
                {before ? <span className="block">{before}</span> : null}
                {after ? <span className="block">{after}</span> : null}
                {phases.map(({ milestone }, index) => <span className="block pl-4" key={milestone.id}>{phaseLabels[index]}</span>)}
              </button>
            </li>
          );
        })}
      </ul>
      {windows.map((workWindow) => {
        const { activity, title, typeKey, phases, visibleStart, visibleEnd, continuesBefore, continuesAfter } = workWindow;
        const firstColumn = dates.indexOf(visibleStart);
        const visibleDates = dates.slice(firstColumn, dates.indexOf(visibleEnd) + 1);
        const splits = visibleDates.flatMap((date, index) => {
          const labels = phases.filter((phase) => phase.date === date).map(({ milestone }) => milestone.label);
          return labels.length ? [{ date, index, label: labels.join(", ") }] : [];
        });
        const visibleLabel = [
          `${title} · ${activity.adoptedLabel}`,
          continuesBefore && "Continues before",
          continuesAfter && "Continues after",
          ...splits.map(({ label }) => label),
        ].filter(Boolean).join(" ");
        return (
          <div key={activity.id} className="hidden gap-3 md:grid md:[grid-template-columns:var(--day-tracks)]">
            <button
              {...itemControl(activity.id, "window-bar", visibleLabel)}
              style={{ gridColumn: `${firstColumn + 1} / ${firstColumn + visibleDates.length + 1}` }}
              className={`min-w-0 rounded-lg border text-left text-sm ${workWindowColor(typeKey)} ${continuesBefore ? "rounded-l-none" : ""} ${continuesAfter ? "rounded-r-none" : ""}`}
            >
              <span className="block break-words px-2 py-1">
                <span className="font-semibold">{title}</span> · {activity.adoptedLabel}
                {continuesBefore ? <span className="ml-2 text-xs"><span aria-hidden="true">← </span>Continues before</span> : null}
                {continuesAfter ? <span className="ml-2 text-xs">Continues after<span aria-hidden="true"> →</span></span> : null}
              </span>
              <span
                className="grid gap-3"
                style={{ gridTemplateColumns: `repeat(${visibleDates.length}, minmax(0, 1fr))` }}
              >
                {splits.map(({ date, index, label }) => (
                  <span
                    key={date}
                    style={{ gridColumn: index + 1 }}
                    className="break-words border-l-2 border-current px-1 text-xs"
                  >
                    {label}<span className="sr-only"> · {formatLongDate(date)}</span>
                  </span>
                ))}
              </span>
            </button>
          </div>
        );
      })}
    </section>
  );
}

export default function TermCalendar(props: Props) {
  const { term, today, timeZone } = props;
  const [highlightedModule, setHighlightedModule] = useState<Id>();
  const [chosenView, setView] = useState<CalendarView | null>(null);
  const narrow = useNarrowWorkspace();
  const view = chosenView ?? (narrow ? "work_week" : defaultCalendarView(term.status));
  const [anchor, setAnchor] = useState(() => clamp(today, term.startDate, term.endDate));
  const [rollingDays, setRollingDays] = useState<number>(DEFAULT_ROLLING_DAYS);
  const [overlay, setOverlay] = useState<"workload" | "coverage" | null>(null);
  const [topicId, setTopicId] = useState("");
  const [showAllGaps, setShowAllGaps] = useState(false);
  const showWorkload = overlay === "workload";
  const showCoverage = overlay === "coverage" && props.coverage;
  const coverageByDate = useMemo(() => {
    const byDate = new Map<string, CoverageEvent[]>();
    if (!showCoverage) return byDate;
    for (const topic of showCoverage.topics) {
      if (topicId && topic.id !== topicId) continue;
      for (const event of topic.events) {
        const events = byDate.get(event.date) ?? [];
        events.push(event);
        byDate.set(event.date, events);
      }
    }
    return byDate;
  }, [showCoverage, topicId]);
  const [explicitDate, setExplicitDate] = useState(false);
  const { openActivityId, openItem, close, calendarRef, headingRef } = useCalendarItemInspector();
  const [announcement, setAnnouncement] = useState("");

  const model = useMemo(
    () =>
      props.calendarModel ?? buildTermWorkspaceModel({
        term,
        today,
        timeZone,
        calendarSlots: props.calendarSlots,
        teachingDaySwaps: props.teachingDaySwaps,
        exceptions: props.exceptions,
        termActivities: props.termActivities,
        revisionsByTermActivityId: props.revisionsByTermActivityId,
        learningModuleSequences: props.learningModuleSequences,
      }),
    [props.calendarModel, term, today, timeZone, props.calendarSlots, props.teachingDaySwaps, props.exceptions, props.termActivities, props.revisionsByTermActivityId, props.learningModuleSequences],
  );

  const workload = useMemo(
    () => buildTermWorkload(model, { start: term.startDate, end: term.endDate }),
    [model, term.startDate, term.endDate],
  );
  const workloadByWeek = new Map(workload.weeks.map((week) => [week.weekStart, week]));

  const zoneForMeeting = useMemo(
    () => meetingZoneResolver({ termActivities: props.termActivities, meetingPatterns: term.meetingPatterns ?? [], exceptions: props.exceptions, calendarSlots: props.calendarSlots, teachingDaySwaps: props.teachingDaySwaps, timeZone }),
    [props.termActivities, term.meetingPatterns, props.exceptions, props.calendarSlots, props.teachingDaySwaps, timeZone],
  );
  const openMeeting = model.meetings.find(({ activity }) => activity.id === openActivityId);
  const openActivity = props.termActivities.find(({ id, archivedAt }) => id === openActivityId && !archivedAt);
  const openPair = openActivity && props.revisionsByTermActivityId[openActivity.id];
  const openRevision = effectiveRevision(openPair);
  const focusTarget = todayOrNextMeetings(model, today);

  function itemTitle(activity: TermActivityDto) {
    return effectiveRevision(props.revisionsByTermActivityId[activity.id])?.title || activity.adoptedLabel;
  }

  const highlightedActivityIds = useMemo(() => new Set(
    props.termActivities.filter((activity) => highlightedModule && activity.termLearningModuleId === highlightedModule)
      .map(({ id }) => id),
  ), [highlightedModule, props.termActivities]);

  const itemControl: ItemControl = (activityId, key, visibleLabel) => {
    const revision = effectiveRevision(props.revisionsByTermActivityId[activityId]);
    const workDates = revision && workWindowDates(revision, timeZone);
    const endpoints = [
      workDates?.start && { date: workDates.start.date, prefix: "starts " },
      workDates?.end && { date: workDates.end.date, prefix: "due " },
    ].filter((endpoint) => endpoint != null);
    const dates = endpoints.length ? endpoints
      : [...new Set(workDates?.points.map(({ date }) => date))].map((date) => ({ date, prefix: "" }));
    const dateContext = dates.length
      ? dates.map(({ date, prefix }) => ({ label: formatLongDate(date), prefix }))
        .filter(({ label }) => !visibleLabel.includes(label))
        .map(({ label, prefix }) => prefix + label)
        .join(", ")
      : "no dates";
    const highlighted = highlightedActivityIds.has(activityId);
    return {
      type: "button",
      "aria-label": `${visibleLabel}${dateContext ? `, ${dateContext}` : ""}. ${highlighted ? "In highlighted module. " : ""}Open details.`,
      "data-event-key": `${key}:${activityId}`,
      "data-module-highlighted": highlighted ? "true" : undefined,
      "data-event-activity-id": activityId,
      onClick: (event) => openItem(activityId, event.currentTarget),
    };
  };

  const range = view === "whole_term" ? null : visibleRange({ view, anchor, rollingDays, explicitDate });
  const rangeLabel = range
    ? `${formatDate(range.start, { month: "short", day: "numeric" })} – ${formatDate(range.end, { month: "short", day: "numeric", year: "numeric" })}`
    : `${formatDate(term.startDate, { month: "short", day: "numeric" })} – ${formatDate(term.endDate, { month: "short", day: "numeric", year: "numeric" })}`;

  function changeView(next: CalendarView) {
    // An explicitly chosen date, a weekend included, survives a view switch. Paging and Today clear it.
    setView(next);
    setAnnouncement(`${VIEW_LABEL[next]} view.`);
  }

  function selectDate(date: string) {
    setAnchor(date);
    setExplicitDate(true);
    setView(view === "whole_term" ? "work_week" : view);
    setAnnouncement(`Showing the week of ${formatLongDate(date)}.`);
  }

  useImperativeHandle(props.moduleControlsRef, () => ({
    openItem,
    showModule(id, firstDate) {
      setHighlightedModule(id);
      selectDate(firstDate);
      requestAnimationFrame(() => {
        headingRef.current?.focus({ preventScroll: true });
        headingRef.current?.scrollIntoView?.({ block: "start" });
      });
    },
  }));

  function page(direction: -1 | 1) {
    setExplicitDate(false);
    // A widened weekend week pages from the Monday it shows, not from the coming week.
    setAnchor((current) => (view === "work_week" ? addDays(visibleRange({ view, anchor: current, rollingDays, explicitDate }).start, 7 * direction) : shiftAnchor({ view, anchor: current, direction, rollingDays })));
  }

  const swapByDate = useMemo(() => {
    // The pinned calendar's swap wins over slot-borne data, as it does on the server.
    const map = new Map<string, CalendarSlotTeachingDaySwapDto>();
    for (const slot of props.calendarSlots) if (slot.teachingDaySwap) map.set(slot.date, slot.teachingDaySwap);
    for (const swap of props.teachingDaySwaps ?? []) map.set(swap.actualDate, swap);
    return map;
  }, [props.calendarSlots, props.teachingDaySwaps]);
  const entryProps = {
    timeZone, learningModuleLabels: props.learningModuleLabels, openItem, highlightedActivityIds,
    gapResolution: (gap: CalendarGap) => {
      const place = props.onPlaceMeetings;
      const compatible = model.undatedMeetings.some(({ activity }) => !gap.typeVersionId
        || activity.activityTypeVersionId === gap.typeVersionId || (activity.activityTypeId && activity.activityTypeId === gap.typeKey));
      return place && compatible
        ? { action: { label: "Place a meeting", onClick: () => place(gap) } }
        : { reason: term.status === "closed" ? "This Term is closed." : "No unplaced meeting of this type is available." };
    },
    milestoneTitle: (entry: CalendarMilestone) => itemTitle(entry.activity),
  };
  const incompleteWorkWindows = model.incompleteWorkWindows;
  const attentionCount = model.awaitingConfirmation.length + model.gaps.length + model.undatedMeetings.length + incompleteWorkWindows.length;
  const pastGaps = model.gaps.filter((gap) => gap.date < today);

  return (
    <section ref={calendarRef} aria-labelledby="term-calendar-heading" className="space-y-4 rounded-2xl border border-[#c0c8c4] bg-[#f9faf7] p-4 sm:p-6 [&_[data-module-highlighted=true]]:ring-2 [&_[data-module-highlighted=true]]:ring-[#1e4d40]">
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>

      <header className="space-y-3">
        <nav aria-label="Course and term" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <Link href={`/courses/${term.courseId}`} className="font-medium text-[#1e4d40] hover:underline">← {props.course.number} · {props.course.title}</Link>
          <Link href={`/courses/${term.courseId}#topics`} className="text-[#404945] hover:underline">Topics</Link>
          {props.siblingTerms.length > 1 ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-[#50625b]">Terms:</span>
              {props.siblingTerms.map((sibling) => sibling.id === term.id ? (
                <span key={sibling.id} aria-current="page" className="rounded-full bg-[#d3e7de] px-2 py-0.5 text-xs font-semibold text-[#23342e]">{sibling.code}</span>
              ) : (
                <Link key={sibling.id} href={`/terms/${sibling.id}`} className="rounded-full border border-[#c0c8c4] px-2 py-0.5 text-xs text-[#404945] hover:bg-white">{sibling.code}</Link>
              ))}
            </span>
          ) : null}
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 id="term-calendar-heading" ref={headingRef} tabIndex={-1} className="text-2xl font-bold tracking-tight text-[#1a1c1b] sm:text-3xl">{term.name}</h1>
            <p className="mt-1 text-sm tabular-nums text-[#404945]">{term.code} · {term.startDate} – {term.endDate} · Times in {timeZone.replace("_", " ")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <LifecycleBadge status={term.status} />
            {props.headerActions}
          </div>
        </div>
      </header>

      {props.todayPanel}

      {!props.todayPanel ? (
        <MobileNextMeeting
          meetings={focusTarget.meetings}
          isToday={focusTarget.isToday}
          timeZone={timeZone}
          learningModuleLabels={props.learningModuleLabels}
          topicLabels={props.topicLabels}
          openItem={openItem}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-3" role="toolbar" aria-label="Calendar controls">
        <div role="group" aria-label="Calendar view" className="inline-flex overflow-hidden rounded-full border border-[#c0c8c4] bg-white">
          {(Object.keys(VIEW_LABEL) as CalendarView[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => changeView(key)}
              className={`px-3 py-1.5 text-sm font-medium ${view === key ? "bg-[#00362a] text-white" : "text-[#1a1c1b] hover:bg-[#f3f4f1]"}`}
            >
              {VIEW_LABEL[key]}
            </button>
          ))}
        </div>
        {view === "rolling_days" ? (
          <label className="flex items-center gap-2 text-sm text-[#404945]">
            Days
            <select aria-label="Rolling days duration" value={rollingDays} onChange={(event) => setRollingDays(Number(event.target.value))} className="rounded-lg border border-[#c0c8c4] bg-white p-1.5">
              {ROLLING_DAY_OPTIONS.map((count) => <option key={count} value={count}>{count} days</option>)}
            </select>
          </label>
        ) : null}
        {view !== "whole_term" ? (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => page(-1)} aria-label="Previous" className="rounded-lg border border-[#c0c8c4] bg-white px-3 py-1.5 text-sm hover:bg-[#f3f4f1]">‹ Previous</button>
            <button type="button" onClick={() => { setAnchor(today); setExplicitDate(false); setAnnouncement("Showing today."); }} className="rounded-lg border border-[#c0c8c4] bg-white px-3 py-1.5 text-sm font-medium hover:bg-[#f3f4f1]">Today</button>
            <button type="button" onClick={() => page(1)} aria-label="Next" className="rounded-lg border border-[#c0c8c4] bg-white px-3 py-1.5 text-sm hover:bg-[#f3f4f1]">Next ›</button>
          </div>
        ) : (
          <button type="button" onClick={() => { setAnchor(clamp(today, term.startDate, term.endDate)); setExplicitDate(false); setView("work_week"); setAnnouncement("Showing today."); }} className="rounded-lg border border-[#c0c8c4] bg-white px-3 py-1.5 text-sm font-medium hover:bg-[#f3f4f1]">Today</button>
        )}
        <button
            type="button"
            aria-pressed={showWorkload}
            onClick={() => setOverlay(showWorkload ? null : "workload")}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${showWorkload ? "border-[#00362a] bg-[#00362a] text-white" : "border-[#c0c8c4] bg-white hover:bg-[#f3f4f1]"}`}
          >
            Workload
          </button>
        {props.coverage ? <button type="button" id="term-coverage" aria-pressed={Boolean(showCoverage)}
          onClick={() => setOverlay(showCoverage ? null : "coverage")}
          className="rounded-lg border border-[#c0c8c4] bg-white px-3 py-1.5 text-sm font-medium aria-pressed:bg-[#00362a] aria-pressed:text-white">Coverage</button> : null}
        <p className="text-sm font-semibold tabular-nums text-[#1a1c1b]" aria-live="polite">{rangeLabel}</p>
      </div>

      {highlightedModule ? <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        <p className="min-w-0 break-words font-medium text-[#1e4d40]">Highlighted module: {props.learningModuleLabels.get(highlightedModule)}</p>
        <button type="button" className="min-h-6 text-[#1e4d40] underline" onClick={() => props.onReturnToModule?.(highlightedModule)}>Return to module</button>
        <button type="button" className="min-h-6 text-[#1e4d40] underline" onClick={() => setHighlightedModule(undefined)}>Clear highlight</button>
      </div> : null}
      {showCoverage ? <TermCoveragePanel coverage={showCoverage} topicId={topicId} onTopic={setTopicId} itemControl={itemControl} /> : null}
      {view === "whole_term" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Whole term calendar">
          {termMonths(term.startDate, term.endDate).map((monthStart) => (
            <section key={monthStart} aria-label={formatDate(monthStart, { month: "long", year: "numeric" })} className="rounded-xl border border-[#c0c8c4] bg-white p-3">
              <h2 className="text-sm font-semibold text-[#1a1c1b]">{formatDate(monthStart, { month: "long", year: "numeric" })}</h2>
              <div className="mt-2 grid grid-cols-[repeat(7,minmax(0,1fr))_minmax(4rem,1.5fr)] gap-1 text-center text-[11px] font-semibold text-[#50625b]" aria-hidden="true">
                {WEEKDAY_HEADERS.map((name) => <span key={name}>{name}</span>)}
                <span>Workload</span>
              </div>
              <div className="mt-1 grid grid-cols-[repeat(7,minmax(0,1fr))_minmax(4rem,1.5fr)] gap-1">
                {monthWeeks(monthStart).map((dates) => {
                  const week = workloadByWeek.get(dates[0]);
                  return (
                    <Fragment key={dates[0]}>
                      {dates.map((date) => {
                        const inMonth = date.slice(0, 7) === monthStart.slice(0, 7);
                        if (!inMonth) return <span key={date} aria-hidden="true" />;
                        const inTerm = date >= term.startDate && date <= term.endDate;
                        const entries = model.entriesByDate.get(date) ?? [];
                        const meetings = entries.filter((entry) => entry.kind === "meeting");
                        const gaps = entries.filter((entry) => entry.kind === "gap");
                        const holiday = entries.find((entry) => entry.kind === "holiday");
                        const milestones = entries.filter((entry) => entry.kind === "milestone");
                        const signals = coverageSignals(coverageByDate.get(date) ?? []);
                        const highlighted = [...meetings, ...milestones].some(
                          ({ activity }) => highlightedActivityIds.has(activity.id),
                        );
                        const flags = [
                          explicitDate && date === anchor ? "Selected" : null,
                          highlighted ? "highlighted module activities" : null,
                          ...signals.map(({ label }) => label),
                          meetings.length ? `${meetings.length} meeting${meetings.length === 1 ? "" : "s"}` : null,
                          gaps.length ? `${gaps.length} gap${gaps.length === 1 ? "" : "s"}` : null,
                          holiday && holiday.kind === "holiday" ? holiday.label : null,
                          swapByDate.has(date) ? `follows ${WEEKDAY_LABEL[swapByDate.get(date)!.effectiveWeekday]} schedule` : null,
                          milestones.length ? `${milestones.length} milestone${milestones.length === 1 ? "" : "s"}` : null,
                          meetings.some((entry) => entry.kind === "meeting" && entry.state === "cancelled") ? "cancelled" : null,
                          meetings.some((entry) => entry.kind === "meeting" && entry.state === "awaiting_confirmation") ? "awaiting confirmation" : null,
                        ].filter(Boolean);
                        const isToday = date === today;
                        const isBoundary = date === term.startDate || date === term.endDate;
                        return (
                          <button
                            key={date}
                            type="button"
                            disabled={!inTerm}
                            onClick={() => selectDate(date)}
                            aria-current={isToday ? "date" : undefined}
                            data-module-highlighted={highlighted ? "true" : undefined}
                            aria-label={`${formatLongDate(date)}${isBoundary ? (date === term.startDate ? ", first day of term" : ", last day of term") : ""}${flags.length ? `: ${flags.join(", ")}` : ""}`}
                            className={`flex min-h-12 flex-col items-center justify-start rounded border px-0.5 py-1 text-xs tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00362a] ${
                              !inTerm ? "border-transparent text-[#c0c8c4]" : isToday ? "border-[#00362a] bg-[#d3e7de] font-bold" : holiday ? "border-[#683a32]/30 bg-[#ffedea]" : "border-[#e2e3e0] hover:border-[#00362a]"
                            } ${isBoundary ? "ring-1 ring-[#1e4d40]" : ""}`}
                          >
                            <span>{Number(date.slice(8))}</span>
                            <span className="mt-0.5 flex flex-wrap justify-center gap-0.5 text-[9px] leading-none" aria-hidden="true">
                              {meetings.length ? <span className="text-[#1e4d40]">●{meetings.length > 1 ? meetings.length : ""}</span> : null}
                              {gaps.length ? <span className="font-bold text-[#8f4e00]">!</span> : null}
                              {milestones.length ? <span className="text-[#683a32]">◆</span> : null}
                              {signals.map(({ symbol }) => <b key={symbol}>{symbol}</b>)}
                            </span>
                          </button>
                        );
                      })}
                      {week && !showCoverage ? (
                        <div role="group" aria-label={`Workload for ${formatLongDate(week.weekStart)}`} className="self-center text-center text-[11px] leading-tight tabular-nums text-[#404945]">
                          <p className="font-semibold">{formatWorkloadEffort(week.total)}</p>
                          {week.hasOverlap ? <p>Overlapping work</p> : null}
                        </div>
                      ) : <span aria-hidden="true" />}
                    </Fragment>
                  );
                })}
              </div>
            </section>
          ))}
          <p className="text-xs text-[#50625b] sm:col-span-2 xl:col-span-3">
            <span aria-hidden="true">● meeting · <b>!</b> gap · ◆ milestone · </span>Select a date to open its week.
          </p>
        </div>
      ) : range ? (
        <div
          className="min-w-0 md:overflow-x-auto"
          style={{ "--day-tracks": `repeat(${range.dates.length}, minmax(${view === "rolling_days" ? "11rem" : "7rem"}, 1fr))` } as React.CSSProperties}
        >
          <WorkWindows
            windows={clipWorkWindows(model.workWindows, range, { skipWeekends: view === "work_week" && range.dates.length === 5 })}
            dates={range.dates} itemControl={itemControl} typeOrder={workWindowTypeOrder(model.workWindows)}
          />
          <div className="grid gap-3 md:[grid-template-columns:var(--day-tracks)]" aria-label={`${VIEW_LABEL[view]} calendar`}>
            {range.dates.map((date) => {
              const entries = model.entriesByDate.get(date) ?? [];
              const isToday = date === today;
              const outside = date < term.startDate || date > term.endDate;
              return (
                <section
                  key={date}
                  aria-label={formatLongDate(date)}
                  aria-current={isToday ? "date" : undefined}
                  className={`rounded-xl border bg-white p-2.5 ${isToday ? "border-[#00362a] shadow-md" : "border-[#c0c8c4]"} ${outside ? "opacity-60" : ""}`}
                >
                  <h2 className={`text-sm font-semibold tabular-nums ${isToday ? "text-[#00362a]" : "text-[#1a1c1b]"}`}>
                    {formatLongDate(date)}{explicitDate && date === anchor ? <span className="ml-1 text-[10px] text-[#1e4d40]">Selected</span> : null}{isToday ? <span className="ml-1 rounded-full bg-[#00362a] px-1.5 py-0.5 text-[10px] font-semibold text-white">Today</span> : null}
                  </h2>
                  {swapByDate.has(date) ? (
                    <p className="mt-1 text-xs font-medium text-[#1e4d40]" data-entry="teaching-day-swap">
                      Follows {WEEKDAY_LABEL[swapByDate.get(date)!.effectiveWeekday]} schedule
                    </p>
                  ) : null}
                  {coverageByDate.has(date) ? <p className="mt-1 text-xs font-semibold">{coverageSignals(coverageByDate.get(date)!).map(({ symbol, label }) => (
                    <span className="mr-1" key={symbol}><span aria-hidden="true">{symbol}</span><span className="sr-only">{label}</span></span>
                  ))}</p> : null}
                  <div className="mt-2 space-y-1.5">
                    {entries.length === 0 ? <p className="text-xs text-[#717975]">{outside ? "Outside the term" : "Nothing scheduled"}</p> : null}
                    {entries.map((entry) => <CalendarEntryView key={entry.key} entry={entry} {...entryProps} />)}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      ) : null}

      {range && showWorkload ? (
        <div className="space-y-3">
          {workload.weeks.filter(({ weekStart }) => weekStart <= range.end && addDays(weekStart, 6) >= range.start)
            .map((week) => <TermWorkloadPanel key={week.weekStart} week={week} itemControl={itemControl} />)}
          <OutsideTermEffortList itemControl={itemControl} items={workload.outsideItems.filter(({ window }) =>
            window.start.date <= range.end && window.end.date >= range.start)} />
        </div>
      ) : null}
      {!range ? <OutsideTermEffortList itemControl={itemControl} items={workload.outsideItems} /> : null}
      {(!range || showWorkload) && workload.undatedItems.length ? (
        <section aria-label="Term workload without dates" className="rounded-xl border border-[#c0c8c4] bg-white p-4 text-sm">
          <WorkloadItemList label="Not dated in this Term" items={workload.undatedItems} itemControl={itemControl} />
        </section>
      ) : null}

      {showWorkload ? props.effortEditor : null}
      {props.coverage?.assessments.length ? <details id="term-assessments" className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
        <summary className="cursor-pointer">Assessments ({props.coverage.assessments.length})</summary>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {props.coverage.assessments.map((activity) => <li key={activity.id}><button {...itemControl(activity.id, "assessment", itemTitle(activity))} className="min-h-6 min-w-6 text-left text-[#1e4d40] underline">{itemTitle(activity)}</button></li>)}
        </ul>
      </details> : null}
      <section aria-labelledby="calendar-attention" className="rounded-xl border border-[#c0c8c4] bg-white p-4">
        <h2 id="calendar-attention" tabIndex={-1} className="scroll-mt-4 text-sm font-semibold text-[#1a1c1b]">Needs attention</h2>
        {model.gaps.length ? <p className="mt-1 text-sm text-[#404945]">
          {model.gaps.length === 1 ? "1 expected meeting has" : `${model.gaps.length} expected meetings have`} no meeting scheduled.
        </p> : null}
        {attentionCount === 0 && model.undatedMilestones.length === 0 && !props.attentionExtras ? (
          <p className="mt-1 text-sm text-[#404945]">Nothing needs attention.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {model.awaitingConfirmation.map((meeting) => (
              <li key={meeting.key} className="flex flex-wrap items-center gap-2">
                <MeetingStateBadge state="awaiting_confirmation" />
                <button type="button" data-event-key={`attention:${meeting.key}`} data-event-activity-id={meeting.activity.id} onClick={(event) => openItem(meeting.activity.id, event.currentTarget)} className="min-h-6 min-w-6 font-medium text-[#1e4d40] underline">
                  {meetingSeriesLabel(meeting)} · {formatShortDate(meeting.date)}
                </button>
              </li>
            ))}
            {model.gaps.slice(0, showAllGaps ? undefined : 12).map((gap) => (
              <li key={gap.key} className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-dashed border-[#8f4e00] px-2 py-0.5 text-[11px] font-semibold text-[#5c3100]">Gap{gap.date < today ? " · past" : ""}</span>
                <button type="button" onClick={() => {
                  const { action } = entryProps.gapResolution(gap);
                  selectDate(gap.date);
                  action?.onClick();
                }} className="min-h-6 min-w-6 font-medium text-[#1e4d40] underline">
                  No {gap.typeLabel.toLowerCase()} on {formatShortDate(gap.date)}
                </button>
              </li>
            ))}
            {model.gaps.length > 12 ? <li>
              <ActionNotice action={{
                label: showAllGaps ? "Show fewer gaps" : `…and ${model.gaps.length - 12} more gaps.`,
                expanded: showAllGaps, onClick: () => setShowAllGaps((open) => !open),
              }}>{pastGaps.length ? <span>{pastGaps.length} past gaps · </span> : null}</ActionNotice>
            </li> : null}
            {model.undatedMeetings.length > 0 ? (
              <li className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#fff0db] px-2 py-0.5 text-[11px] font-semibold text-[#5c3100]">Undated</span>
                <span>{model.undatedMeetings.length} meeting{model.undatedMeetings.length === 1 ? "" : "s"} without a date: {model.undatedMeetings.slice(0, 4).map(({ activity, revision }) => revision.title || activity.adoptedLabel).join(", ")}{model.undatedMeetings.length > 4 ? "…" : ""}</span>
                {props.onPlaceMeetings ? <button type="button" onClick={() => props.onPlaceMeetings?.()} className="min-h-6 min-w-6 font-medium text-[#1e4d40] underline">Place meetings on the calendar</button> : null}
              </li>
            ) : null}
            {incompleteWorkWindows.map(({ activity, title, reason }) => {
              const label = `${title} · ${reason === "missing_due" ? "No dated due milestone" : "Due date is before the work window starts"}`;
              return (
                <li key={activity.id} className="text-[#404945]">
                  <button {...itemControl(activity.id, "attention", label)} className="min-h-6 min-w-6 text-left font-medium text-[#1e4d40] underline">
                    {label}
                  </button>
                </li>
              );
            })}
            {model.undatedMilestones.length > 0 ? (
              <li><ActionNotice title={`${model.undatedMilestones.length} milestone(s) without a date.`}
                {...(props.onDateMilestones
                  ? { action: { label: "Review undated milestones", onClick: () => props.onDateMilestones?.() } }
                  : { reason: "Milestone dating is unavailable for this Term." })} /></li>
            ) : null}
          </ul>
        )}
        {props.attentionExtras}
      </section>

      {openMeeting ? (
        <MeetingInspector
          key={openMeeting.key}
          meeting={openMeeting}
          model={model}
          timeZone={timeZone}
          zoneFor={(startsAt, preferDate) => zoneForMeeting(openMeeting.activity, { startsAt, preferDate })}
          calendarSlots={props.calendarSlots}
          learningModuleLabels={props.learningModuleLabels}
          topicLabels={props.topicLabels}
          editable={term.status === "active"}
          onCorrectTopicActions={props.onCorrectTopicActions?.(openMeeting.activity.id) ? () => {
            close(false);
            props.onCorrectTopicActions?.(openMeeting.activity.id)?.();
          } : undefined}
          onClose={close}
          onApplied={async (message) => {
            await props.onApplied();
            setAnnouncement(message);
            close();
          }}
        />
      ) : openActivity && openRevision ? (
        <WorkItemInspector key={openActivity.id} activity={openActivity} revision={openRevision}
          delivered={Boolean(openPair?.delivered)} timeZone={timeZone}
          milestoneEditor={term.status !== "closed" && !openPair?.delivered && openRevision.detail.behaviorFamily !== "meeting"
            && openRevision.milestones.some(({ occursAt }) => occursAt) ? {
              meetings: [
                ...model.meetings.map(({ activity, revision, date }) => ({
                  id: activity.id, label: `${revision.title || activity.adoptedLabel} · ${date}`,
                })),
                ...model.undatedMeetings.map(({ activity, revision }) => ({
                  id: activity.id, label: `${revision.title || activity.adoptedLabel} · No date`,
                })),
              ],
              today,
              onApplied: props.onApplied,
            } : undefined}
          learningModuleLabels={props.learningModuleLabels} topicLabels={props.topicLabels} onClose={close}
          onDateMilestones={!openPair?.delivered && props.onDateMilestones ? (milestoneId) => { close(false); props.onDateMilestones?.(openActivity.id, milestoneId); } : undefined} />
      ) : null}
    </section>
  );
}
