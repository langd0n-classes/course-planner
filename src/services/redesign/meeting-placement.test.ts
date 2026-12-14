import { describe, expect, it } from "vitest";
import {
  planMeetingPlacement,
  type MeetingPlacementInput,
} from "./meeting-placement";
import { DomainInvariantError } from "./errors";

const time = {
  startTimeLocal: "09:00",
  endTimeLocal: null,
  timeZone: "America/New_York",
};
const meeting = (id: string, sequence: number | null = 1) => ({
  termActivityId: id,
  activityTypeVersionId: "type",
  termLearningModuleSequence: sequence as number | null,
  ordinal: 1 as number | null,
  createdAt: "2026-01-01T00:00:00Z",
  plannedRevisionId: `r-${id}`,
  calendarSlotId: null as string | null,
  startsAt: null as string | null,
  status: null as string | null,
  defaultDurationMinutes: 50,
});
const slot = (date: string, slotType = "class_day") => ({
  id: date,
  date,
  slotType,
});
const input = (
  overrides: Partial<MeetingPlacementInput> = {},
): MeetingPlacementInput => ({
  now: () => new Date("2026-01-01T00:00Z"),
  meetings: [meeting("a"), meeting("b")],
  slots: [slot("2026-03-06"), slot("2026-03-09")],
  patterns: [],
  cancelExceptions: [],
  defaultMeetingTime: time,
  ...overrides,
});

