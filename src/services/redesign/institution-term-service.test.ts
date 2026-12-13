/* eslint-disable @typescript-eslint/no-explicit-any -- structural Prisma fixtures */
import { describe, expect, it } from "vitest";
import { findOrCreateInstitutionTerm, listInstitutionTerms } from "./institution-term-service";
import { previewTermCreation } from "./term-service";
import { createAcademicCalendarVersion } from "./academic-calendar-service";
import { previewCalendarMaterialization } from "./calendar-materialization-service";
import { toCalendarSlotDto } from "../../lib/redesign-serializers";

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);

function fakeDb(opts: { member?: boolean } = {}) {
  const state = {
    calendar: { id: "cal", institutionId: "inst", name: "Main", academicYear: "2026-27", currentVersionId: null as string | null, version: 1 },
    versions: [] as any[],
    periods: [] as any[],
    events: [] as any[],
  };
  let seq = 0;
  const id = (prefix: string) => `${prefix}-${++seq}`;
  const tx: any = {
    $queryRaw: async () => [],
    instructorInstitution: {
      findUnique: async () => (opts.member === false ? null : { status: "active" }),
    },
    academicCalendar: {
      findUnique: async () => ({ ...state.calendar }),
      findUniqueOrThrow: async () => ({ ...state.calendar }),
      update: async ({ data }: any) => Object.assign(state.calendar, data),
    },
    academicCalendarVersion: {
      create: async ({ data }: any) => { const row = { id: id("ver"), ...data }; state.versions.push(row); return row; },
      findUnique: async ({ where }: any) => state.versions.find((v) => v.id === (where.id_academicCalendarId?.id ?? where.id)) ?? null,
      findUniqueOrThrow: async ({ where }: any) => state.versions.find((v) => v.id === where.id)!,
      findFirst: async ({ where }: any) =>
        state.versions.filter((v) => v.academicCalendarId === where.academicCalendarId).sort((a, b) => b.version - a.version)[0] ?? null,
    },
    academicCalendarPeriod: {
      createMany: async ({ data }: any) => { for (const row of data) state.periods.push({ id: id("per"), ...row }); },
      findMany: async ({ where }: any) =>
        state.periods.filter((p) => p.academicCalendarVersionId === where.academicCalendarVersionId && (!where.termName || p.termName)),
    },
    academicCalendarEvent: {
      createMany: async ({ data }: any) => { for (const row of data) state.events.push({ id: id("evt"), ...row }); },
      findMany: async ({ where }: any) =>
        state.events.filter((e) => e.academicCalendarVersionId === where.academicCalendarVersionId && (!where.termName || e.termName)),
    },
  };
  return { state, db: { $transaction: async (fn: any) => fn(tx) } as any, tx };
}

const spring = {
  instructorId: "i",
  academicCalendarId: "cal",
  name: "Spring 2027",
  instructionalStart: "2027-02-08",
  instructionalEnd: "2027-02-26",
  finals: { startsOn: "2027-03-01", endsOn: "2027-03-02" },
  holidays: [{ label: "Presidents Day", startsOn: "2027-02-15", endsOn: "2027-02-15" }],
  swaps: [{ date: "2027-02-16", effectiveWeekday: 1 }],
};

