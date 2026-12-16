import { describe, expect, it } from "vitest";
import { ExemplarImportService } from "./exemplar-import-service";
import { buildBaseCalendar, toIsoDate } from "./calendar-day-map";
import { demoCalendarEvents, demoSemesters } from "./demo-course-service";
import { localInstant } from "./meeting-placement";
import { demoEffort, demoMeetingPatterns, demoTimeZone, genericDemoExemplarSnapshot as snapshot } from "./demo-exemplar-content";

describe("full-Term demo content", () => {
  it("has the required breadth and unique codes", () => {
    expect(snapshot.learningModules).toHaveLength(8);
    expect(snapshot.topics.length).toBeGreaterThanOrEqual(60);
    for (const rows of [snapshot.learningModules, snapshot.topics, snapshot.activities]) {
      expect(new Set(rows.map(row => row.stableCode)).size).toBe(rows.length);
    }
    expect(snapshot.activityTypes.filter(type => type.behaviorFamily === "meeting").map(type => type.label))
      .toEqual(["Lecture", "Discussion/Lab"]);
    expect(snapshot.activities.filter(activity => activity.typeKey === "lecture")).toHaveLength(27);
    expect(snapshot.activities.filter(activity => activity.typeKey === "lab")).toHaveLength(13);
    const work = snapshot.activities.length - 40;
    expect(work).toBeGreaterThanOrEqual(20);
    expect(work).toBeLessThanOrEqual(30);
    for (const topic of snapshot.topics) {
      expect(topic.category).toBeTruthy();
      expect(topic.description).toMatch(/\.$/);
    }
  });

  it("pairs each weekly preparation exercise with a different lab", () => {
    const preparation = snapshot.activities.filter(activity => activity.stableCode.startsWith("ACT-PREP-"));
    const labs = snapshot.activities.filter(activity => activity.typeKey === "lab");
    expect(preparation.map(activity => activity.milestoneTemplates?.find(template => template.role === "due")?.linkedActivityCode))
      .toEqual(labs.map(lab => lab.stableCode));
    expect(preparation.every(activity => activity.milestoneTemplates?.some(template =>
      template.role === "due" && template.defaultTime < "13:00" && template.relativeDays === 0))).toBe(true);
  });

  it("resolves every reference and marks every Activity with a Topic action", () => {
    const service = new ExemplarImportService();
    expect(service.preview(service.stage(snapshot)).ambiguities).toEqual([]);
    for (const activity of snapshot.activities) {
      expect(activity.topicActions?.length).toBeGreaterThan(0);
      for (const template of activity.milestoneTemplates ?? []) {
        const anchor = snapshot.activities.find(candidate => candidate.stableCode === template.linkedActivityCode);
        expect(["lecture", "lab"]).toContain(anchor?.typeKey);
        expect(template.timeZone).toBe("America/New_York");
      }
    }
  });

  it("leaves exactly the documented Topic and effort gaps", () => {
    const actions = snapshot.activities.flatMap(activity => activity.topicActions ?? []);
    const titlesWithout = (action: string) => snapshot.topics
      .filter(topic => !actions.some(row => row.topicRef === topic.stableCode && row.action === action))
      .map(topic => topic.title);
    expect(titlesWithout("introduced")).toEqual(["Notebook Shortcuts", "Interactive Charts"]);
    expect(titlesWithout("assessed")).toEqual([
      "Notebook Shortcuts", "Help Channels", "Loop Control", "Interactive Charts",
      "Tail Behavior", "Classification Thresholds",
    ]);
    const work = snapshot.activities.filter(activity => ["practice", "check"].includes(activity.typeKey));
    expect(work.filter(activity => !demoEffort.get(activity.stableCode)).map(activity => activity.stableCode))
      .toEqual(["ACT-OPEN-PRACTICE"]);
    expect(work.filter(activity => !activity.milestoneTemplates?.length).map(activity => activity.stableCode))
      .toEqual(["ACT-SENSITIVITY-PRACTICE"]);
  });

  it.each(Array.from({ length: 20 }, (_, index) => 2026 + index))(
    "fits both %i Terms and preserves local lecture time across daylight saving changes",
    year => {
      const clock = new Intl.DateTimeFormat("en-GB", {
        timeZone: demoTimeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      });
      for (const term of demoSemesters(new Date(Date.UTC(year, 0, 1)))) {
        const { dayMap } = buildBaseCalendar({
          startDate: term.startDate, endDate: term.endDate, periods: [],
          events: demoCalendarEvents(term.academicYear).map((event, index) => ({ ...event, id: String(index) })),
          patterns: demoMeetingPatterns.map(pattern => ({
            activityTypeVersionId: pattern.key, daysOfWeek: pattern.days,
            startsOn: toIsoDate(term.startDate), endsOn: toIsoDate(term.endDate),
          })),
        });
        for (const pattern of demoMeetingPatterns) {
          const dates = [...dayMap.values()].filter(day =>
            day.slotType === "class_day" && day.meetingRoleKeys.includes(pattern.key),
          ).map(day => day.date).sort();
          const meetingCount = snapshot.activities.filter(activity => activity.typeKey === pattern.key).length;
          expect(dates.length, term.name).toBeGreaterThanOrEqual(meetingCount);
          if (pattern.key !== "lecture") continue;
          const starts = dates.slice(0, meetingCount).map(date => localInstant(date, pattern.start, demoTimeZone));
          const change = starts.findIndex(start => start.getUTCHours() !== starts[0].getUTCHours());
          expect(change, term.name).toBeGreaterThan(0);
          expect([clock.format(starts[change - 1]), clock.format(starts[change])])
            .toEqual([pattern.start, pattern.start]);
        }
      }
    },
  );
});