describe("planMeetingPlacement", () => {
  it("uses the effective weekday's patterns on a teaching-day swap", () => {
    const pattern = (type: string, day: string, start: string) => ({
      activityTypeVersionId: type, daysOfWeek: [day], startTimeLocal: start, endTimeLocal: null,
      timeZone: "America/New_York", startsOn: "2027-02-01", endsOn: "2027-02-28",
    });
    const typed = (id: string, type: string) => ({ ...meeting(id), activityTypeVersionId: type });
    const plan = planMeetingPlacement(input({
      now: () => new Date("2027-02-10T12:00:00Z"),
      meetings: [typed("lecture", "lec"), typed("lab", "lab")],
      // 2027-02-16 is a Tuesday that follows Monday.
      slots: [{ ...slot("2027-02-16"), effectiveWeekday: 1 }, slot("2027-02-23")],
      patterns: [pattern("lec", "monday", "09:00"), pattern("lab", "tuesday", "14:00")],
      defaultMeetingTime: null,
    }));
    expect(plan.placements.map((p) => [p.termActivityId, p.date, p.startsAt.toISOString()])).toEqual([
      ["lecture", "2027-02-16", "2027-02-16T14:00:00.000Z"],
      ["lab", "2027-02-23", "2027-02-23T19:00:00.000Z"],
    ]);
  });

  it("reports meetings beyond capacity", () => {
    const result = planMeetingPlacement(input({ slots: [slot("2026-03-06")] }));
    expect(result.placements).toHaveLength(1);
    expect(result.unplacedMeetings).toEqual([
      { termActivityId: "b", reason: "no_slot_left" },
    ]);
  });
  it("reports empty class days", () => {
    expect(
      planMeetingPlacement(input({ meetings: [meeting("a")] })).emptySlots,
    ).toEqual([{ calendarSlotId: "2026-03-09", date: "2026-03-09" }]);
  });
  it("skips a holiday between class days", () => {
    expect(
      planMeetingPlacement(
        input({
          slots: [
            slot("2026-03-06"),
            slot("2026-03-07", "holiday"),
            slot("2026-03-09"),
          ],
        }),
      ).placements.map((p) => p.date),
    ).toEqual(["2026-03-06", "2026-03-09"]);
  });
  it("removes global cancellations from placements and empty slots", () => {
    const result = planMeetingPlacement(
      input({
        cancelExceptions: [{ date: "2026-03-06", activityTypeVersionId: null }],
      }),
    );
    expect(result.placements[0].date).toBe("2026-03-09");
    expect(result.emptySlots).toEqual([]);
  });
  it("keeps dated meetings and places around their slot", () => {
    const result = planMeetingPlacement(
      input({
        meetings: [
          { ...meeting("dated"), calendarSlotId: "2026-03-06" },
          meeting("a"),
        ],
      }),
    );
    expect(result.alreadyDatedCount).toBe(1);
    expect(result.placements.map((p) => [p.termActivityId, p.date])).toEqual([
      ["a", "2026-03-09"],
    ]);
  });
  it("reserves dates using the type's local time zone", () => {
    expect(
      planMeetingPlacement(
        input({
          meetings: [
            { ...meeting("dated"), startsAt: new Date("2026-03-07T01:00:00Z") },
            meeting("a"),
          ],
        }),
      ).placements[0].date,
    ).toBe("2026-03-09");
  });
  it("uses different patterns for two meeting types", () => {
    const patterns = [
      {
        activityTypeVersionId: "lecture",
        daysOfWeek: ["friday"],
        startsOn: "2026-03-01",
        endsOn: "2026-03-31",
        ...time,
      },
      {
        activityTypeVersionId: "lab",
        daysOfWeek: ["monday"],
        startsOn: "2026-03-01",
        endsOn: "2026-03-31",
        ...time,
        startTimeLocal: "14:00",
      },
    ];
    const result = planMeetingPlacement(
      input({
        meetings: [
          meeting("a"),
          { ...meeting("b"), activityTypeVersionId: "lab" },
        ],
        patterns,
      }),
    );
    expect(
      result.placements.map((p) => [p.date, p.startsAt.toISOString()]),
    ).toEqual([
      ["2026-03-06", "2026-03-06T14:00:00.000Z"],
      ["2026-03-09", "2026-03-09T18:00:00.000Z"],
    ]);
  });
  it("requires fallback meeting time only for a type without patterns", () => {
    const result = planMeetingPlacement(input({ defaultMeetingTime: null }));
    expect(result.missingMeetingTime).toBe(true);
    expect(result.placements).toEqual([]);
  });
  it("reports missing module and ignores canceled meetings", () => {
    const result = planMeetingPlacement(
      input({
        meetings: [meeting("a", null), { ...meeting("b"), status: "canceled" }],
      }),
    );
    expect(result.unplacedMeetings).toEqual([
      { termActivityId: "a", reason: "no_learning_module" },
    ]);
    expect(result.placements).toEqual([]);
  });
  it("orders module sequence before ordinal, then null ordinals last", () => {
    const result = planMeetingPlacement(
      input({
        meetings: [
          { ...meeting("later", 2), ordinal: 1 },
          { ...meeting("first", 1), ordinal: 99 },
        ],
      }),
    );
    expect(result.placements.map((p) => p.termActivityId)).toEqual([
      "first",
      "later",
    ]);
  });
  it("converts times correctly across daylight saving", () => {
    const result = planMeetingPlacement(input());
    expect(result.placements.map((p) => p.startsAt.toISOString())).toEqual([
      "2026-03-06T14:00:00.000Z",
      "2026-03-09T13:00:00.000Z",
    ]);
    expect(result.placements[1].endsAt?.toISOString()).toBe(
      "2026-03-09T13:50:00.000Z",
    );
  });
  it.each([
    { ...time, timeZone: "invalid/zone" },
    { ...time, startTimeLocal: "9:00" },
    { ...time, endTimeLocal: "25:00" },
  ])("rejects invalid local time or zone", (defaultMeetingTime) => {
    expect(() => planMeetingPlacement(input({ defaultMeetingTime }))).toThrow(
      DomainInvariantError,
    );
  });
});

