import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import db from "@/lib/prisma";
import { createAcademicCalendar, createCourse, createInstitution } from "@/services/redesign";
import * as meetingSeries from "@/services/redesign/meeting-series-service";
import { revisionInclude } from "@/services/redesign/term-activity-service";
import { applyTermCreation, archiveTerm, previewTermCreation, type SavedDatesTermInput } from "@/services/redesign/term-service";
import { ConcurrencyConflictError, NotFoundError } from "@/services/redesign/errors";
import { assertSeedForceAllowed } from "../prisma/seed-guard";

describe.skipIf(process.env.TERM_START_DB_TEST !== "1")("Term starting plans in Postgres", () => {
  let input: SavedDatesTermInput;
  let sourceId: string;
  let otherCourseSourceId: string;
  let otherInstructorSourceId: string;
  let activeTermId: string;
  let plainTermId: string;
  let moduleHistoryId: string;
  let activityHistoryId: string;
  let retainedTopicVersionId: string;
  let originalTopicVersionId: string;
  let removedTopicVersionId: string;
  let deliveredModuleVersionId: string;

  beforeAll(async () => {
    assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
    async function ownerFixture() {
      const run = randomUUID();
      const owner = await db.instructor.create({ data: { email: `term-start-${run}@example.test`, name: "Term planning instructor" } });
      const institution = await createInstitution(db, { instructorId: owner.id, name: `Institution ${run}` });
      const calendar = await createAcademicCalendar(db, {
        instructorId: owner.id, institutionId: institution.id, name: "Main", academicYear: "2025-26",
      });
      const newCourse = (number: string) => createCourse(db, {
        instructorId: owner.id, title: "Term starting plans", number, institutionIds: [institution.id],
      });
      const newTerm = (courseId: string, code: string, status: "planned" | "active" = "planned") => db.term.create({ data: {
        courseId, institutionId: institution.id, academicCalendarId: calendar.id, code, name: code, status,
        startDate: new Date("2025-09-01"), endDate: new Date("2025-09-30"),
      } });
      return { owner, calendar, newCourse, newTerm };
    }
    const fixture = await ownerFixture();
    const course = await fixture.newCourse("101");
    const otherCourse = await fixture.newCourse("102");
    otherCourseSourceId = (await fixture.newTerm(otherCourse.id, "OTHER-COURSE")).id;
    const foreign = await ownerFixture();
    otherInstructorSourceId = (await foreign.newTerm((await foreign.newCourse("101")).id, "FOREIGN")).id;
    sourceId = (await fixture.newTerm(course.id, "SOURCE")).id;
    activeTermId = (await fixture.newTerm(course.id, "ACTIVE", "active")).id;
    plainTermId = (await fixture.newTerm(course.id, "PLAIN")).id;
    moduleHistoryId = (await fixture.newTerm(course.id, "MODULE-HISTORY")).id;
    activityHistoryId = (await fixture.newTerm(course.id, "ACTIVITY-HISTORY")).id;
    const createdByInstructorId = fixture.owner.id;
    input = {
      instructorId: createdByInstructorId, courseId: course.id, academicCalendarId: fixture.calendar.id,
      code: "TARGET", name: "Target plan", startDate: "2026-01-05", endDate: "2026-01-30",
      meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["mon"] }] },
      startFrom: { kind: "earlier", sourceTermId: sourceId },
    };

    const topic = await db.topic.create({ data: { courseId: course.id, stableCode: "retained" } });
    const removed = await db.topic.create({ data: { courseId: course.id, stableCode: "removed" } });
    const originalTopic = await db.topicVersion.create({ data: { topicId: topic.id, revision: 1, title: "Original topic", createdByInstructorId } });
    const retainedTopic = await db.topicVersion.create({ data: { topicId: topic.id, revision: 2, title: "Revised topic", createdByInstructorId } });
    const removedTopic = await db.topicVersion.create({ data: { topicId: removed.id, revision: 1, title: "Removed topic", createdByInstructorId } });
    retainedTopicVersionId = retainedTopic.id;
    originalTopicVersionId = originalTopic.id;
    removedTopicVersionId = removedTopic.id;
    const learningModule = await db.learningModule.create({ data: { courseId: course.id, stableCode: "module" } });
    const plannedModule = await db.learningModuleVersion.create({ data: {
      learningModuleId: learningModule.id, revision: 1, title: "Module as planned", createdByInstructorId,
      topics: { create: [{ sequence: 1, topicVersionId: originalTopic.id }, { sequence: 2, topicVersionId: removedTopic.id }] },
    } });
    const deliveredModule = await db.learningModuleVersion.create({ data: {
      learningModuleId: learningModule.id, revision: 2, title: "Module as taught", createdByInstructorId,
      topics: { create: { sequence: 1, topicVersionId: retainedTopic.id } },
    } });
    deliveredModuleVersionId = deliveredModule.id;
    const offering = await db.termLearningModule.create({ data: {
      termId: sourceId, courseId: course.id, learningModuleId: learningModule.id, sequence: 1,
      learningModuleVersionId: plannedModule.id, deliveredLearningModuleVersionId: deliveredModule.id,
    } });
    const type = await db.activityType.create({ data: { instructorId: createdByInstructorId, behaviorFamily: "meeting" } });
    const typeVersion = await db.activityTypeVersion.create({ data: {
      activityTypeId: type.id, revision: 1, label: "Lecture", createdByInstructorId,
    } });
    const activity = await db.activity.create({ data: { courseId: course.id, stableCode: "lecture" } });
    const version = await db.activityVersion.create({ data: {
      activityId: activity.id, revision: 1, title: "Lecture", activityTypeVersionId: typeVersion.id,
      createdByInstructorId, meetingDetail: { create: {} },
      topicActions: { create: [
        { topicVersionId: originalTopic.id, action: "introduced", notes: "Keep these notes" },
        { topicVersionId: originalTopic.id, action: "practiced", notes: "Superseded notes" },
        { topicVersionId: retainedTopic.id, action: "practiced", notes: "Matching version notes" },
        { topicVersionId: removedTopic.id, action: "practiced" },
      ] },
    } });
    const adopted = await db.termActivity.create({ data: {
      termId: sourceId, courseId: course.id, activityId: activity.id, plannedActivityVersionId: version.id,
      activityTypeVersionId: typeVersion.id, adoptedLabel: version.title, termLearningModuleId: offering.id, ordinal: 1,
    } });
    const slot = await db.calendarSlot.create({ data: { termId: sourceId, date: new Date("2025-09-08"), slotType: "class_day" } });
    const delivered = await db.termActivityRevision.create({ data: {
      termActivityId: adopted.id, revision: 1, baseActivityVersionId: version.id, title: "Lecture as taught",
      meetingDetail: { create: { calendarSlotId: slot.id, status: "delivered" } },
    } });
    await db.termActivity.update({ where: { id: adopted.id }, data: { deliveredRevisionId: delivered.id } });
  });

  afterAll(async () => { await db.$disconnect(); });

  function sourceSnapshot() {
    return db.term.findUniqueOrThrow({ where: { id: sourceId }, include: {
      learningModules: true, calendarSlots: true, meetingPatterns: true, meetingSeries: true, calendarExceptions: true,
      activities: { include: { revisions: { orderBy: { revision: "asc" }, include: revisionInclude } } },
    } });
  }

  it("rejects a source owned by another instructor", async () => {
    await expect(previewTermCreation(db, {
      ...input, startFrom: { kind: "earlier", sourceTermId: otherInstructorSourceId },
    })).rejects.toThrow(NotFoundError);
  });

  it("rejects a source from another Course of the same instructor", async () => {
    await expect(previewTermCreation(db, {
      ...input, startFrom: { kind: "earlier", sourceTermId: otherCourseSourceId },
    })).rejects.toThrow("Term planning cannot cross Course boundaries");
  });

  it("rejects a source that starts after the target", async () => {
    await expect(previewTermCreation(db, {
      ...input, startDate: "2025-08-04", endDate: "2025-08-29",
    })).rejects.toThrow("Choose a source Term that starts before the new Term");
  });

  it("rejects a genuine preview token when a source offering changes", async () => {
    const draft = { ...input, code: "STALE" };
    const before = await previewTermCreation(db, draft);
    const offering = await db.termLearningModule.findFirstOrThrow({ where: { termId: sourceId } });
    await db.termLearningModule.update({ where: { id: offering.id }, data: { notes: "Updated source offering" } });
    const revised = await previewTermCreation(db, draft);
    expect(revised.startingPlan?.previewToken).not.toBe(before.startingPlan?.previewToken);
    await expect(applyTermCreation(db, {
      ...draft, startingPlanToken: before.startingPlan!.previewToken,
    })).rejects.toThrow(ConcurrencyConflictError);
    expect(await db.term.count({ where: { courseId: input.courseId, code: draft.code } })).toBe(0);
  });

  it("rolls back a failed apply after the calendar, adoptions, and planned revisions are written", async () => {
    const draft = { ...input, code: "ROLLBACK" };
    const before = await sourceSnapshot();
    const { startingPlan } = await previewTermCreation(db, draft);
    const failure = vi.spyOn(meetingSeries, "attachTermMeetingSeries").mockImplementationOnce(async (tx, termId) => {
      const partial = await tx.term.findUniqueOrThrow({ where: { id: termId }, include: {
        calendarSlots: true, learningModules: true, activities: { include: { plannedRevision: true } },
      } });
      expect(partial.calendarSlots.length).toBeGreaterThan(0);
      expect(partial.learningModules).toHaveLength(1);
      expect(partial.activities[0]?.plannedRevision).toBeTruthy();
      throw new Error("Injected failure after planned revision write");
    });
    try {
      await expect(applyTermCreation(db, { ...draft, startingPlanToken: startingPlan!.previewToken }))
        .rejects.toThrow("Injected failure after planned revision write");
      expect(await db.term.count({ where: { courseId: input.courseId, code: draft.code } })).toBe(0);
      expect(await sourceSnapshot()).toEqual(before);
    } finally {
      failure.mockRestore();
    }
  });

  it("applies Topic actions consistent with the carried module and leaves the source intact", async () => {
    const before = await sourceSnapshot();
    const { startingPlan } = await previewTermCreation(db, input);
    expect(startingPlan?.orderFindings).toEqual([]);
    const dropped = startingPlan?.activities[0].droppedTopicActions;
    expect(dropped).toHaveLength(2);
    expect(dropped).toEqual(expect.arrayContaining([
      { topicVersionId: removedTopicVersionId, title: "Removed topic", action: "practiced" },
      { topicVersionId: originalTopicVersionId, title: "Original topic", action: "practiced" },
    ]));
    expect(await sourceSnapshot()).toEqual(before);
    const result = await applyTermCreation(db, { ...input, startingPlanToken: startingPlan!.previewToken });
    const target = await db.term.findUniqueOrThrow({ where: { id: result.term.id }, include: {
      learningModules: true, activities: { include: { plannedRevision: { include: revisionInclude } } },
    } });
    expect(target.learningModules[0].learningModuleVersionId).toBe(deliveredModuleVersionId);
    expect(target.activities[0].plannedRevision?.topicActions).toMatchObject([
      { topicVersionId: retainedTopicVersionId, action: "introduced", notes: "Keep these notes" },
      { topicVersionId: retainedTopicVersionId, action: "practiced", notes: "Matching version notes" },
    ]);
    expect(target.activities[0].deliveredRevisionId).toBeNull();
    expect(await sourceSnapshot()).toEqual(before);
  });

  it("names a Topic in the plan's order findings by its current title, not the source version's", async () => {
    const calendar = await db.academicCalendar.findUniqueOrThrow({ where: { id: input.academicCalendarId } });
    const course = await createCourse(db, {
      instructorId: input.instructorId, title: "Current titles", number: "103", institutionIds: [calendar.institutionId],
    });
    const term = await db.term.create({ data: {
      courseId: course.id, institutionId: calendar.institutionId, academicCalendarId: calendar.id, code: "TITLES", name: "TITLES",
      startDate: new Date("2025-09-01"), endDate: new Date("2025-09-30"),
    } });
    const topic = await db.topic.create({ data: { courseId: course.id, stableCode: "solo" } });
    const old = await db.topicVersion.create({ data: { topicId: topic.id, revision: 1, title: "Old title", createdByInstructorId: input.instructorId } });
    const current = await db.topicVersion.create({ data: { topicId: topic.id, revision: 2, title: "Current title", createdByInstructorId: input.instructorId } });
    await db.topic.update({ where: { id: topic.id }, data: { currentVersionId: current.id } });
    const learningModule = await db.learningModule.create({ data: { courseId: course.id, stableCode: "solo-module" } });
    const moduleVersion = await db.learningModuleVersion.create({ data: {
      learningModuleId: learningModule.id, revision: 1, title: "Solo module", createdByInstructorId: input.instructorId,
      topics: { create: { sequence: 1, topicVersionId: current.id } },
    } });
    const offering = await db.termLearningModule.create({ data: {
      termId: term.id, courseId: course.id, learningModuleId: learningModule.id, sequence: 1, learningModuleVersionId: moduleVersion.id,
    } });
    const type = await db.activityType.create({ data: { instructorId: input.instructorId, behaviorFamily: "meeting" } });
    const typeVersion = await db.activityTypeVersion.create({ data: { activityTypeId: type.id, revision: 1, label: "Lecture", createdByInstructorId: input.instructorId } });
    const activity = await db.activity.create({ data: { courseId: course.id, stableCode: "solo-lecture" } });
    // Practiced and never introduced: the plan reports it, and the source version still says "Old title".
    const version = await db.activityVersion.create({ data: {
      activityId: activity.id, revision: 1, title: "Lecture", activityTypeVersionId: typeVersion.id, createdByInstructorId: input.instructorId,
      meetingDetail: { create: {} }, topicActions: { create: { topicVersionId: old.id, action: "practiced" } },
    } });
    await db.termActivity.create({ data: {
      termId: term.id, courseId: course.id, activityId: activity.id, plannedActivityVersionId: version.id,
      activityTypeVersionId: typeVersion.id, adoptedLabel: version.title, ordinal: 1, termLearningModuleId: offering.id,
    } });
    const { startingPlan } = await previewTermCreation(db, { ...input, courseId: course.id, code: "TITLES-NEXT", startFrom: { kind: "earlier", sourceTermId: term.id } });
    expect(startingPlan?.orderFindings).toMatchObject([{ kind: "never_introduced", topicTitle: "Current title" }]);
    expect(startingPlan?.orderFindings[0].sentence).toContain("Current title");
  });

  it("rejects deletion of an active Term", async () => {
    await expect(archiveTerm(db, input.instructorId, activeTermId)).rejects.toThrow("Only planned Terms");
  });

  it("protects a planned Term with only a delivered module version", async () => {
    const offering = await db.termLearningModule.findFirstOrThrow({ where: { termId: sourceId } });
    await db.termLearningModule.create({ data: {
      termId: moduleHistoryId, courseId: input.courseId, sequence: 1, learningModuleId: offering.learningModuleId,
      learningModuleVersionId: offering.learningModuleVersionId,
      deliveredLearningModuleVersionId: deliveredModuleVersionId,
    } });
    await expect(archiveTerm(db, input.instructorId, moduleHistoryId)).rejects.toThrow("delivered history");
  });

  it("protects a planned Term with only an archived Activity's delivered revision", async () => {
    const activity = await db.termActivity.findFirstOrThrow({ where: { termId: sourceId } });
    const archived = await db.termActivity.create({ data: {
      termId: activityHistoryId, courseId: input.courseId, activityId: activity.activityId,
      activityTypeVersionId: activity.activityTypeVersionId, plannedActivityVersionId: activity.plannedActivityVersionId,
      adoptedLabel: activity.adoptedLabel, ordinal: 1, archivedAt: new Date(),
    } });
    const delivered = await db.termActivityRevision.create({ data: {
      termActivityId: archived.id, revision: 1, baseActivityVersionId: activity.plannedActivityVersionId,
      title: "Delivered lecture", meetingDetail: { create: { status: "delivered" } },
    } });
    await db.termActivity.update({ where: { id: archived.id }, data: { deliveredRevisionId: delivered.id } });
    await expect(archiveTerm(db, input.instructorId, activityHistoryId)).rejects.toThrow("delivered history");
  });

  it("archives a planned Term without delivered history and rejects it as a source", async () => {
    await expect(archiveTerm(db, input.instructorId, plainTermId)).resolves.toMatchObject({ archivedAt: expect.any(Date) });
    await expect(previewTermCreation(db, {
      ...input, code: "DELETED-SOURCE", startFrom: { kind: "earlier", sourceTermId: plainTermId },
    })).rejects.toThrow("Choose a source Term that has not been deleted");
  });
});