describe("findOrCreateInstitutionTerm", () => {
  it("stores a term once, with its holidays and teaching-day swaps, in the shared calendar version", async () => {
    const { db, state } = fakeDb();
    const created = await findOrCreateInstitutionTerm(db, spring);
    expect(created.created).toBe(true);
    expect(created.term).toMatchObject({
      name: "Spring 2027",
      version: 1,
      instructionalStart: "2027-02-08",
      instructionalEnd: "2027-02-26",
      finalsStart: "2027-03-01",
      finalsEnd: "2027-03-02",
      holidays: [expect.objectContaining({ label: "Presidents Day" })],
      swaps: [expect.objectContaining({ date: "2027-02-16", effectiveWeekday: 1 })],
    });
    expect(state.calendar.currentVersionId).toBe(created.term.academicCalendarVersionId);
    expect(state.events.map((event) => event.eventType).sort()).toEqual(["holiday", "teaching_day_swap"]);
    expect(state.events.find((event) => event.eventType === "teaching_day_swap").effectiveWeekday).toBe(1);
  });

  it("finds the same term by name without asking for or storing dates again", async () => {
    const { db, state } = fakeDb();
    await findOrCreateInstitutionTerm(db, spring);
    const again = await findOrCreateInstitutionTerm(db, {
      instructorId: "other",
      academicCalendarId: "cal",
      name: "  spring   2027 ",
      instructionalStart: "2030-01-01",
      instructionalEnd: "2030-05-01",
    });
    expect(again.created).toBe(false);
    expect(again.term.instructionalStart).toBe("2027-02-08");
    expect(state.periods.filter((period) => period.kind === "instructional")).toHaveLength(1);
    expect(await listInstitutionTerms(db, "other", "cal")).toHaveLength(1);
  });

  it("does not let a non-member read or add terms", async () => {
    const { db, state } = fakeDb({ member: false });
    await expect(findOrCreateInstitutionTerm(db, spring)).rejects.toThrow("valid for the Instructor");
    await expect(listInstitutionTerms(db, "i", "cal")).rejects.toThrow("valid for the Instructor");
    expect(state.periods).toHaveLength(0);
  });

  it.each([
    ["an end before the start", { instructionalEnd: "2027-02-01" }, /end must be on or after/],
    ["finals inside the instructional dates", { finals: { startsOn: "2027-02-20", endsOn: "2027-03-02" } }, /Finals must start after/],
    ["a holiday outside the term", { holidays: [{ label: "Early", startsOn: "2027-01-01", endsOn: "2027-01-01" }] }, /within the term dates/],
    ["a swap outside the instructional dates", { swaps: [{ date: "2027-03-01", effectiveWeekday: 1 }] }, /within the instructional dates/],
    ["a swap weekday out of range", { swaps: [{ date: "2027-02-16", effectiveWeekday: 9 }] }, /0 \(Sunday\) through 6/],
    ["a duplicate swap date", { swaps: [{ date: "2027-02-16", effectiveWeekday: 1 }, { date: "2027-02-16", effectiveWeekday: 2 }] }, /listed twice/],
    ["an impossible date", { instructionalStart: "2027-02-30" }, /real calendar date/],
  ])("rejects %s before writing anything", async (_label, patch, message) => {
    const { db, state } = fakeDb();
    await expect(findOrCreateInstitutionTerm(db, { ...spring, ...patch })).rejects.toThrow(message);
    expect(state.periods).toHaveLength(0);
    expect(state.events).toHaveLength(0);
  });

  it("rejects a term whose dates overlap an existing institution term", async () => {
    const { db } = fakeDb();
    await findOrCreateInstitutionTerm(db, spring);
    await expect(
      findOrCreateInstitutionTerm(db, { ...spring, name: "Overlap", instructionalStart: "2027-02-20", instructionalEnd: "2027-04-01", holidays: [], swaps: [], finals: null }),
    ).rejects.toThrow(/overlap/i);
  });
});