it("supports two types with different weekday patterns and type-specific cancellations", () => {
  const result = planMeetingPlacement(
    input({
      meetings: [
        meeting("a"),
        { ...meeting("b"), activityTypeVersionId: "lab" },
      ],
      slots: [slot("2026-03-06"), slot("2026-03-09"), slot("2026-03-10")],
      patterns: [
        {
          ...time,
          activityTypeVersionId: "type",
          daysOfWeek: ["friday", "monday"],
          startsOn: "2026-01-01",
          endsOn: "2026-06-01",
        },
        {
          ...time,
          startTimeLocal: "14:00",
          activityTypeVersionId: "lab",
          daysOfWeek: ["tuesday"],
          startsOn: "2026-01-01",
          endsOn: "2026-06-01",
        },
      ],
      cancelExceptions: [{ date: "2026-03-06", activityTypeVersionId: "type" }],
    }),
  );
  expect(result.placements.map((p) => [p.termActivityId, p.date])).toEqual([
    ["a", "2026-03-09"],
    ["b", "2026-03-10"],
  ]);
  expect(result.emptySlots).toEqual([
    { calendarSlotId: "2026-03-06", date: "2026-03-06" },
  ]);
});
it("asks for time when a type has no pattern or default", () => {
  const result = planMeetingPlacement(input({ defaultMeetingTime: null }));
  expect(result.missingMeetingTime).toBe(true);
  expect(result.placements).toEqual([]);
});
it("reports a meeting without a Term Learning Module", () => {
  expect(
    planMeetingPlacement(
      input({
        meetings: [{ ...meeting("a"), termLearningModuleSequence: null }],
      }),
    ).unplacedMeetings,
  ).toEqual([{ termActivityId: "a", reason: "no_learning_module" }]);
});
it("uses startsAt's local date to reserve a slot, and ignores canceled holders", () => {
  const result = planMeetingPlacement(
    input({
      meetings: [
        { ...meeting("dated"), startsAt: "2026-03-07T02:00:00Z" },
        meeting("a"),
        {
          ...meeting("canceled"),
          calendarSlotId: "2026-03-09",
          status: "canceled",
        },
      ],
    }),
  );
  expect(result.placements.map((p) => p.date)).toEqual(["2026-03-09"]);
});
it("uses local end time or a null end without duration", () => {
  expect(
    planMeetingPlacement(
      input({ defaultMeetingTime: { ...time, endTimeLocal: "10:30" } }),
    ).placements[0].endsAt?.toISOString(),
  ).toBe("2026-03-06T15:30:00.000Z");
  expect(
    planMeetingPlacement(
      input({ meetings: [{ ...meeting("a"), defaultDurationMinutes: null }] }),
    ).placements[0].endsAt,
  ).toBeNull();
});

import { buildTermDailyDriver } from "@/lib/redesign-workspace";
import type {
  TermActivityDto,
  TermActivityRevisionDto,
} from "@/lib/redesign-contract";
it("places all 40 meetings from the Term start so a part-way Term retains the next meeting's ordinal", () => {
  const meetings = Array.from({ length: 40 }, (_, i) => ({
    ...meeting(`m-${i}`, i + 1),
    ordinal: i + 1,
  }));
  const slots = meetings.map((_, i) =>
    slot(new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10)),
  );
  const result = planMeetingPlacement(input({ meetings, slots }));
  const termActivities: TermActivityDto[] = meetings.map((m) => ({
    id: m.termActivityId,
    termId: "term",
    courseId: "course",
    activityId: m.termActivityId,
    plannedActivityVersionId: "v",
    activityTypeVersionId: "type",
    adoptedLabel: "Lecture",
    termLearningModuleId: "lm",
    ordinal: m.ordinal,
    lifecycleState: null,
    plannedRevisionId: m.plannedRevisionId,
    deliveredRevisionId: null,
    archivedAt: null,
  }));
  const revisionsByTermActivityId = Object.fromEntries(
    result.placements.map((p) => {
      const planned: TermActivityRevisionDto = {
        id: p.expectedPlannedRevisionId!,
        termActivityId: p.termActivityId,
        revision: 1,
        baseActivityVersionId: "v",
        title: p.termActivityId,
        summary: null,
        changeReason: null,
        createdByInstructorId: null,
        createdAt: "2026-01-01T00:00:00Z",
        detail: {
          behaviorFamily: "meeting",
          calendarSlotId: p.calendarSlotId,
          startsAt: p.startsAt.toISOString(),
          endsAt: p.endsAt?.toISOString() ?? null,
          status: "scheduled",
          modality: null,
          overrideReason: null,
          overrideEvidence: null,
        },
        topicActions: [],
        milestones: [],
      };
      return [p.termActivityId, { planned, delivered: null }];
    }),
  );
  const driver = buildTermDailyDriver({
    termActivities,
    revisionsByTermActivityId,
    today: slots[20].date,
  });
  expect(driver.nextMeeting?.activity.id).toBe("m-20");
  expect(driver.nextMeeting?.meetingOrdinal).toBe(21);
});

