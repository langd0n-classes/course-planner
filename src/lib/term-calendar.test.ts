import { describe, expect, it } from "vitest";
import type {
  CalendarSlotDto,
  TermActivityDto,
  TermActivityRevisionDto,
  TermCalendarExceptionDto,
  TermMeetingPatternDto,
} from "@/lib/redesign-contract";
import { createCourseworkRevisionDetail, createTermActivityMilestone, createMeetingRevisionDetail, createTermActivity, createTermActivityRevision } from "@/lib/redesign-fixtures";
import {
  addDays,
  buildTermCalendarModel,
  clipWorkWindows,
  workWindowTypeOrder,
  defaultCalendarView,
  effectiveWeekdayMap,
  meetingSeriesLabel,
  relevantDeadlines,
  shiftAnchor,
  todayOrNextMeetings,
  visibleRange,
  workWeekStart,
} from "./term-calendar";

const ZONE = "America/New_York";
const LECTURE = "type-lecture";
const LAB = "type-lab";

function slot(date: string, slotType: CalendarSlotDto["slotType"] = "class_day", label: string | null = null): CalendarSlotDto {
  return {
    id: `slot-${date}`, termId: "term-1", academicCalendarEventId: null, date, slotType, label,
    source: null, instructionalCapacity: "normal", capacitySource: "baseline", capacityReason: null,
  };
}

function pattern(typeId: string, days: string[], overrides: Partial<TermMeetingPatternDto> = {}): TermMeetingPatternDto {
  return {
    id: `pattern-${typeId}`, termId: "term-1", activityTypeVersionId: typeId, label: null, daysOfWeek: days,
    startTimeLocal: "10:00", endTimeLocal: "11:00", timeZone: ZONE, startsOn: "2026-02-02", endsOn: "2026-05-15",
    ...overrides,
  };
}

type Pair = { planned: TermActivityRevisionDto | null; delivered: TermActivityRevisionDto | null };

function meeting(args: {
  id: string; typeId: string; label: string; ordinal: number | null; date: string | null;
  status?: string; delivered?: boolean; moduleId?: string | null;
  /** Stored series number; null leaves the meeting unnumbered (tentative). */
  number?: number | null; seriesId?: string | null;
}): { activity: TermActivityDto; pair: Pair } {
  const planned = createTermActivityRevision({
    id: `${args.id}-planned`, termActivityId: args.id, title: `${args.label} ${args.ordinal}`, milestones: [], topicActions: [],
    detail: createMeetingRevisionDetail(args.date
      ? { startsAt: `${args.date}T15:00:00Z`, endsAt: `${args.date}T16:00:00Z`, status: args.status ?? "scheduled" }
      : { startsAt: null, endsAt: null, status: args.status ?? "scheduled" }),
  });
  const delivered = args.delivered
    ? createTermActivityRevision({ ...planned, id: `${args.id}-delivered`, revision: 2 })
    : null;
  return {
    activity: createTermActivity({
      id: args.id, activityTypeVersionId: args.typeId, adoptedLabel: args.label, ordinal: args.ordinal,
      termLearningModuleId: args.moduleId ?? null, lifecycleState: null,
      meetingSeriesId: args.seriesId === undefined ? `series-${args.typeId}` : args.seriesId,
      seriesNumber: args.number ?? null,
      plannedRevisionId: planned.id, deliveredRevisionId: delivered?.id ?? null,
    }),
    pair: { planned, delivered },
  };
}

function build(args: {
  today?: string;
  slots?: CalendarSlotDto[];
  patterns?: TermMeetingPatternDto[];
  exceptions?: TermCalendarExceptionDto[];
  meetings?: ReturnType<typeof meeting>[];
}) {
  const meetings = args.meetings ?? [];
  return buildTermCalendarModel({
    today: args.today ?? "2026-02-02",
    timeZone: ZONE,
    termStart: "2026-02-02",
    termEnd: "2026-05-15",
    calendarSlots: args.slots ?? [],
    meetingPatterns: args.patterns ?? [],
    exceptions: args.exceptions ?? [],
    termActivities: meetings.map((entry) => entry.activity),
    revisionsByTermActivityId: Object.fromEntries(meetings.map((entry) => [entry.activity.id, entry.pair])),
  });
}

