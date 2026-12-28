import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertSeedForceAllowed } from "../prisma/seed-guard";
import db from "@/lib/prisma";
import {
  applyMeetingPlacement, applyTermCreation, createAcademicCalendar, createCourse, createInstitution,
  findOrCreateInstitutionTerm, previewMeetingPlacementWithAffects, previewMilestoneDatingWithAffects,
  previewTermCalendarWithAffects,
} from "@/services/redesign";

/** #98: the placement, milestone-dating and Edit calendar previews show the order findings a change adds or removes. */
describe.skipIf(process.env.TERM_PREVIEW_AFFECTS_DB_TEST !== "1")("order findings in bulk previews, in Postgres", () => {
  let ownerId: string;
  let termId: string;
  let lectureType: string;
  let patternId: string;
  const kinds = (findings: { kind: string }[]) => findings.map(({ kind }) => kind);

  beforeAll(async () => {
    assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
    const run = randomUUID().slice(0, 8);
    const owner = await db.instructor.create({ data: { email: `preview-affects-${run}@example.test`, name: "Preview Affects" } });
    ownerId = owner.id;
    const institution = await createInstitution(db, { instructorId: owner.id, name: `State U ${run}` });
    const calendar = await createAcademicCalendar(db, { instructorId: owner.id, institutionId: institution.id, name: "Main", academicYear: "2026-27" });
    const meetingType = await db.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "meeting" } });
    lectureType = (await db.activityTypeVersion.create({ data: { activityTypeId: meetingType.id, revision: 1, label: "Lecture", createdByInstructorId: owner.id } })).id;
    const workType = await db.activityType.create({ data: { instructorId: owner.id, behaviorFamily: "coursework" } });
    const workTypeVersion = (await db.activityTypeVersion.create({ data: { activityTypeId: workType.id, revision: 1, label: "Project", createdByInstructorId: owner.id } })).id;
    const course = await createCourse(db, { instructorId: owner.id, title: "Preview effects", number: "100", institutionIds: [institution.id] });
    await db.courseActivityTypeVersion.createMany({ data: [lectureType, workTypeVersion].map((activityTypeVersionId) => ({ courseId: course.id, activityTypeVersionId })) });
    await findOrCreateInstitutionTerm(db, {
      instructorId: owner.id, academicCalendarId: calendar.id, name: "Spring 2027",
      instructionalStart: "2027-02-08", instructionalEnd: "2027-02-26", holidays: [], swaps: [],
    });
    const term = (await applyTermCreation(db, {
      instructorId: owner.id, courseId: course.id, institutionId: institution.id, academicCalendarId: calendar.id,
      code: "P27", name: "P27", institutionTerm: { name: "Spring 2027" },
      meetingPatterns: [{ activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15", timeZone: "UTC" }],
    })).term;
    termId = term.id;
    patternId = (await db.termMeetingPattern.findFirstOrThrow({ where: { termId } })).id;

    const topic = await db.topic.create({ data: { courseId: course.id, stableCode: "sampling" } });
    const topicVersion = await db.topicVersion.create({ data: { topicId: topic.id, revision: 1, title: "Sampling", createdByInstructorId: owner.id } });
    await db.topic.update({ where: { id: topic.id }, data: { currentVersionId: topicVersion.id } });
    const learningModule = await db.learningModule.create({ data: { courseId: course.id, stableCode: "module" } });
    const moduleVersion = await db.learningModuleVersion.create({ data: {
      learningModuleId: learningModule.id, revision: 1, title: "Module", createdByInstructorId: owner.id,
      topics: { create: { sequence: 1, topicVersionId: topicVersion.id } },
    } });
    const offering = await db.termLearningModule.create({ data: {
      termId, courseId: course.id, learningModuleId: learningModule.id, sequence: 1, learningModuleVersionId: moduleVersion.id,
    } });
    const slots = await db.calendarSlot.findMany({ where: { termId, slotType: "class_day" }, orderBy: { date: "asc" } });

    async function activity(stableCode: string, title: string, typeVersion: string, action: "introduced" | "practiced" | "assessed", options: {
      slotId?: string; startsAt?: string; module?: boolean; template?: { linkedActivityId: string };
    } = {}) {
      const base = await db.activity.create({ data: { courseId: course.id, stableCode } });
      const version = await db.activityVersion.create({ data: {
        activityId: base.id, revision: 1, title, activityTypeVersionId: typeVersion, createdByInstructorId: owner.id,
        ...(typeVersion === lectureType ? { meetingDetail: { create: {} } } : { courseworkDetail: { create: {} } }),
        ...(options.template ? { milestoneTemplates: { create: { sequence: 1, role: "release", label: "Release", linkedActivityId: options.template.linkedActivityId, relativeDays: -1, defaultTime: "09:00", timeZone: "UTC" } } } : {}),
      }, include: { milestoneTemplates: true } });
      const row = await db.termActivity.create({ data: {
        termId, courseId: course.id, activityId: base.id, plannedActivityVersionId: version.id, activityTypeVersionId: typeVersion,
        adoptedLabel: title, termLearningModuleId: options.module ? offering.id : null, ordinal: options.module ? 1 : null,
      } });
      return { base, version, row };
    }
    async function plan(entry: Awaited<ReturnType<typeof activity>>, title: string, action: "introduced" | "practiced" | "assessed", data: object, milestoneOf?: string) {
      const revision = await db.termActivityRevision.create({ data: {
        termActivityId: entry.row.id, revision: 1, baseActivityVersionId: entry.version.id, title,
        topicActions: { create: { topicVersionId: topicVersion.id, action } }, ...data,
        ...(milestoneOf ? { milestones: { create: { sourceTemplateId: entry.version.milestoneTemplates[0].id, role: "release", label: "Release", linkedTermActivityId: milestoneOf, anchorPolicy: "follow_activity" } } } : {}),
      } });
      await db.termActivity.update({ where: { id: entry.row.id }, data: { plannedRevisionId: revision.id } });
    }
    // The exam sits on the first class day. The lecture that introduces the Topic has no date, so the
    // placement puts it on the next free day, after the exam.
    const exam = await activity("exam", "Exam", lectureType, "assessed");
    await plan(exam, "Exam", "assessed", { meetingDetail: { create: { calendarSlotId: slots[0].id, startsAt: new Date(`${slots[0].date.toISOString().slice(0, 10)}T09:00:00Z`), status: "scheduled" } } });
    const intro = await activity("intro", "Intro lecture", lectureType, "introduced", { module: true });
    await plan(intro, "Intro lecture", "introduced", { meetingDetail: { create: {} } });
    // A project released the day before that lecture, practicing the Topic, with its release dated by the lecture.
    const project = await activity("project", "Project", workTypeVersion, "practiced", { template: { linkedActivityId: intro.base.id } });
    await plan(project, "Project", "practiced", { courseworkDetail: { create: {} } }, intro.row.id);
  });

  afterAll(async () => { await db.$disconnect(); });

  it("shows the finding that placing the lecture adds, then dating the project's release adds another, without writing", async () => {
    const before = await db.termActivityRevision.count({ where: { termActivity: { termId } } });
    const placement = await previewMeetingPlacementWithAffects(db, { instructorId: ownerId, termId, defaultMeetingTime: null });
    expect(placement.placements).toHaveLength(1);
    expect(placement.affects.resolvedOrderFindings).toEqual([]);
    expect(placement.affects.orderFindings).toMatchObject([{
      kind: "assessed_before_introduced", topicTitle: "Sampling", activityTitles: ["Exam", "Intro lecture"],
    }]);
    expect(await db.termActivityRevision.count({ where: { termActivity: { termId } } })).toBe(before);

    await applyMeetingPlacement(db, { instructorId: ownerId, termId, defaultMeetingTime: null, previewToken: placement.previewToken });
    const dating = await previewMilestoneDatingWithAffects(db, { instructorId: ownerId, termId });
    expect(dating.dates).toHaveLength(1);
    expect(kinds(dating.affects.orderFindings)).toEqual(["practiced_before_introduced"]);
    expect(dating.affects.orderFindings[0]).toMatchObject({ topicTitle: "Sampling", activityTitles: ["Project", "Intro lecture"] });
  });

  it("returns Affects for an Edit calendar change; placed meetings keep their dates, so nothing is reported", async () => {
    // Applying never moves a placed meeting (it keeps its slot and start time), so a pattern change
    // adds and removes no findings here. The preview still runs both states through the checker.
    const moved = await previewTermCalendarWithAffects(db, { instructorId: ownerId, termId, meetingPatterns: [{
      activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["tuesday"], startTimeLocal: "09:00", endTimeLocal: "10:15",
      timeZone: "UTC", startsOn: "2027-02-08", endsOn: "2027-02-26",
    }], expectedPatternIds: [patternId] });
    expect(moved.affects).toEqual({ lostTopicActions: [], orderFindings: [], resolvedOrderFindings: [], modules: [] });
    // The same patterns change nothing.
    const same = await previewTermCalendarWithAffects(db, { instructorId: ownerId, termId, meetingPatterns: [{
      activityTypeVersionId: lectureType, label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15",
      timeZone: "UTC", startsOn: "2027-02-08", endsOn: "2027-02-26",
    }], expectedPatternIds: [patternId] });
    expect(same.affects).toMatchObject({ orderFindings: [], resolvedOrderFindings: [] });
  });
});