describe("local time resolution", () => {
  const one = (
    date: string,
    defaultMeetingTime: MeetingPlacementInput["defaultMeetingTime"],
  ) =>
    planMeetingPlacement(
      input({ meetings: [meeting("a")], slots: [slot(date)], defaultMeetingTime }),
    ).placements[0].startsAt.toISOString();

  it.each([
    ["America/New_York", "2027-11-07", "01:30", "2027-11-07T05:30:00.000Z"],
    ["Europe/Berlin", "2027-10-31", "02:30", "2027-10-31T00:30:00.000Z"],
    ["Australia/Sydney", "2027-04-04", "02:30", "2027-04-03T15:30:00.000Z"],
  ])(
    "resolves a local time that occurs twice in %s to the earlier instant",
    (timeZone, date, startTimeLocal, expected) => {
      expect(one(date, { ...time, timeZone, startTimeLocal })).toBe(expected);
    },
  );

  it.each([
    ["America/New_York", "2027-03-14"],
    ["Europe/Berlin", "2027-03-28"],
  ])("rejects a local time that does not occur in %s", (timeZone, date) => {
    expect(() =>
      one(date, { ...time, timeZone, startTimeLocal: "02:30" }),
    ).toThrow(DomainInvariantError);
  });

  it("converts a zone east of UTC near midnight", () => {
    expect(
      one("2027-06-01", {
        ...time,
        timeZone: "Pacific/Auckland",
        startTimeLocal: "00:00",
      }),
    ).toBe("2027-05-31T12:00:00.000Z");
  });

  it("rejects an end time that is not after the start time", () => {
    expect(() =>
      one("2026-03-06", { ...time, endTimeLocal: "08:00" }),
    ).toThrow(DomainInvariantError);
  });
});

it("frees a delivered meeting's stale slot after a move", () => {
  const result = planMeetingPlacement(input({ meetings: [
    { ...meeting("moved"), deliveredRevisionId: "d", calendarSlotId: "2026-03-06", startsAt: "2026-03-09T13:00:00Z" }, meeting("new"),
  ] }));
  expect(result.placements[0].date).toBe("2026-03-06");
});
it("excludes past dates using the injected clock in the meeting zone", () => {
  const result = planMeetingPlacement(input({ now: () => new Date("2026-03-10T01:00:00Z") }));
  expect(result.placements.map(p => p.date)).toEqual(["2026-03-09"]);
});

describe("a meeting that fits two zones", () => {
  const zonePattern = (day: string, start: string, timeZone: string) => ({
    activityTypeVersionId: "type", daysOfWeek: [day], startTimeLocal: start, endTimeLocal: null,
    timeZone, startsOn: "2027-02-01", endsOn: "2027-02-28",
  });
  // 2027-02-16 is a Tuesday that follows Monday. 22:30 there is 16:30 on Wednesday 02-17 in Auckland.
  const setup = (saved: string) => planMeetingPlacement(input({
    now: () => new Date("2027-02-10T12:00:00Z"),
    meetings: [
      { ...meeting("held"), deliveredRevisionId: "d", calendarSlotId: saved, startsAt: "2027-02-17T03:30:00Z" },
      meeting("next"),
    ],
    slots: [{ ...slot("2027-02-16"), effectiveWeekday: 1 }, slot("2027-02-17")],
    patterns: [zonePattern("monday", "22:30", "America/New_York"), zonePattern("wednesday", "16:30", "Pacific/Auckland")],
    defaultMeetingTime: null,
  }));

  it("occupies only its saved date, so the other matching day stays open", () => {
    expect(setup("2027-02-16").placements.map((p) => [p.termActivityId, p.date])).toEqual([["next", "2027-02-17"]]);
  });

  it("occupies the other saved date when that is the saved one", () => {
    expect(setup("2027-02-17").placements.map((p) => [p.termActivityId, p.date])).toEqual([["next", "2027-02-16"]]);
  });
});