describe("previewTermCreation from an institution term", () => {
  function termDb() {
    const f = fakeDb();
    const tx = f.tx;
    tx.course = { findUnique: async () => ({ id: "course", instructorId: "i" }) };
    tx.term = { findUnique: async () => null };
    tx.institution = { findUnique: async () => ({ id: "inst", timeZone: "America/New_York" }) };
    tx.courseInstitution = { findMany: async () => [{ institutionId: "inst" }], findUnique: async () => ({}) };
    tx.academicCalendar.findUnique = async ({ where }: any) =>
      where.id_institutionId ? { ...f.state.calendar } : { ...f.state.calendar };
    tx.courseActivityTypeVersion = { findUnique: async () => ({}) };
    tx.activityTypeVersion = {
      findUnique: async ({ where }: any) => ({ id: where.id, activityType: { instructorId: "i", behaviorFamily: where.id === "assessment-type" ? "assessment" : "meeting" } }),
    };
    tx.academicCalendarEvent.findMany = async ({ where }: any) =>
      f.state.events.filter((event) => event.academicCalendarVersionId === where.academicCalendarVersionId);
    tx.academicCalendarPeriod.findMany = async ({ where }: any) =>
      f.state.periods.filter((period) => period.academicCalendarVersionId === where.academicCalendarVersionId);
    return f;
  }
  const base = (day: string, versionId?: string) => ({
    instructorId: "i",
    courseId: "course",
    institutionId: "inst",
    academicCalendarId: "cal",
    code: "SP27",
    name: "Spring 2027",
    institutionTerm: { name: "Spring 2027", academicCalendarVersionId: versionId ?? null },
    meetingPatterns: [{ activityTypeVersionId: "lecture-type", label: "Lecture", daysOfWeek: [day], startTimeLocal: "09:00", endTimeLocal: "10:15" }],
  });

  it("gives the Monday course a meeting and the Tuesday course none on a Tuesday that follows Monday", async () => {
    const { db } = termDb();
    await findOrCreateInstitutionTerm(db, spring);
    const monday = await previewTermCreation(db, base("monday"));
    const tuesday = await previewTermCreation(db, base("tuesday"));
    const classDates = (preview: typeof monday) =>
      preview.calendarSlotCandidates.filter((slot) => slot.slotType === "class_day").map((slot) => slot.date.toISOString().slice(0, 10));
    expect(classDates(monday)).toEqual(["2027-02-08", "2027-02-16", "2027-02-22"]);
    expect(classDates(tuesday)).toEqual(["2027-02-09", "2027-02-23"]);
    expect(monday.scheduleEffects).toEqual([expect.objectContaining({ date: "2027-02-16", gained: ["Lecture"], skipped: [] })]);
    expect(tuesday.scheduleEffects).toEqual([expect.objectContaining({ date: "2027-02-16", gained: [], skipped: ["Lecture"] })]);
    // The slot keeps its actual date and a holiday does not block creation.
    expect(monday.conflicts).toEqual([]);
    expect(monday.skippedMeetings).toEqual([expect.objectContaining({ date: "2027-02-15" })]);
    expect(monday.calendarSource?.version).toBe(1);
  });

  it("uses the pinned calendar version, not the newest, when one is supplied", async () => {
    const { db, state } = termDb();
    const first = await findOrCreateInstitutionTerm(db, spring);
    const second = { ...state.versions[0], id: "ver-new", version: 2 };
    state.versions.push(second);
    state.calendar.currentVersionId = "ver-new";
    state.periods.push({ id: "p2", academicCalendarVersionId: "ver-new", kind: "instructional", label: "Spring 2027", termName: "Spring 2027", startsOn: d("2027-02-08"), endsOn: d("2027-02-12") });

    const pinned = await previewTermCreation(db, base("monday", first.term.academicCalendarVersionId));
    const latest = await previewTermCreation(db, base("monday"));
    expect(pinned.calendarSource?.academicCalendarVersionId).toBe(first.term.academicCalendarVersionId);
    expect(pinned.calendarSource?.instructionalEnd).toBe("2027-02-26");
    expect(latest.calendarSource?.academicCalendarVersionId).toBe("ver-new");
    expect(latest.calendarSource?.instructionalEnd).toBe("2027-02-12");
  });

  it("rejects a meeting pattern whose Activity Type version the course has not enabled, in preview (apply shares the computation; the database script covers apply)", async () => {
    const { db, tx } = termDb();
    await findOrCreateInstitutionTerm(db, spring);
    const enabled = new Set(["lecture-type"]);
    tx.courseActivityTypeVersion = {
      findUnique: async ({ where }: any) => (enabled.has(where.courseId_activityTypeVersionId.activityTypeVersionId) ? {} : null),
    };
    const pattern = (type: string) => ({ activityTypeVersionId: type, daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:00" });
    await expect(previewTermCreation(db, { ...base("monday"), meetingPatterns: [pattern("lecture-type-v2")] })).rejects.toThrow(/not enabled for the Term's Course/);
    // A pinned older version is enabled, so it is accepted.
    await expect(previewTermCreation(db, { ...base("monday"), meetingPatterns: [pattern("lecture-type")] })).resolves.toMatchObject({ kind: "preview" });
  });

  it("rejects an unknown term, a non-meeting Activity Type, and bad times", async () => {
    const { db } = termDb();
    await findOrCreateInstitutionTerm(db, spring);
    await expect(previewTermCreation(db, { ...base("monday"), institutionTerm: { name: "Fall 2027" } })).rejects.toThrow(/not in the selected calendar version/);
    await expect(
      previewTermCreation(db, { ...base("monday"), meetingPatterns: [{ activityTypeVersionId: "assessment-type", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:00" }] }),
    ).rejects.toThrow(/meeting Activity Type/);
    await expect(
      previewTermCreation(db, { ...base("monday"), meetingPatterns: [{ activityTypeVersionId: "lecture-type", daysOfWeek: ["monday"], startTimeLocal: "10:00", endTimeLocal: "09:00" }] }),
    ).rejects.toThrow(/end after it starts/);
    await expect(
      previewTermCreation(db, { ...base("monday"), meetingPatterns: [{ activityTypeVersionId: "lecture-type", daysOfWeek: ["funday"], startTimeLocal: "09:00", endTimeLocal: "10:00" }] }),
    ).rejects.toThrow(/valid weekdays/);
  });
});

describe("review regressions", () => {
  it("publishes an immutable successor when a term is added to a published calendar", async () => {
    const { db, state } = fakeDb();
    const first = await findOrCreateInstitutionTerm(db, spring);
    const v1Id = first.term.academicCalendarVersionId;
    const v1Periods = state.periods.filter((p) => p.academicCalendarVersionId === v1Id).map((p) => ({ ...p }));
    const v1Events = state.events.filter((e) => e.academicCalendarVersionId === v1Id).map((e) => ({ ...e }));

    const fall = await findOrCreateInstitutionTerm(db, {
      ...spring, name: "Fall 2027", instructionalStart: "2027-09-01", instructionalEnd: "2027-10-01", finals: null, holidays: [], swaps: [],
    });
    expect(fall.term.version).toBe(2);
    expect(fall.term.academicCalendarVersionId).not.toBe(v1Id);
    expect(state.calendar.currentVersionId).toBe(fall.term.academicCalendarVersionId);
    // Version 1 is untouched.
    expect(state.periods.filter((p) => p.academicCalendarVersionId === v1Id)).toEqual(v1Periods);
    expect(state.events.filter((e) => e.academicCalendarVersionId === v1Id)).toEqual(v1Events);
    // Version 2 copies it and adds the new term.
    expect((await listInstitutionTerms(db, "i", "cal", v1Id)).map((t) => t.name)).toEqual(["Spring 2027"]);
    expect((await listInstitutionTerms(db, "i", "cal")).map((t) => t.name).sort()).toEqual(["Fall 2027", "Spring 2027"]);
    expect(state.events.filter((e) => e.academicCalendarVersionId === fall.term.academicCalendarVersionId)).toHaveLength(v1Events.length);
  });

  it.each([
    ["finals with only a start", { finals: { startsOn: "2027-03-01", endsOn: "" } }, /Finals need both/],
    ["finals with only an end", { finals: { startsOn: "", endsOn: "2027-03-02" } }, /Finals need both/],
    ["a holiday with no end", { holidays: [{ label: "H", startsOn: "2027-02-15", endsOn: "" }] }, /needs a start and an end/],
    ["a break with no label", { breaks: [{ label: " ", startsOn: "2027-02-22", endsOn: "2027-02-23" }] }, /label is required/],
    ["a swap with no date", { swaps: [{ date: "", effectiveWeekday: 1 }] }, /needs a date/],
  ])("rejects %s without storing anything", async (_label, patch, message) => {
    const { db, state } = fakeDb();
    await expect(findOrCreateInstitutionTerm(db, { ...spring, ...patch })).rejects.toThrow(message);
    expect(state.periods).toHaveLength(0);
    expect(state.versions).toHaveLength(0);
  });

  it("applies the same validation and carries named terms forward when a version update omits them", async () => {
    const { db, state, tx } = fakeDb();
    tx.academicCalendar.findUnique = async () => ({ ...state.calendar });
    await findOrCreateInstitutionTerm(db, spring);
    const publish = (periods: any[], events: any[] = []) =>
      createAcademicCalendarVersion(db, { instructorId: "i", academicCalendarId: "cal", name: "Main", academicYear: "2026-27", periods, events });
    const named = (termName: string, kind: string, from: string, to: string) => ({ kind, label: termName, termName, startsOn: d(from), endsOn: d(to) });

    // Overlap with the carried term, blank and duplicate names, and a bad finals range are all rejected.
    await expect(publish([named("Overlap", "instructional", "2027-02-20", "2027-04-01")])).rejects.toThrow(/overlap/i);
    await expect(publish([named("  ", "instructional", "2028-01-01", "2028-02-01")])).rejects.toThrow(/name is required/);
    await expect(publish([named("Fall", "instructional", "2028-01-01", "2028-02-01"), named(" fall", "instructional", "2028-03-01", "2028-04-01")])).rejects.toThrow(/exactly one instructional/);
    await expect(publish([named("Fall", "instructional", "2028-01-01", "2028-02-01"), named("Fall", "special_schedule", "2028-01-15", "2028-02-10")])).rejects.toThrow(/Finals must start after/);
    await expect(publish([named("Long", "instructional", "2030-01-01", "2031-03-01")])).rejects.toThrow(/400 days/);
    expect(state.versions).toHaveLength(1);

    // 400 days inclusive passes; the omitted Spring term is carried forward with its holiday and swap.
    const ok = await publish([named("Edge", "instructional", "2031-01-01", "2032-02-04")]);
    const terms = await listInstitutionTerms(db, "i", "cal", ok.version.id);
    expect(terms.map((t) => t.name).sort()).toEqual(["Edge", "Spring 2027"]);
    const spring2 = terms.find((t) => t.name === "Spring 2027")!;
    expect(spring2.holidays).toHaveLength(1);
    expect(spring2.swaps).toHaveLength(1);
    expect(spring2.finalsEnd).toBe("2027-03-02");
  });

  it("rejects a meeting time zone that is not an IANA zone, and a missing zone with no institution default", async () => {
    const f = fakeDb();
    const tx = f.tx;
    tx.course = { findUnique: async () => ({ id: "course", instructorId: "i" }) };
    tx.term = { findUnique: async () => null };
    tx.courseInstitution = { findMany: async () => [{ institutionId: "inst" }], findUnique: async () => ({}) };
    let zone: string | null = null;
    tx.institution = { findUnique: async () => ({ id: "inst", timeZone: zone }) };
    tx.courseActivityTypeVersion = { findUnique: async () => ({}) };
    tx.activityTypeVersion = { findUnique: async ({ where }: any) => ({ id: where.id, activityType: { instructorId: "i", behaviorFamily: "meeting" } }) };
    tx.academicCalendarEvent.findMany = async ({ where }: any) => f.state.events.filter((e) => e.academicCalendarVersionId === where.academicCalendarVersionId);
    tx.academicCalendarPeriod.findMany = async ({ where }: any) => f.state.periods.filter((p) => p.academicCalendarVersionId === where.academicCalendarVersionId);
    await findOrCreateInstitutionTerm(f.db, spring);
    const request = (timeZone?: string) => ({
      instructorId: "i", courseId: "course", institutionId: "inst", academicCalendarId: "cal", code: "SP27", name: "Spring",
      institutionTerm: { name: "Spring 2027" },
      meetingPatterns: [{ activityTypeVersionId: "lec", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:00", timeZone }],
    });
    await expect(previewTermCreation(f.db, request("Not/AZone"))).rejects.toThrow(/not a valid IANA time zone/);
    await expect(previewTermCreation(f.db, request())).rejects.toThrow(/needs a time zone/);
    zone = "America/Chicago";
    await expect(previewTermCreation(f.db, request())).resolves.toMatchObject({ kind: "preview" });
  });

  it("reads exactly one version: the removed holiday of an old version does not block the current one", async () => {
    const events = [
      { id: "old-holiday", academicCalendarVersionId: "v1", eventType: "holiday", startsOn: d("2027-02-15"), endsOn: d("2027-02-15"), label: "Old holiday", termName: null, effectiveWeekday: null },
    ];
    const calendar = { id: "cal", currentVersionId: "v2" };
    const tx: any = {
      academicCalendar: { findUnique: async () => calendar },
      academicCalendarVersion: { findUnique: async ({ where }: any) => (["v1", "v2"].includes(where.id_academicCalendarId.id) ? { id: where.id_academicCalendarId.id } : null) },
      academicCalendarEvent: {
        findMany: async ({ where }: any) =>
          where.eventType?.in ? [] : events.filter((e) => e.academicCalendarVersionId === where.academicCalendarVersionId),
      },
      instructorCalendarOverride: { findMany: async () => [] },
    };
    const input = {
      instructorId: "i", academicCalendarId: "cal", startDate: d("2027-02-08"), endDate: d("2027-02-26"),
      meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["monday"] }] },
    };
    const current = await previewCalendarMaterialization(tx, input);
    expect(current.academicCalendarVersionId).toBe("v2");
    expect(current.conflicts).toEqual([]);
    expect(current.candidates.some((c) => c.slotType === "holiday")).toBe(false);
    const pinned = await previewCalendarMaterialization(tx, { ...input, academicCalendarVersionId: "v1" });
    expect(pinned.candidates.some((c) => c.slotType === "holiday")).toBe(true);
    await expect(previewCalendarMaterialization(tx, { ...input, academicCalendarVersionId: "nope" })).rejects.toThrow(/version not found/);
  });

  it("exposes the effective weekday, source event, and actual date of a persisted swap on slot reads", () => {
    const base = { id: "s", termId: "t", academicCalendarEventId: "e1", date: d("2027-02-16"), slotType: "class_day" as const, label: null, source: null, instructionalCapacity: "normal" as const, capacitySource: "baseline" as const, capacityReason: null, createdAt: new Date(), updatedAt: new Date() };
    const swapped = toCalendarSlotDto({ ...base, academicCalendarEvent: { id: "e1", eventType: "teaching_day_swap", label: "Monday schedule", effectiveWeekday: 1 } } as any);
    expect(swapped.effectiveWeekday).toBe(1);
    expect(swapped.teachingDaySwap).toEqual({ sourceEventId: "e1", actualDate: "2027-02-16", actualWeekday: 2, effectiveWeekday: 1, label: "Monday schedule" });
    const plain = toCalendarSlotDto({ ...base, academicCalendarEventId: null, academicCalendarEvent: null } as any);
    expect(plain.effectiveWeekday).toBe(2);
    expect(plain.teachingDaySwap).toBeNull();
  });
});
