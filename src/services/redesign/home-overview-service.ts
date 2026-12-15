import { Prisma, type PrismaClient } from "@prisma/client";
import { toOverviewTermDetails } from "@/lib/home-overview-serializer";
import type { InstructorOverviewResponse, OverviewTerm } from "@/lib/redesign-contract";
import {
  toCalendarSlotDto, toTermActivityDto, toTermActivityRevisionDto, toTermCalendarExceptionDto, toTermMeetingPatternDto,
} from "@/lib/redesign-serializers";
import { dateOnly, localDate } from "@/lib/term-revision-rules";
import { collectTeachingDaySwaps } from "./calendar-day-map";
import { revisionInclude } from "./term-activity-service";

function indexBy<T>(rows: readonly T[], key: (row: T) => string) {
  return new Map(rows.map((row) => [key(row), row]));
}

export async function loadInstructorOverview(
  db: PrismaClient,
  instructorId: string,
  browserTimeZone: string,
  now = new Date(),
): Promise<InstructorOverviewResponse> {
  const courseScope = { instructorId, archivedAt: null };
  const termScope = { course: courseScope, archivedAt: null };
  const openTerm = { ...termScope, status: { in: ["active", "planned"] } } satisfies Prisma.TermWhereInput;
  const adoption = { term: openTerm, archivedAt: null } satisfies Prisma.TermActivityWhereInput;
  const pointer = { OR: [{ plannedFor: adoption }, { deliveredFor: adoption }] } satisfies Prisma.TermActivityRevisionWhereInput;
  const activityVersion = { basedRevisions: { some: pointer } };
  const [
    courses, terms, slots, patterns, exceptions, modules, activities, revisions,
    meetingDetails, courseworkDetails, assessmentDetails, baseCoursework, baseAssessment,
    topicActions, milestones, topics, types, events,
  ] = await db.$transaction([
    db.course.findMany({ where: courseScope, select: { id: true, number: true, title: true }, orderBy: [{ number: "asc" }, { title: "asc" }, { id: "asc" }] }),
    db.term.findMany({ where: termScope, orderBy: [{ startDate: "asc" }, { id: "asc" }] }),
    db.calendarSlot.findMany({ where: { term: openTerm }, orderBy: { date: "asc" } }),
    db.termMeetingPattern.findMany({ where: { term: openTerm }, orderBy: [{ startsOn: "asc" }, { id: "asc" }] }),
    db.termCalendarException.findMany({ where: { term: openTerm }, orderBy: [{ targetDate: "asc" }, { startsAt: "asc" }, { id: "asc" }] }),
    db.termLearningModule.findMany({ where: { term: openTerm }, select: { id: true, termId: true, sequence: true } }),
    db.termActivity.findMany({ where: adoption, orderBy: [{ termLearningModuleId: "asc" }, { ordinal: "asc" }, { createdAt: "asc" }, { id: "asc" }] }),
    db.termActivityRevision.findMany({ where: pointer }),
    db.termMeetingActivityRevision.findMany({ where: { termActivityRevision: pointer } }),
    db.termCourseworkActivityRevision.findMany({ where: { termActivityRevision: pointer } }),
    db.termAssessmentActivityRevision.findMany({ where: { termActivityRevision: pointer } }),
    db.courseworkActivityVersion.findMany({ where: { activityVersion }, select: { activityVersionId: true, effortMinMinutes: true, effortMaxMinutes: true } }),
    db.assessmentActivityVersion.findMany({ where: { activityVersion }, select: { activityVersionId: true, effortMinMinutes: true, effortMaxMinutes: true } }),
    db.termActivityRevisionTopicAction.findMany({ where: { termActivityRevision: pointer }, orderBy: revisionInclude.topicActions.orderBy }),
    db.termActivityMilestone.findMany({ where: { termActivityRevision: pointer }, orderBy: revisionInclude.milestones.orderBy }),
    db.topicVersion.findMany({ where: { termActivityActions: { some: { termActivityRevision: pointer } } }, select: { id: true, title: true } }),
    db.activityTypeVersion.findMany({
      where: { OR: [{ termActivities: { some: adoption } }, { meetingPatterns: { some: { term: openTerm } } }, { calendarExceptions: { some: { term: openTerm } } }] },
      select: { id: true, activityTypeId: true },
    }),
    db.academicCalendarEvent.findMany({
      where: {
        OR: [
          { calendarSlots: { some: { term: openTerm } } },
          { eventType: "teaching_day_swap", effectiveWeekday: { not: null }, academicCalendarVersion: { terms: { some: openTerm } } },
        ],
      },
      orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const termsByCourse = Map.groupBy(terms, (term) => term.courseId);
  const slotsByTerm = Map.groupBy(slots, (slot) => slot.termId);
  const patternsByTerm = Map.groupBy(patterns, (pattern) => pattern.termId);
  const exceptionsByTerm = Map.groupBy(exceptions, (exception) => exception.termId);
  const activitiesByTerm = Map.groupBy(activities, (activity) => activity.termId);
  const modulesByTerm = Map.groupBy(modules, (module) => module.termId);
  const eventsByVersion = Map.groupBy(events, (event) => event.academicCalendarVersionId);
  const eventsById = indexBy(events, (event) => event.id);
  const typesById = indexBy(types, (type) => type.id);
  const topicTitles = new Map(topics.map(({ id, title }) => [id, title]));

  const revisionsById = indexBy(revisions, (revision) => revision.id);
  const meetingsByRevision = indexBy(meetingDetails, (detail) => detail.termActivityRevisionId);
  const courseworkByRevision = indexBy(courseworkDetails, (detail) => detail.termActivityRevisionId);
  const assessmentsByRevision = indexBy(assessmentDetails, (detail) => detail.termActivityRevisionId);
  const baseCourseworkByVersion = indexBy(baseCoursework, (detail) => detail.activityVersionId);
  const baseAssessmentByVersion = indexBy(baseAssessment, (detail) => detail.activityVersionId);
  const actionsByRevision = Map.groupBy(topicActions, (action) => action.termActivityRevisionId);
  const milestonesByRevision = Map.groupBy(milestones, (milestone) => milestone.termActivityRevisionId);

  function serializeRevision(id: string | null) {
    if (!id) return null;
    const revision = revisionsById.get(id);
    if (!revision) throw new Error("Term Activity revision is missing");
    return toTermActivityRevisionDto({
      ...revision,
      meetingDetail: meetingsByRevision.get(id),
      courseworkDetail: courseworkByRevision.get(id),
      assessmentDetail: assessmentsByRevision.get(id),
      baseActivityVersion: {
        courseworkDetail: baseCourseworkByVersion.get(revision.baseActivityVersionId),
        assessmentDetail: baseAssessmentByVersion.get(revision.baseActivityVersionId),
      },
      topicActions: actionsByRevision.get(id),
      milestones: milestonesByRevision.get(id),
    });
  }

  function serializeTerm(term: (typeof terms)[number]): OverviewTerm {
    const row: OverviewTerm = { id: term.id, name: term.name, status: term.status, startDate: dateOnly(term.startDate), details: null };
    if (term.status === "closed") return row;

    try {
      const meetingPatterns = (patternsByTerm.get(term.id) ?? []).map((pattern) => toTermMeetingPatternDto({
        ...pattern, activityTypeVersion: typesById.get(pattern.activityTypeVersionId),
      }));
      const timeZone = meetingPatterns[0]?.timeZone ?? browserTimeZone;
      const calendarSlots = (slotsByTerm.get(term.id) ?? []).map((slot) => toCalendarSlotDto({
        ...slot, academicCalendarEvent: eventsById.get(slot.academicCalendarEventId ?? ""),
      }));
      const exceptions = (exceptionsByTerm.get(term.id) ?? []).map((exception) => toTermCalendarExceptionDto({
        ...exception, activityTypeVersion: typesById.get(exception.activityTypeVersionId ?? ""),
      }));
      const swaps = term.academicCalendarVersionId
        ? [...collectTeachingDaySwaps(eventsByVersion.get(term.academicCalendarVersionId) ?? [], term).swaps.values()]
        : [];
      const teachingDaySwaps = swaps.map(({ eventId, date, ...swap }) => ({
        sourceEventId: eventId, actualDate: date, ...swap,
      }));
      const termActivities = (activitiesByTerm.get(term.id) ?? []).map((activity) => toTermActivityDto({
        ...activity, activityTypeVersion: typesById.get(activity.activityTypeVersionId),
      }));
      const revisionsByTermActivityId = Object.fromEntries(termActivities.map((activity) => [
        activity.id,
        { planned: serializeRevision(activity.plannedRevisionId), delivered: serializeRevision(activity.deliveredRevisionId) },
      ]));
      return {
        ...row,
        details: toOverviewTermDetails({
          term: { startDate: row.startDate, endDate: dateOnly(term.endDate), meetingPatterns },
          today: localDate(now, timeZone)!, timeZone, calendarSlots, teachingDaySwaps, exceptions,
          termActivities, revisionsByTermActivityId,
          learningModuleSequences: new Map((modulesByTerm.get(term.id) ?? []).map(({ id, sequence }) => [id, sequence])),
        }, topicTitles),
      };
    } catch (error) {
      console.error("Failed to build instructor overview Term", {
        termId: term.id,
        name: error instanceof Error ? error.name : "Error",
        message: error instanceof Error ? error.message : String(error),
      });
      return row;
    }
  }

  return { courses: courses.map((course) => ({ ...course, terms: (termsByCourse.get(course.id) ?? []).map(serializeTerm) })) };
}
