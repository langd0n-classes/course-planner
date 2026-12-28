import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import type { TermActivityDto, TermActivityRevisionDto } from "@/lib/redesign-contract";
import { buildTermWorkspaceModel, summarizeTermPlanning } from "@/lib/term-calendar";
import { toOverviewTermDetails } from "@/lib/home-overview-serializer";

import { loadInstructorOverview } from "./home-overview-service";

const activity = (id: string): TermActivityDto => ({
  id, termId: "term", courseId: "course", activityId: id,
  plannedActivityVersionId: "version", activityTypeVersionId: "lecture-version",
  adoptedLabel: "Lecture", ordinal: null, termLearningModuleId: null, lifecycleState: null,
  plannedRevisionId: id, deliveredRevisionId: null, archivedAt: null,
});

function revision(id: string, startsAt: string | null): TermActivityRevisionDto {
  return {
    id, termActivityId: id, revision: 1, baseActivityVersionId: "version", title: id,
    summary: null, changeReason: null, createdByInstructorId: null, createdAt: "2026-01-01T00:00:00Z",
    detail: { behaviorFamily: "meeting", calendarSlotId: null, startsAt, endsAt: null, status: "scheduled", modality: null, overrideReason: null, overrideEvidence: null },
    topicActions: [], milestones: [],
  };
}

const input: Parameters<typeof buildTermWorkspaceModel>[0] = {
  term: { startDate: "2026-01-01", endDate: "2026-01-31" },
  today: "2026-01-02",
  timeZone: "America/New_York",
  calendarSlots: [],
  exceptions: [],
  termActivities: ["Late lecture", "Past lecture", "Undated lecture"].map(activity),
  revisionsByTermActivityId: {
    "Late lecture": { planned: revision("Late lecture", "2026-01-03T02:00:00Z"), delivered: null },
    "Past lecture": { planned: revision("Past lecture", "2026-01-01T15:00:00Z"), delivered: null },
    "Undated lecture": { planned: revision("Undated lecture", null), delivered: null },
  },
};

describe("Term overview projection", () => {
  it("uses the local date for a meeting after midnight UTC", () => {
    const details = toOverviewTermDetails(input, new Map());
    expect(details.isToday).toBe(true);
    expect(details.meetings).toMatchObject([{ date: "2026-01-02", title: "Late lecture" }]);
  });

  it("leaves a not covered Topic action out of a meeting's Topics", () => {
    const withTopics = { ...revision("Late lecture", "2026-01-03T02:00:00Z"), topicActions: [
      { id: "a", termActivityRevisionId: "Late lecture", topicVersionId: "t1", action: "introduced" as const, notes: null, provenance: { delivery: { coverage: "not_covered" } } },
      { id: "b", termActivityRevisionId: "Late lecture", topicVersionId: "t2", action: "practiced" as const, notes: null, provenance: null },
    ] };
    const details = toOverviewTermDetails(
      { ...input, revisionsByTermActivityId: { ...input.revisionsByTermActivityId, "Late lecture": { planned: withTopics, delivered: null } } },
      new Map([["t1", "Sampling"], ["t2", "Inference"]]),
    );
    expect(details.meetings[0].topics).toEqual(["Inference"]);
  });

  it("uses the calendar's planning counts", () => {
    const model = buildTermWorkspaceModel(input);
    const summary = summarizeTermPlanning(model, input.calendarSlots, input.exceptions);
    const { attention, setup } = toOverviewTermDetails(input, new Map());
    expect(attention.awaitingConfirmation.count).toBe(summary.awaitingConfirmation.length);
    expect(attention.undatedMeetings.count).toBe(summary.undatedMeetings.length);
    expect(attention.gaps.count).toBe(summary.gaps.length);
    expect(attention.undatedMilestones.count).toBe(model.undatedMilestones.length);
    expect(setup).toMatchObject({ placedMeetings: 2, totalMeetings: 3 });
  });
});

describe("loadInstructorOverview", () => {
  it("keeps the details of other Terms when one Term fails to assemble", async () => {
    const startDate = new Date("2026-01-01");
    const endDate = new Date("2026-01-31");
    const terms = ["before", "broken", "after"].map((id) => ({
      id, name: id, courseId: "course", status: "active", startDate, endDate,
    }));
    const emptyTable = { findMany: async () => [] };
    const db = {
      $transaction: (reads: Promise<unknown>[]) => Promise.all(reads),
      course: { findMany: async () => [{ id: "course", number: "EDUC 101", title: "Education" }] },
      term: { findMany: async () => terms },
      calendarSlot: emptyTable,
      termMeetingPattern: { findMany: async () => [{
        termId: "broken", timeZone: "Invalid/Zone", startsOn: startDate, endsOn: endDate,
      }] },
      termCalendarException: emptyTable,
      termLearningModule: emptyTable,
      termActivity: emptyTable,
      termActivityRevision: emptyTable,
      termMeetingActivityRevision: emptyTable,
      termCourseworkActivityRevision: emptyTable,
      termAssessmentActivityRevision: emptyTable,
      courseworkActivityVersion: emptyTable,
      assessmentActivityVersion: emptyTable,
      termActivityRevisionTopicAction: emptyTable,
      termActivityMilestone: emptyTable,
      topicVersion: emptyTable,
      activityTypeVersion: emptyTable,
      academicCalendarEvent: emptyTable,
    } as unknown as PrismaClient;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await loadInstructorOverview(db, "instructor", "UTC", startDate);
      expect(result.courses[0].terms).toMatchObject([
        { id: "before", details: { setup: { activities: 0 } } },
        { id: "broken", details: null },
        { id: "after", details: { setup: { activities: 0 } } },
      ]);
      expect(log).toHaveBeenCalledExactlyOnceWith("Failed to build instructor overview Term", {
        termId: "broken", name: "RangeError", message: expect.stringContaining("Invalid/Zone"),
      });
    } finally {
      log.mockRestore();
    }
  });
});