describe("a saved slot whose date no longer fits a pattern", () => {
  const zonePattern = (day: string, start: string, timeZone: string) => ({
    activityTypeVersionId: "type", daysOfWeek: [day], startTimeLocal: start, endTimeLocal: null,
    timeZone, startsOn: "2027-02-01", endsOn: "2027-03-31",
  });
  // The instant is Tuesday 02-16 22:30 in New York and Wednesday 02-17 16:30 in Auckland.
  const setup = (tuesdayFollows: number, saved: string | null, startsAt: string | null = "2027-02-17T03:30:00Z") => planMeetingPlacement(input({
    now: () => new Date("2027-02-10T12:00:00Z"),
    meetings: [
      { ...meeting("held"), deliveredRevisionId: "d", calendarSlotId: saved, startsAt },
      meeting("next"),
    ],
    slots: [{ ...slot("2027-02-16"), effectiveWeekday: tuesdayFollows }, slot("2027-02-17"), slot("2027-02-24")],
    patterns: [zonePattern("monday", "22:30", "America/New_York"), zonePattern("wednesday", "16:30", "Pacific/Auckland")],
    defaultMeetingTime: null,
  }));

  it("occupies the date the calendar shows, not the stale saved date", () => {
    // Tuesday follows Saturday: only the Auckland pattern fits, so the calendar shows Wednesday.
    const result = setup(6, "2027-02-16");
    expect(result.placements.map((p) => [p.termActivityId, p.date])).toEqual([["next", "2027-02-24"]]);
    expect(result.emptySlots.map((s) => s.date)).toEqual(["2027-02-16"]);
  });

  it("still prefers the saved slot when both patterns fit", () => {
    expect(setup(1, "2027-02-16").placements.map((p) => p.date)).toEqual(["2027-02-17"]);
  });

  it("keeps a slot with no start time on its saved date", () => {
    expect(setup(1, "2027-02-17", null).placements.map((p) => p.date)).toEqual(["2027-02-16"]);
  });

  it("uses a pinned swap without a slot when resolving where a meeting already falls", () => {
    const result = planMeetingPlacement(input({
      now: () => new Date("2027-02-10T12:00:00Z"),
      meetings: [
        { ...meeting("held"), startsAt: "2027-02-17T03:30:00Z" },
        meeting("next"),
      ],
      slots: [slot("2027-02-17")],
      teachingDaySwaps: new Map([["2027-02-16", 1]]),
      patterns: [zonePattern("monday", "22:30", "America/New_York"), zonePattern("wednesday", "16:30", "Pacific/Auckland")],
      defaultMeetingTime: null,
    }));
    expect(result.placements.map((p) => [p.termActivityId, p.date])).toEqual([["next", "2027-02-17"]]);
  });

  it("uses a pattern from another version of the same type to resolve occupancy", () => {
    const result = planMeetingPlacement(input({
      now: () => new Date("2027-02-10T12:00:00Z"),
      meetings: [
        { ...meeting("held"), activityTypeId: "lecture", activityTypeVersionId: "old", startsAt: "2027-02-16T20:00:00Z" },
        { ...meeting("next"), activityTypeId: "lecture" },
      ],
      slots: [slot("2027-02-17")],
      patterns: [{ ...zonePattern("wednesday", "16:30", "Pacific/Auckland"), activityTypeId: "lecture" }],
      defaultMeetingTime: null,
    }));
    expect(result.placements).toEqual([]);
    expect(result.emptySlots).toEqual([]);
  });

  it("uses the Term zone when the type has no pattern", () => {
    const result = planMeetingPlacement(input({
      now: () => new Date("2027-02-10T12:00:00Z"),
      meetings: [
        { ...meeting("held"), activityTypeVersionId: "lab", startsAt: "2027-02-17T03:30:00Z" },
      ],
      slots: [slot("2027-02-16"), slot("2027-02-17")],
      patterns: [zonePattern("monday", "22:30", "America/New_York")],
      defaultMeetingTime: null,
    }));
    expect(result.emptySlots.map((s) => s.date)).toEqual(["2027-02-17"]);
  });
});