describe("work week alignment", () => {
  it("aligns every weekday, including Friday, to the Monday of the current week", () => {
    // 2026-02-02 is a Monday.
    expect(["2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05", "2026-02-06"].map(workWeekStart))
      .toEqual(Array(5).fill("2026-02-02"));
  });

  it("shows the coming work week on a weekend", () => {
    expect(workWeekStart("2026-02-07")).toBe("2026-02-09");
    expect(workWeekStart("2026-02-08")).toBe("2026-02-09");
  });

  it("returns five consecutive days Monday to Friday on a Friday", () => {
    const range = visibleRange({ view: "work_week", anchor: "2026-02-06", rollingDays: 7 });
    expect(range.dates).toEqual(["2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05", "2026-02-06"]);
  });

  it("starts Rolling days on the selected date and spans the chosen length", () => {
    const range = visibleRange({ view: "rolling_days", anchor: "2026-02-06", rollingDays: 10 });
    expect(range.dates[0]).toBe("2026-02-06");
    expect(range.dates).toHaveLength(10);
    expect(range.end).toBe("2026-02-15");
  });

  it("keeps the selected date when the view changes and pages by view length", () => {
    expect(shiftAnchor({ view: "work_week", anchor: "2026-02-06", direction: 1, rollingDays: 7 })).toBe("2026-02-09");
    expect(shiftAnchor({ view: "rolling_days", anchor: "2026-02-06", direction: -1, rollingDays: 5 })).toBe("2026-02-01");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("opens an upcoming Term on Whole term and an active Term on Work week", () => {
    expect(defaultCalendarView("planned")).toBe("whole_term");
    expect(defaultCalendarView("active")).toBe("work_week");
  });
});

describe("Activity Type identity across versions", () => {
  const slots = [slot("2026-02-03"), slot("2026-02-05")];
  const typed = (id: string, typeVersionId: string, label: string, date: string | null) => {
    const entry = meeting({ id, typeId: typeVersionId, label, ordinal: 1, date });
    return { ...entry, activity: { ...entry.activity, activityTypeId: "lecture-identity" } };
  };

  it("fills an occurrence whose pattern names an older version of the meeting's type", () => {
    const adopted = typed("lec-1", "lecture-v2", "Class meeting", "2026-02-03");
    const model = build({
      slots,
      patterns: [{ ...pattern("lecture-v1", ["tuesday"]), activityTypeId: "lecture-identity" }],
      meetings: [adopted],
    });
    expect(model.gaps).toEqual([]);
    // The meeting keeps the label pinned to the version it adopted.
    expect(model.meetings[0]).toMatchObject({ typeLabel: "Class meeting", typeVersionId: "lecture-v2", typeKey: "lecture-identity" });
  });

  it("does not report a gap for a meeting of a newer version, and still reports a missing one", () => {
    const adopted = typed("lec-1", "lecture-v2", "Class meeting", "2026-02-03");
    const model = build({
      slots,
      patterns: [{ ...pattern("lecture-v1", ["tuesday", "thursday"]), activityTypeId: "lecture-identity" }],
      meetings: [adopted],
    });
    expect(model.gaps.map((gap) => gap.date)).toEqual(["2026-02-05"]);
    expect(model.gaps[0]).toMatchObject({ typeKey: "lecture-identity" });
  });

  it("resolves a cancellation that names another version of the type", () => {
    const model = build({
      slots,
      patterns: [{ ...pattern("lecture-v2", ["tuesday"]), activityTypeId: "lecture-identity" }],
      exceptions: [{
        id: "exception-1", termId: "term-1", action: "cancel", activityTypeVersionId: "lecture-v1", activityTypeId: "lecture-identity",
        calendarSlotId: null, targetDate: "2026-02-03", startsAt: null, endsAt: null, label: null, reason: "Snow day", provenance: null,
      }],
    });
    expect(model.gaps).toEqual([]);
    expect(model.entriesByDate.get("2026-02-03")!.some((entry) => entry.kind === "cancelled_occurrence" && entry.reason === "Snow day")).toBe(true);
  });

  it("still keeps different types apart", () => {
    const model = build({
      slots,
      patterns: [{ ...pattern("lab-v1", ["tuesday"]), activityTypeId: "lab-identity" }],
      meetings: [typed("lec-1", "lecture-v1", "Lecture", "2026-02-03")],
    });
    expect(model.gaps.map((gap) => gap.typeKey)).toEqual(["lab-identity"]);
  });

  it("numbers meetings of two versions of one type in one tentative series", () => {
    const first = typed("lec-1", "lecture-v1", "Lecture", "2026-02-03");
    const second = typed("lec-2", "lecture-v2", "Class meeting", "2026-02-05");
    for (const entry of [first, second]) entry.activity.meetingSeriesId = null;
    const model = build({ slots, meetings: [second, first] });
    expect(model.meetings.map((row) => [row.activity.id, row.number])).toEqual([["lec-1", 1], ["lec-2", 2]]);
  });

  it("reads a meeting's times in its pattern's zone", () => {
    const model = build({
      slots,
      patterns: [{ ...pattern("lecture-v1", ["tuesday"], { timeZone: "America/Chicago" }), activityTypeId: "lecture-identity" }],
      meetings: [typed("lec-1", "lecture-v2", "Class meeting", "2026-02-03")],
    });
    expect(model.meetings[0]!.timeZone).toBe("America/Chicago");
  });
});

describe("expected meeting occurrences", () => {
  const slots = [slot("2026-02-03"), slot("2026-02-05"), slot("2026-02-10", "holiday", "Presidents Day")];
  const patterns = [pattern(LECTURE, ["tuesday", "thursday"]), pattern(LAB, ["tuesday"])];

  it("shows both a scheduled lecture and the missing lab on the same day", () => {
    const lecture = meeting({ id: "lec-1", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" });
    const model = build({ slots, patterns, meetings: [lecture] });
    const day = model.entriesByDate.get("2026-02-03")!;
    expect(day.filter((entry) => entry.kind === "meeting")).toHaveLength(1);
    const gaps = day.filter((entry) => entry.kind === "gap");
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ typeVersionId: LAB });
    expect(model.gaps.map((gap) => `${gap.date}:${gap.typeVersionId}`)).toContain(`2026-02-03:${LAB}`);
  });

  it("does not let a lab fill a missing lecture either", () => {
    const lab = meeting({ id: "lab-1", typeId: LAB, label: "Lab", ordinal: 1, date: "2026-02-03" });
    const model = build({ slots, patterns, meetings: [lab] });
    const gapTypes = model.entriesByDate.get("2026-02-03")!.filter((entry) => entry.kind === "gap").map((entry) => (entry.kind === "gap" ? entry.typeVersionId : null));
    expect(gapTypes).toEqual([LECTURE]);
  });

  it("raises no gap when each type has its own meeting", () => {
    const model = build({
      slots, patterns,
      meetings: [
        meeting({ id: "lec-1", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" }),
        meeting({ id: "lab-1", typeId: LAB, label: "Lab", ordinal: 1, date: "2026-02-03" }),
      ],
    });
    expect(model.entriesByDate.get("2026-02-03")!.some((entry) => entry.kind === "gap")).toBe(false);
  });

  it("skips holidays and leaves a gap-free marker for them", () => {
    const model = build({ slots, patterns: [pattern(LECTURE, ["tuesday"])] });
    const day = model.entriesByDate.get("2026-02-10")!;
    expect(day.map((entry) => entry.kind)).toEqual(["holiday"]);
  });

  it("uses a calendar exception to resolve a cancelled day without a gap", () => {
    const exception: TermCalendarExceptionDto = {
      id: "ex-1", termId: "term-1", action: "cancel", activityTypeVersionId: LAB, calendarSlotId: null,
      targetDate: "2026-02-03", startsAt: null, endsAt: null, label: null, reason: "Instructor travel", provenance: null,
    };
    const model = build({ slots, patterns, exceptions: [exception], meetings: [meeting({ id: "lec-1", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" })] });
    const kinds = model.entriesByDate.get("2026-02-03")!.map((entry) => entry.kind);
    expect(kinds).toContain("cancelled_occurrence");
    expect(kinds).not.toContain("gap");
  });

  it("falls back to class-day slots when a Term has no stored patterns", () => {
    const model = build({ slots: [slot("2026-02-03"), slot("2026-02-05")], meetings: [meeting({ id: "m", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" })] });
    expect(model.gaps.map((gap) => gap.date)).toEqual(["2026-02-05"]);
  });
});

describe("cancelled meeting identity", () => {
  it("keeps the series number and scheduled date and leaves later numbers intact", () => {
    const slots = ["2026-02-03", "2026-02-05", "2026-02-10", "2026-02-12"].map((date) => slot(date));
    const patterns = [pattern(LECTURE, ["tuesday", "thursday"])];
    const meetings = [
      meeting({ id: "lec-6", typeId: LECTURE, label: "Lecture", ordinal: 6, number: 6, date: "2026-02-03" }),
      meeting({ id: "lec-7", typeId: LECTURE, label: "Lecture", ordinal: 7, number: 7, date: "2026-02-05", status: "canceled" }),
      meeting({ id: "lec-8", typeId: LECTURE, label: "Lecture", ordinal: 8, number: 8, date: "2026-02-10" }),
      meeting({ id: "lec-9", typeId: LECTURE, label: "Lecture", ordinal: 9, number: 9, date: "2026-02-12" }),
    ];
    const model = build({ today: "2026-02-04", slots, patterns, meetings });
    const cancelled = model.meetings.find((entry) => entry.activity.id === "lec-7")!;
    expect(cancelled.state).toBe("cancelled");
    expect(cancelled.date).toBe("2026-02-05");
    expect(cancelled.number).toBe(7);
    expect(cancelled.numberTentative).toBe(false);
    expect(meetingSeriesLabel(cancelled)).toBe("Lecture 07");
    expect(model.meetings.filter((entry) => entry.state !== "cancelled").map(meetingSeriesLabel)).toEqual(["Lecture 06", "Lecture 08", "Lecture 09"]);
    // A cancelled meeting is not also reported as a gap.
    expect(model.gaps).toHaveLength(0);
    // The next lecture after the cancellation is still 08.
    const next = todayOrNextMeetings(model, "2026-02-05");
    expect(meetingSeriesLabel(next.meetings[0]!)).toBe("Lecture 08");
  });

  it("does not number a gap with the next meeting's number", () => {
    const model = build({
      slots: [slot("2026-02-03"), slot("2026-02-05")],
      patterns: [pattern(LECTURE, ["tuesday", "thursday"])],
      meetings: [meeting({ id: "lec-8", typeId: LECTURE, label: "Lecture", ordinal: 8, number: 8, date: "2026-02-05" })],
    });
    const gap = model.gaps[0]!;
    expect(gap.date).toBe("2026-02-03");
    expect(Object.keys(gap)).not.toContain("number");
    expect(Object.keys(gap)).not.toContain("ordinal");
  });

  it("keeps consecutive labels for adjacent lectures from separate Learning Modules", () => {
    // Both modules number their own activities from 1, but the Term series continues.
    const model = build({
      slots: [slot("2026-02-03"), slot("2026-02-05")],
      meetings: [
        meeting({ id: "a", typeId: LECTURE, label: "Lecture", ordinal: 1, number: 4, date: "2026-02-03", moduleId: "m1" }),
        meeting({ id: "b", typeId: LECTURE, label: "Lecture", ordinal: 1, number: 5, date: "2026-02-05", moduleId: "m2" }),
      ],
    });
    expect(model.meetings.map(meetingSeriesLabel)).toEqual(["Lecture 04", "Lecture 05"]);
  });

  it("keeps the stored number when a numbered meeting moves, changes module, or is delivered", () => {
    const moved = meeting({ id: "a", typeId: LECTURE, label: "Lecture", ordinal: 3, number: 2, date: "2026-03-10", moduleId: "m9", delivered: true });
    const earlier = meeting({ id: "b", typeId: LECTURE, label: "Lecture", ordinal: 1, number: 3, date: "2026-02-03", moduleId: "m1" });
    const model = build({ meetings: [moved, earlier] });
    expect(model.meetings.map((entry) => [entry.activity.id, meetingSeriesLabel(entry), entry.numberTentative]).sort())
      .toEqual([["a", "Lecture 02", false], ["b", "Lecture 03", false]]);
  });
});

describe("tentative series numbers", () => {
  it("numbers an unactivated Term's meetings in planned sequence across modules", () => {
    const model = build({
      meetings: [
        // Listed out of order on purpose; the later module's lecture is the earlier date.
        meeting({ id: "late", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-10", moduleId: "m2" }),
        meeting({ id: "early", typeId: LECTURE, label: "Lecture", ordinal: 2, date: "2026-02-03", moduleId: "m1" }),
        meeting({ id: "mid", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-05", moduleId: "m1" }),
      ],
    });
    const byId = Object.fromEntries(model.meetings.map((entry) => [entry.activity.id, meetingSeriesLabel(entry)]));
    expect(byId).toEqual({ early: "Lecture 01", mid: "Lecture 02", late: "Lecture 03" });
    expect(model.meetings.every((entry) => entry.numberTentative)).toBe(true);
  });

  it("numbers lecture, lab, and discussion series independently", () => {
    const model = build({
      meetings: [
        meeting({ id: "l1", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" }),
        meeting({ id: "b1", typeId: LAB, label: "Lab", ordinal: 1, date: "2026-02-04" }),
        meeting({ id: "l2", typeId: LECTURE, label: "Lecture", ordinal: 2, date: "2026-02-05" }),
        meeting({ id: "b2", typeId: LAB, label: "Lab", ordinal: 2, date: "2026-02-06" }),
      ],
    });
    expect(model.meetings.map(meetingSeriesLabel)).toEqual(["Lecture 01", "Lab 01", "Lecture 02", "Lab 02"]);
  });

  it("numbers one series across versions of the same Activity Type", () => {
    const model = build({
      meetings: [
        meeting({ id: "v1", typeId: "type-lecture-v1", label: "Lecture", ordinal: 1, date: "2026-02-03", seriesId: "series-lecture" }),
        meeting({ id: "v2", typeId: "type-lecture-v2", label: "Lecture", ordinal: 2, date: "2026-02-05", seriesId: "series-lecture" }),
      ],
    });
    expect(model.meetings.map(meetingSeriesLabel)).toEqual(["Lecture 01", "Lecture 02"]);
  });

  it("continues after the stored numbers for a meeting adopted later", () => {
    const model = build({
      meetings: [
        meeting({ id: "a", typeId: LECTURE, label: "Lecture", ordinal: 1, number: 1, date: "2026-02-03" }),
        meeting({ id: "gone", typeId: LECTURE, label: "Lecture", ordinal: 2, number: 2, date: "2026-02-05", status: "canceled" }),
        meeting({ id: "new", typeId: LECTURE, label: "Lecture", ordinal: 3, date: "2026-02-10" }),
      ],
    });
    const byId = Object.fromEntries(model.meetings.map((entry) => [entry.activity.id, [meetingSeriesLabel(entry), entry.numberTentative]]));
    expect(byId).toEqual({ a: ["Lecture 01", false], gone: ["Lecture 02", false], new: ["Lecture 03", true] });
  });

  it("counts a cancelled meeting in the planned sequence", () => {
    const model = build({
      meetings: [
        meeting({ id: "a", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" }),
        meeting({ id: "gone", typeId: LECTURE, label: "Lecture", ordinal: 2, date: "2026-02-05", status: "canceled" }),
        meeting({ id: "c", typeId: LECTURE, label: "Lecture", ordinal: 3, date: "2026-02-10" }),
      ],
    });
    expect(model.meetings.map(meetingSeriesLabel)).toEqual(["Lecture 01", "Lecture 02", "Lecture 03"]);
  });

  it("numbers an undated meeting after the dated ones", () => {
    const model = build({
      meetings: [
        meeting({ id: "undated", typeId: LECTURE, label: "Lecture", ordinal: 1, date: null }),
        meeting({ id: "dated", typeId: LECTURE, label: "Lecture", ordinal: 2, date: "2026-02-10" }),
      ],
    });
    expect(model.undatedMeetings.map((entry) => entry.activity.id)).toEqual(["undated"]);
    expect(model.meetings.map(meetingSeriesLabel)).toEqual(["Lecture 01"]);
  });
});

describe("meeting state", () => {
  it("marks past meetings without a delivered revision as awaiting confirmation", () => {
    const model = build({
      today: "2026-02-10",
      meetings: [
        meeting({ id: "past", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" }),
        meeting({ id: "done", typeId: LECTURE, label: "Lecture", ordinal: 2, date: "2026-02-05", delivered: true }),
        meeting({ id: "next", typeId: LECTURE, label: "Lecture", ordinal: 3, date: "2026-02-10" }),
      ],
    });
    const states = Object.fromEntries(model.meetings.map((entry) => [entry.activity.id, entry.state]));
    expect(states).toEqual({ past: "awaiting_confirmation", done: "delivered", next: "planned" });
    expect(model.awaitingConfirmation.map((entry) => entry.activity.id)).toEqual(["past"]);
  });

  it.each(["cancel", "replace"] as const)("preserves a delivered meeting under a %s exception", (action) => {
    const date = "2026-02-03";
    const source = slot(date);
    const targetDate = action === "cancel" ? date : "2026-02-04";
    const delivered = meeting({ id: "lecture", typeId: LECTURE, label: "Lecture", ordinal: 1, date, delivered: true });
    const before = build({ slots: [source], meetings: [delivered] });
    const after = build({ slots: [source], meetings: [delivered], exceptions: [{
      id: "exception-1", termId: "term-1", action, activityTypeVersionId: LECTURE,
      calendarSlotId: source.id, targetDate, startsAt: null, endsAt: null,
      label: "Schedule change", reason: null,
      provenance: { termCalendarExceptionPreview: { version: 1, baseSlots: {}, timeZone: ZONE } },
    }] });
    expect(after.meetings).toEqual(before.meetings);
    expect(after.meetings[0]).toMatchObject({ date, state: "delivered" });
  });

  it("treats a confirmation with unchanged content as delivered as planned, and a changed one as a change", () => {
    const same = meeting({ id: "same", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03", delivered: true });
    const changed = meeting({ id: "changed", typeId: LECTURE, label: "Lecture", ordinal: 2, date: "2026-02-05", delivered: true });
    changed.pair.delivered = { ...changed.pair.delivered!, title: "Reordered content" };
    const model = build({ today: "2026-02-10", meetings: [same, changed] });
    const flags = Object.fromEntries(model.meetings.map((entry) => [entry.activity.id, entry.changedFromPlan]));
    expect(flags).toEqual({ same: false, changed: true });
  });

  it("shows a not covered Topic action in the delivered record as a change from the plan", () => {
    const missed = meeting({ id: "missed", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03", delivered: true });
    const action = { id: "a", termActivityRevisionId: "r", topicVersionId: "v", action: "introduced" as const, notes: null, provenance: null };
    missed.pair.planned = { ...missed.pair.planned!, topicActions: [action] };
    missed.pair.delivered = { ...missed.pair.delivered!, topicActions: [{ ...action, provenance: { delivery: { coverage: "not_covered" } } }] };
    const model = build({ today: "2026-02-10", meetings: [missed] });
    expect(model.meetings[0].changedFromPlan).toBe(true);
  });

  it("keeps undated meetings reachable instead of dropping them", () => {
    const undated = meeting({ id: "u", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" });
    undated.pair.planned = { ...undated.pair.planned!, detail: createMeetingRevisionDetail({ startsAt: null, endsAt: null, calendarSlotId: null }) };
    const model = build({ meetings: [undated] });
    expect(model.undatedMeetings).toHaveLength(1);
    expect(model.meetings).toHaveLength(0);
  });

  it("places milestones on their date in their own time zone and finds a meeting's deadlines", () => {
    const lecture = meeting({ id: "lec", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03", moduleId: "m1" });
    const project = meeting({ id: "proj", typeId: "type-project", label: "Project", ordinal: 1, date: "2026-02-03", moduleId: "m1" });
    project.activity = { ...project.activity, termLearningModuleId: "m1" };
    project.pair.planned = {
      ...project.pair.planned!,
      detail: { ...project.pair.planned!.detail, behaviorFamily: "coursework" } as never,
      milestones: [{
        id: "ms", termActivityRevisionId: "r", sourceTemplateId: null, role: "due", label: "Project due",
        linkedTermActivityId: null, occursAt: "2026-02-07T04:30:00Z", timeZone: ZONE, anchorPolicy: "standalone", notes: null, provenance: null,
      }],
    };
    const model = build({ meetings: [lecture, project] });
    // 04:30Z on Feb 7 is still Feb 6 in New York.
    expect(model.entriesByDate.get("2026-02-06")!.some((entry) => entry.kind === "milestone")).toBe(true);
    const deadlines = relevantDeadlines(model, model.meetings.find((entry) => entry.activity.id === "lec")!);
    expect(deadlines.map((entry) => entry.label)).toEqual(["Project due"]);
  });
});

describe("one meeting zone across versions, ranges, and weekdays", () => {
  const LA = "America/Los_Angeles";
  const typed = (id: string, typeVersionId: string, startsAt: string) => {
    const entry = meeting({ id, typeId: typeVersionId, label: "Lecture", ordinal: 1, date: "2026-02-03" });
    const planned = { ...entry.pair.planned!, detail: createMeetingRevisionDetail({ startsAt, endsAt: null, status: "scheduled" }) };
    return { activity: { ...entry.activity, activityTypeId: "lecture-identity" }, pair: { planned, delivered: null } };
  };
  const lecturePattern = { ...pattern("lecture-v1", ["tuesday"]), activityTypeId: "lecture-identity", timeZone: LA };
  const slots = [slot("2026-02-03"), slot("2026-02-10")];

  it("reads a near-midnight meeting of a newer type version in the pattern's zone", () => {
    // Tuesday 22:30 in Los Angeles is Wednesday 01:30 in the Term's New York zone.
    const model = build({ slots, patterns: [lecturePattern], meetings: [typed("lec-1", "lecture-v2", "2026-02-04T06:30:00Z")] });
    expect(model.meetings[0]).toMatchObject({ date: "2026-02-03", timeZone: LA });
    expect(model.gaps.map((gap) => gap.date)).toEqual(["2026-02-10"]);
  });

  it("removes the gap for a valid cancellation that carries only startsAt", () => {
    const model = build({
      slots,
      patterns: [lecturePattern],
      exceptions: [{
        id: "ex-ts", termId: "term-1", action: "cancel", activityTypeVersionId: "lecture-v2", activityTypeId: "lecture-identity",
        calendarSlotId: null, targetDate: null, startsAt: "2026-02-04T06:30:00Z", endsAt: null, label: null, reason: "Snow", provenance: null,
      }],
    });
    expect(model.gaps.map((gap) => gap.date)).toEqual(["2026-02-10"]);
    expect(model.entriesByDate.get("2026-02-03")!.some((entry) => entry.kind === "cancelled_occurrence" && entry.reason === "Snow")).toBe(true);
  });
});

describe("teaching-day swap occurrences", () => {
  // Tuesday 2026-02-03 follows Monday's schedule; its slot persists effectiveWeekday = 1 (Monday).
  const swapSlot = (date: string, effectiveWeekday: number): CalendarSlotDto => ({
    ...slot(date),
    academicCalendarEventId: `event-${date}`,
    effectiveWeekday,
    teachingDaySwap: { sourceEventId: `event-${date}`, actualDate: date, actualWeekday: new Date(`${date}T12:00:00Z`).getUTCDay(), effectiveWeekday, label: "Monday schedule" },
  });
  const slots = [slot("2026-02-02"), swapSlot("2026-02-03", 1), slot("2026-02-09"), slot("2026-02-10")];

  it("expects a Monday-only lecture on the swapped Tuesday and skips a Tuesday-only lab there", () => {
    const model = build({ slots, patterns: [pattern(LECTURE, ["monday"]), pattern(LAB, ["tuesday"])] });
    const dates = (type: string) => model.gaps.filter((gap) => gap.typeVersionId === type).map((gap) => gap.date);
    expect(dates(LECTURE)).toEqual(["2026-02-02", "2026-02-03", "2026-02-09"]);
    expect(dates(LAB)).toEqual(["2026-02-10"]);
    // The gap sits in the Tuesday cell with the pattern's meeting time.
    expect(model.entriesByDate.get("2026-02-03")!.filter((entry) => entry.kind === "gap")).toMatchObject([{ typeVersionId: LECTURE, startTimeLocal: "10:00" }]);
  });

  it("fills the swapped Tuesday gap with a lecture dated that Tuesday, leaving other gaps", () => {
    const lecture = meeting({ id: "lec-1", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-03" });
    const model = build({ slots, patterns: [pattern(LECTURE, ["monday"])], meetings: [lecture] });
    expect(model.gaps.map((gap) => gap.date)).toEqual(["2026-02-02", "2026-02-09"]);
    expect(model.meetings[0]).toMatchObject({ date: "2026-02-03", timeZone: ZONE });
  });

  it("does not let a lecture on the unswapped Tuesday fill a Monday-only pattern", () => {
    const lecture = meeting({ id: "lec-1", typeId: LECTURE, label: "Lecture", ordinal: 1, date: "2026-02-10" });
    const model = build({ slots, patterns: [pattern(LECTURE, ["monday"])], meetings: [lecture] });
    expect(model.gaps.map((gap) => gap.date)).toContain("2026-02-03");
    expect(model.gaps.map((gap) => gap.date)).toContain("2026-02-09");
  });

  it("reads a swapped-date meeting in the zone of the pattern that governs the effective weekday", () => {
    const patterns = [
      pattern(LECTURE, ["tuesday"], { id: "p-tue", timeZone: "America/New_York", startsOn: "2026-02-02", endsOn: "2026-05-15" }),
      pattern(LECTURE, ["monday"], { id: "p-mon", timeZone: "America/Los_Angeles", startsOn: "2026-02-02", endsOn: "2026-05-15" }),
    ];
    const lecture = meeting({ id: "lec-1", typeId: LECTURE, label: "Lecture", ordinal: 1, date: null });
    // 10:00 Pacific on the swapped Tuesday.
    const entry = { ...lecture, pair: { ...lecture.pair, planned: { ...lecture.pair.planned!, detail: createMeetingRevisionDetail({ startsAt: "2026-02-03T18:00:00Z", endsAt: "2026-02-03T19:00:00Z", status: "scheduled" }) } } };
    const model = build({ slots, patterns, meetings: [entry] });
    expect(model.meetings[0]).toMatchObject({ date: "2026-02-03", timeZone: "America/Los_Angeles" });
  });
});

describe("effectiveWeekdayMap with pinned swaps", () => {
  it("adds a swap that no slot carries and lets the pinned swap win over a slot's own", () => {
    const swap = (actualDate: string, effectiveWeekday: number) => ({ sourceEventId: "e", actualDate, actualWeekday: 2, effectiveWeekday, label: "Swap" });
    const slot = { id: "s", date: "2027-02-16", teachingDaySwap: swap("2027-02-16", 1) } as unknown as CalendarSlotDto;
    const map = effectiveWeekdayMap([slot], [swap("2027-02-16", 5), swap("2027-03-02", 3)]);
    // Monday-first indices: Friday 4, Wednesday 2. The pinned Friday beats the slot's Monday.
    expect(map.get("2027-02-16")).toBe(4);
    expect(map.get("2027-03-02")).toBe(2);
  });
});

function workItem(points: [TermActivityRevisionDto["milestones"][number]["role"], string][], delivered?: [TermActivityRevisionDto["milestones"][number]["role"], string][]) {
  const makeRevision = (milestones: typeof points) => createTermActivityRevision({
    detail: createCourseworkRevisionDetail(),
    milestones: milestones.map(([role, date], index) => createTermActivityMilestone({
      id: `point-${index}`, role, occursAt: `${date}T02:00:00Z`, timeZone: null,
    })),
  });
  return build({ meetings: [{
    activity: createTermActivity({ activityTypeId: "practice-type" }),
    pair: { planned: makeRevision(points), delivered: delivered ? makeRevision(delivered) : null },
  }] });
}

describe("work windows", () => {
  it.each(["release", "work"] as const)("uses a dated %s and due, with source milestones and the same local dates as markers", (role) => {
    const model = workItem([[role, "2026-02-04"], ["due", "2026-02-11"]]);
    expect(model.workWindows).toMatchObject([{
      typeKey: "practice-type",
      start: { date: "2026-02-03", milestone: { role } },
      end: { date: "2026-02-10", milestone: { role: "due" } },
    }]);
    expect(model.entriesByDate.get("2026-02-10")).toContainEqual(expect.objectContaining({ role: "due" }));
  });

  it.each([
    ["start", "2026-02-05"],
    ["due", "2026-02-11"],
  ])("keeps a phase release and a review that fall on the %s day", (_name, day) => {
    const model = workItem([
      ["release", "2026-02-05"], ["due", "2026-02-11"],
      ["phase_release", day], ["review", day],
    ]);
    const phases = model.workWindows[0]!.phases;
    expect(phases.map(({ milestone }) => milestone.role).sort()).toEqual(["phase_release", "review"]);
    expect(phases.every(({ date }) => date === addDays(day, -1))).toBe(true);
  });

  it("keeps a phase on the one day of a same-day window without duplicating the start or due", () => {
    const model = workItem([["release", "2026-02-04"], ["due", "2026-02-04"], ["review", "2026-02-04"]]);
    expect(model.workWindows[0]!.phases).toHaveLength(1);
    expect(model.workWindows[0]!.phases[0]!.milestone.role).toBe("review");
  });

  it("takes the earliest start and latest due, with ordered interior phases", () => {
    const model = workItem([
      ["release", "2026-02-05"], ["due", "2026-02-08"], ["work", "2026-02-03"],
      ["review", "2026-02-07"], ["phase_release", "2026-02-06"],
      ["review", "2026-02-11"], ["due", "2026-02-10"],
    ]);
    expect(model.workWindows).toMatchObject([{
      start: { date: "2026-02-02" }, end: { date: "2026-02-09" },
      phases: [{ date: "2026-02-05", milestone: { role: "phase_release" } }, { date: "2026-02-06", milestone: { role: "review" } }],
    }]);
  });

  it("leaves a due-only deadline on the calendar without an attention item", () => {
    const model = workItem([["due", "2026-02-05"]]);
    expect(model.workWindows).toEqual([]);
    expect(model.incompleteWorkWindows).toEqual([]);
    expect(model.entriesByDate.get("2026-02-04")).toContainEqual(expect.objectContaining({ role: "due" }));
  });

  it.each([
    [[], "missing_due"],
    [[["due", "2026-02-03"]], "due_before_start"],
  ] as const)("reports incomplete dates (%j)", (extra, reason) => {
    const model = workItem([["release", "2026-02-04"], ...extra.map(([role, date]): ["due", string] => [role, date])]);
    expect(model.workWindows).toEqual([]);
    expect(model.incompleteWorkWindows).toMatchObject([{ reason }]);
  });

  it("uses the delivered revision in full", () => {
    const model = workItem([["release", "2026-02-04"], ["due", "2026-02-07"]], [["work", "2026-02-06"], ["due", "2026-02-10"]]);
    expect(model.workWindows).toMatchObject([{ start: { date: "2026-02-05" }, end: { date: "2026-02-09" } }]);
  });
});

describe("clipping work windows", () => {
  const windows = () => workItem([["release", "2026-02-04"], ["due", "2026-02-11"]]).workWindows;
  it.each([
    ["2026-02-02", "2026-02-11", "2026-02-03", "2026-02-10", false, false],
    ["2026-02-05", "2026-02-11", "2026-02-05", "2026-02-10", true, false],
    ["2026-02-02", "2026-02-05", "2026-02-03", "2026-02-05", false, true],
  ])("clips to %s through %s", (start, end, visibleStart, visibleEnd, continuesBefore, continuesAfter) => {
    expect(clipWorkWindows(windows(), { start, end })).toMatchObject([{ visibleStart, visibleEnd, continuesBefore, continuesAfter }]);
  });

  it("omits windows outside the range", () => {
    expect(clipWorkWindows(windows(), { start: "2026-02-11", end: "2026-02-15" })).toEqual([]);
  });

  describe("in a five-day Work week", () => {
    // Monday 2026-02-09 through Friday 2026-02-13. Milestones save at 02:00Z, so a
    // saved date shows one day earlier in the Term zone; `local` takes the shown day.
    const week = { start: "2026-02-09", end: "2026-02-13" };
    type Role = Parameters<typeof workItem>[0][number][0];
    const local = (points: [Role, string][]): [Role, string][] => points.map(([role, date]) => [role, addDays(date, 1)]);
    const clip = (points: [Role, string][], options = { skipWeekends: true }) =>
      clipWorkWindows(workItem(local(points)).workWindows, week, options);

    it.each(["2026-02-14", "2026-02-15"])("does not continue after Friday when the window ends on %s", (due) => {
      expect(clip([["release", "2026-02-10"], ["due", due]])).toMatchObject([
        { visibleStart: "2026-02-10", visibleEnd: "2026-02-13", continuesAfter: false },
      ]);
    });

    it("continues after Friday when the window reaches the next Monday", () => {
      expect(clip([["release", "2026-02-10"], ["due", "2026-02-16"]])).toMatchObject([{ continuesAfter: true }]);
    });

    it.each(["2026-02-07", "2026-02-08"])("does not continue before Monday when the window starts on the weekend (%s)", (release) => {
      expect(clip([["release", release], ["due", "2026-02-12"]]))
        .toMatchObject([{ visibleStart: "2026-02-09", continuesBefore: false }]);
    });

    it("continues before Monday when the window starts on or before the Friday before", () => {
      expect(clip([["release", "2026-02-06"], ["due", "2026-02-12"]])).toMatchObject([{ continuesBefore: true }]);
    });

    it("omits a window that sits wholly on a weekend", () => {
      expect(clip([["release", "2026-02-14"], ["due", "2026-02-15"]])).toEqual([]);
    });

    it("keeps the seven-day rule when weekends are visible", () => {
      expect(clip([["release", "2026-02-10"], ["due", "2026-02-14"]], { skipWeekends: false })).toMatchObject([{ continuesAfter: true }]);
    });
  });
});

describe("work window colors", () => {
  it("orders Activity Types by key across all windows", () => {
    const windows = workItem([["release", "2026-02-04"], ["due", "2026-02-11"]]).workWindows;
    expect(workWindowTypeOrder([...windows, { ...windows[0]!, typeKey: "a-type" }, { ...windows[0]!, typeKey: "z-type" }]))
      .toEqual(["a-type", "practice-type", "z-type"]);
  });
});