describe("a preset zone that differs from the Term zone", () => {
  // The instant is Tuesday 02-16 22:30 in New York and Wednesday 02-17 16:30 in Auckland.
  const lectureAuckland = {
    activityTypeVersionId: "lecture", daysOfWeek: ["wednesday"], startTimeLocal: "16:30", endTimeLocal: null,
    timeZone: "Pacific/Auckland", startsOn: "2027-02-01", endsOn: "2027-03-31",
  };
  const lab = (id: string) => ({ ...meeting(id), activityTypeVersionId: "lab" });
  const setup = (preset: typeof time | null) => planMeetingPlacement(input({
    now: () => new Date("2027-02-10T12:00:00Z"),
    meetings: [
      { ...lab("held"), deliveredRevisionId: "d", calendarSlotId: "2027-02-16", startsAt: "2027-02-17T03:30:00Z" },
      lab("next"),
    ],
    slots: [slot("2027-02-16"), slot("2027-02-17"), slot("2027-02-24")],
    patterns: [lectureAuckland],
    defaultMeetingTime: preset,
    term: { startDate: "2027-02-01", endDate: "2027-03-31" },
  }));
  const nyPreset = { startTimeLocal: "22:30", endTimeLocal: null, timeZone: "America/New_York" };

  it("reads the existing meeting through the preset pattern Apply would save", () => {
    // Tuesday and Wednesday are both class days, so the saved pattern holds both weekdays.
    const result = planMeetingPlacement(input({
      now: () => new Date("2027-02-10T12:00:00Z"),
      meetings: [
        { ...lab("held"), deliveredRevisionId: "d", startsAt: "2027-02-17T03:30:00Z" },
        lab("next"),
      ],
      slots: [slot("2027-02-16"), slot("2027-02-17")],
      patterns: [lectureAuckland],
      defaultMeetingTime: nyPreset,
      term: { startDate: "2027-02-01", endDate: "2027-03-31" },
    }));
    expect(result.placements.map((p) => [p.termActivityId, p.date])).toEqual([["next", "2027-02-17"]]);
  });

  it("keeps the Term-zone result when there is no preset", () => {
    expect(setup(null).missingMeetingTime).toBe(true);
  });

  it("does not assume a pattern for a type that places nothing", () => {
    const result = planMeetingPlacement(input({
      now: () => new Date("2027-02-10T12:00:00Z"),
      meetings: [{ ...lab("held"), deliveredRevisionId: "d", startsAt: "2027-02-17T03:30:00Z" }],
      slots: [slot("2027-02-16"), slot("2027-02-17")],
      patterns: [lectureAuckland],
      defaultMeetingTime: nyPreset,
    }));
    expect(result.placements).toEqual([]);
    expect(result.emptySlots.map((s) => s.date)).toEqual(["2027-02-16"]);
  });

  it("leaves a meeting unplaced when its only slot would be occupied after saving the preset", () => {
    const result = planMeetingPlacement(input({
      now: () => new Date("2027-02-10T12:00:00Z"),
      meetings: [
        { ...lab("held"), deliveredRevisionId: "d", startsAt: "2027-02-17T03:30:00Z" },
        lab("next"),
      ],
      slots: [slot("2027-02-16")],
      patterns: [lectureAuckland],
      defaultMeetingTime: nyPreset,
      term: { startDate: "2027-02-01", endDate: "2027-03-31" },
    }));
    expect(result.placements).toEqual([]);
    expect(result.unplacedMeetings).toEqual([{ termActivityId: "next", reason: "no_slot_left" }]);
    expect(result.emptySlots.map((s) => s.date)).toEqual(["2027-02-16"]);
  });

  it.each([
    ["a-preset", "2027-02-17"],
    ["z-preset", "2027-02-16"],
  ])("uses the persisted pattern order for a prospective pattern with id %s", (presetId, date) => {
    const result = planMeetingPlacement(input({
      now: () => new Date("2027-02-10T12:00:00Z"),
      meetings: [
        { ...lab("held"), activityTypeId: "lab", startsAt: "2027-02-17T03:30:00Z" },
        { ...lab("next"), activityTypeId: "lab", activityTypeVersionId: "lab-v2" },
      ],
      slots: [slot("2027-02-16"), slot("2027-02-17")],
      patterns: [{ ...lectureAuckland, id: "m-existing", activityTypeId: "lab", activityTypeVersionId: "lab" }],
      defaultMeetingTime: nyPreset,
      term: { startDate: "2027-02-01", endDate: "2027-03-31" },
      presetPatternId: () => presetId,
    }));
    expect(result.placements.map((placement) => placement.date)).toEqual([date]);
  });
});
