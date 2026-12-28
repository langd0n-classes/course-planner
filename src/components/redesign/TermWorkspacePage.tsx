"use client";

import { useRouter } from "next/navigation";
import { effectiveRevision, localDate } from "@/lib/term-revision-rules";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent } from "react";
import { countMilestoneDatingChanges } from "@/lib/milestone-dating-count";
import { ApiError, redesignApi } from "@/lib/redesign-api-client";
import type {
  ActivityTypeVersionDto,
  CalendarSlotDto,
  CalendarSlotTeachingDaySwapDto,
  TermDto,
  CreateDeliveredRevisionRequest,
  Id,
  LearningModuleDto,
  LearningModuleVersionDto,
  PlannedDeliveredDiffResponse,
  TermCalendarExceptionAction,
  TermCalendarExceptionDto,
  TermCalendarExceptionChange,
  TermCalendarExceptionOccurrence,
  TermCalendarExceptionPreviewRequest,
  TermCalendarExceptionPreviewResponse,
  TermLifecycleTransition,
  TopicVersionDto,
  TopicPrerequisiteDto,
  MilestoneDatingPreviewResponse,
} from "@/lib/redesign-contract";
import { formatCapacitySourceLabel, formatInstructionalCapacityLabel } from "./CalendarCapacityPresentation";
import { buildTermCalendarTimeline } from "@/lib/redesign-workspace";
import { buildTermCoverage } from "@/lib/term-coverage";
import { formatCalendarDateTime, formatShortDate } from "@/lib/calendar-date-format";
import { instantToZonedInput, readZonedInput } from "@/lib/zoned-time";
import TargetedScheduleForm from "./TargetedScheduleForm";
import { checkTermOrder } from "@/lib/term-order-checks";
import { workspaceTermZone } from "@/lib/term-zone";
import TermOrderFindingsPanel from "./TermOrderFindingsPanel";
import TermAffectsSection from "./TermAffectsSection";
import { TermActivityLinkProvider } from "./TermActivityLink";
import DateMilestonesPanel from "./DateMilestonesPanel";
import PlaceMeetingsPanel from "./PlaceMeetingsPanel";
import EditCalendarPanel from "./EditCalendarPanel";
import type { TermStep } from "@/lib/term-step";
import AdoptLearningModulePanel from "./AdoptLearningModulePanel";
import ActivityAdoptionPanel from "./ActivityAdoptionPanel";
import DeliveredRevisionEditor from "./DeliveredRevisionEditor";
import ActionNotice from "./ActionNotice";
import TermActivityEffortList from "./TermActivityEffortList";
import ActiveTermDailyDriver from "./ActiveTermDailyDriver";
import TermCalendar, { type ModuleCalendarControls } from "./TermCalendar";
import TermModuleSchedule from "./TermModuleSchedule";
import { exceptionDraftKey } from "@/lib/exception-drafts";
import { buildTermModuleDates } from "@/lib/term-module-dates";
import { InstitutionTermSource } from "./InstitutionTermPicker";
import { activityTypeKey, buildTermWorkspaceModel, meetingZoneResolver, summarizeTermPlanning, type CalendarGap } from "@/lib/term-calendar";
import LifecycleConfirmPanel from "./LifecycleConfirmPanel";

const emptyDraft = {
  action: "modify" as TermCalendarExceptionAction,
  calendarSlotId: "",
  targetDate: "",
  activityTypeVersionId: "",
  startsAt: "",
  endsAt: "",
  label: "",
  reason: "",
  editingId: "",
};
type ExceptionDraft = typeof emptyDraft;

function readDraft(key: string): ExceptionDraft | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (!saved || !["modify", "add", "cancel", "replace"].includes(saved.action)) return null;
    if (!Object.keys(emptyDraft).every(field => typeof saved[field] === "string")) return null;
    return saved;
  } catch {
    return null;
  }
}

function ExceptionImpact({ result, timeZone }: { result: TermCalendarExceptionPreviewResponse; timeZone: string }) {
  const displayTime = (instant: string | null, zone: string) => instant ? formatCalendarDateTime(instant, zone) : "Unscheduled";
  const displayMeeting = (occurrence: TermCalendarExceptionOccurrence | null) => {
    if (!occurrence) return "Unscheduled";
    const start = occurrence.startsAt ? displayTime(occurrence.startsAt, timeZone) : formatShortDate(occurrence.date);
    return occurrence.endsAt ? `${start} to ${displayTime(occurrence.endsAt, timeZone)}` : start;
  };
  return (
    <>
      <div>
        <h4 className="font-medium">Class days</h4>
        {result.classDays.length ? <ul className="list-disc pl-5">{result.classDays.map(({ date, before, after, label }) => (
          <li key={date}>{formatShortDate(date)} · {before ? formatSlotTypeLabel(before) : "No calendar slot"} → {after ? formatSlotTypeLabel(after) : "No calendar slot"}{label && !result.meetings.some((meeting) => meeting.label === label) ? ` · ${label}` : ""}</li>
        ))}</ul> : <p>No class-day changes.</p>}
      </div>
      <div>
        <h4 className="font-medium">Meetings</h4>
        {result.meetings.length ? <ul className="list-disc pl-5">{result.meetings.map(({ label, action, before, after }, index) => (
          <li key={index}><span className="capitalize">{action}</span> · {label} · {displayMeeting(before)} → {action === "cancelled" ? "Cancelled" : displayMeeting(after)}</li>
        ))}</ul> : <p>No meeting changes.</p>}
      </div>
      {result.deliveredMeetings.length > 0 && (
        <div>
          <h4 className="font-medium">Delivered, unchanged</h4>
          <ul className="list-disc pl-5">{result.deliveredMeetings.map((meeting, index) => (
            <li key={index}>{meeting.label} · {displayMeeting(meeting)}</li>
          ))}</ul>
        </div>
      )}
      <div>
        <h4 className="font-medium">Dated milestones</h4>
        {result.milestones.length ? <ul className="list-disc pl-5">{result.milestones.map(({ label, activityTitle, before, after, timeZone }, index) => (
          <li key={index}>{activityTitle} · {label} · {displayTime(before, timeZone)} → {displayTime(after, timeZone)}</li>
        ))}</ul> : <p>No milestone date changes.</p>}
      </div>
      <TermAffectsSection affects={result.affects} />
    </>
  );
}

type Props = {
  termId: string;
  /** Setup step or list to open once the Term loads. */
  step?: TermStep;
};

type ModuleWorkspace = {
  termLearningModule: Awaited<ReturnType<typeof redesignApi.getTermLearningModule>>;
  plannedVersion: LearningModuleVersionDto;
  deliveredVersion: LearningModuleVersionDto | null;
  diff: PlannedDeliveredDiffResponse;
};

const TRANSITIONS: Record<
  "planned" | "active" | "closed",
  { label: string; transition: TermLifecycleTransition } | null
> = {
  planned: { label: "Activate term", transition: "activate" },
  active: { label: "Close term", transition: "close" },
  closed: { label: "Reopen term", transition: "reopen" },
};

const TODAY_SIGNAL_COPY = {
  no_class_days: "No class days have been materialized yet.",
  before_term: "Today is before the first class day in this term.",
  today_class_day: "Today is a scheduled class day in this term.",
  between_class_days: "Today falls between scheduled class days.",
  after_term: "Today is after the last class day in this term.",
} as const;

function formatSlotTypeLabel(slotType: CalendarSlotDto["slotType"]) {
  switch (slotType) {
    case "class_day":
      return "Class day";
    case "holiday":
      return "Holiday";
    case "finals":
      return "Finals";
    case "break_day":
      return "Break day";
  }
}

/** The first element present receives focus, so a step that is already done still lands somewhere useful. */
const STEP_TARGETS: Record<TermStep, string[]> = {
  activate: ["activate-term", "term-calendar-heading"],
  "class-days": ["term-step-class-days", "term-calendar-heading"],
  activities: ["term-step-activities", "term-step-modules"],
  meetings: ["term-step-meetings", "calendar-attention"],
  milestones: ["term-step-milestones", "calendar-attention"],
  attention: ["calendar-attention"],
};

export default function TermWorkspacePage({ termId, step }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [term, setTerm] = useState<Awaited<ReturnType<typeof redesignApi.getTerm>> | null>(null);
  const [course, setCourse] = useState<Awaited<ReturnType<typeof redesignApi.getCourse>> | null>(null);
  const [courseLearningModules, setCourseLearningModules] = useState<LearningModuleDto[]>([]);
  const [currentVersionsByLearningModuleId, setCurrentVersionsByLearningModuleId] = useState(
    new Map<Id, LearningModuleVersionDto | null>(),
  );
  const [versionsByLearningModuleId, setVersionsByLearningModuleId] = useState(
    new Map<Id, LearningModuleVersionDto[]>(),
  );
  const moduleCalendarRef = useRef<ModuleCalendarControls>(null);
  const [moduleWorkspaces, setModuleWorkspaces] = useState<ModuleWorkspace[]>([]);
  const [calendarSlots, setCalendarSlots] = useState<Awaited<ReturnType<typeof redesignApi.listCalendarSlots>>>([]);
  const [teachingDaySwaps, setTeachingDaySwaps] = useState<CalendarSlotTeachingDaySwapDto[]>([]);
  const [calendarExceptions, setCalendarExceptions] = useState<TermCalendarExceptionDto[]>([]);
  const [siblingTerms, setSiblingTerms] = useState<TermDto[]>([]);
  const [termActivities, setTermActivities] = useState<Awaited<ReturnType<typeof redesignApi.listTermActivitiesWithRevisions>>["termActivities"]>([]);
  const [activityRevisions, setActivityRevisions] = useState<Awaited<ReturnType<typeof redesignApi.listTermActivitiesWithRevisions>>["revisionsByTermActivityId"]>({});
  const [activityTypes, setActivityTypes] = useState<ActivityTypeVersionDto[]>([]);
  const [showActivityAdoption, setShowActivityAdoption] = useState(step === "activities");
  const [placementGap, setPlacementGap] = useState<CalendarGap>();
  const [datingActivityId, setDatingActivityId] = useState<Id>();
  const [datingMilestoneId, setDatingMilestoneId] = useState<Id>();
  const [placementActivityId, setPlacementActivityId] = useState<Id>();
  const [availableTopicVersions, setAvailableTopicVersions] = useState<TopicVersionDto[]>([]);
  const [topicVersionsById, setTopicVersionsById] = useState(new Map<Id, TopicVersionDto>());
  const [editingTermLearningModuleId, setEditingTermLearningModuleId] = useState<Id | null>(null);
  const [prerequisites, setPrerequisites] = useState<TopicPrerequisiteDto[]>([]);
  const [prerequisitesFailed, setPrerequisitesFailed] = useState(false);
  const [datingPreview, setDatingPreview] = useState<MilestoneDatingPreviewResponse | null>(null);
  const [datingAnnouncement, setDatingAnnouncement] = useState("");
  const datingStatusRef = useRef<HTMLParagraphElement>(null);
  const [datingFailed, setDatingFailed] = useState(false);
  const [showDateMilestones, setShowDateMilestones] = useState(step === "milestones");
  const [correctionTargetId, setCorrectionTargetId] = useState<Id | null>(null);
  const [showPlaceMeetings, setShowPlaceMeetings] = useState(step === "meetings");
  const [showEditCalendar, setShowEditCalendar] = useState(step === "class-days");
  const [showAdoptPanel, setShowAdoptPanel] = useState(step === "activities");
  const [pendingTransition, setPendingTransition] = useState<TermLifecycleTransition | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [transitionBusy, setTransitionBusy] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const draftKey = course ? exceptionDraftKey(course.instructorId, termId) : null;
  const [fieldError, setFieldError] = useState<{ field: keyof ExceptionDraft; message: string } | null>(null);
  const exceptionForm = useRef<HTMLFormElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const [exceptionBusy, setExceptionBusy] = useState(false);
  const [exceptionError, setExceptionError] = useState<string | null>(null);
  const [exceptionPreview, setExceptionPreview] = useState<{
    request: TermCalendarExceptionPreviewRequest;
    result: TermCalendarExceptionPreviewResponse;
  } | null>(null);
  const [confirmPastException, setConfirmPastException] = useState(false);
  const [exceptionsOpen, setExceptionsOpen] = useState(false);
  const exceptionPreviewHeading = useRef<HTMLHeadingElement>(null);
  const [calendarAnnouncement, setCalendarAnnouncement] = useState("");
  const transitionButtonRef = useRef<HTMLButtonElement | null>(null);
  const termTimeZone = workspaceTermZone(term, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const todayInTermZone = localDate(new Date(), termTimeZone)!;
  const meetingTimeZone = useMemo(
    () => meetingZoneResolver({ termActivities, meetingPatterns: term?.meetingPatterns ?? [], exceptions: calendarExceptions, calendarSlots, teachingDaySwaps, timeZone: termTimeZone }),
    [termActivities, term?.meetingPatterns, calendarExceptions, calendarSlots, teachingDaySwaps, termTimeZone],
  );
  const datingCount = datingPreview ? countMilestoneDatingChanges(datingPreview) : 0;
  const blockedDatingCount = datingPreview?.undated.length ?? 0;
  useEffect(() => {
    if (datingAnnouncement) datingStatusRef.current?.focus();
  }, [datingAnnouncement]);


  async function loadWorkspace() {
    setLoading(true);
    setError(null);
    try {
      const loadedTerm = await redesignApi.getTerm(termId);
      const loadedSiblings = await Promise.resolve()
        .then(() => redesignApi.listTerms(loadedTerm.courseId))
        .then(list => (Array.isArray(list) ? list : []))
        .catch(() => [] as TermDto[]);
      const [
        loadedCourse,
        loadedTermLearningModules,
        loadedCalendarSlots,
        loadedCalendarExceptions,
        loadedActivityTypes,
        loadedLearningModules,
        loadedTopics,
        loadedActivities,
        loadedPrerequisites,
        loadedDating,
      ] = await Promise.all([
        redesignApi.getCourse(loadedTerm.courseId),
        redesignApi.listTermLearningModules(termId),
        redesignApi.listCalendarSlots(termId),
        redesignApi.listTermCalendarExceptions(termId),
        (async () => {
          const enabled = await redesignApi.listCourseActivityTypeVersions(loadedTerm.courseId);
          if (!enabled.length) return [];
          const ids = new Set(enabled.map(({ activityTypeVersionId }) => activityTypeVersionId));
          const types = await redesignApi.listActivityTypes();
          const versions = await Promise.all(types.map(({ id }) => redesignApi.listActivityTypeVersions(id)));
          return versions.flat().filter(({ id }) => ids.has(id)).sort((a, b) => a.label.localeCompare(b.label));
        })().catch(() => []),
        redesignApi.listLearningModules(loadedTerm.courseId),
        redesignApi.listTopics(loadedTerm.courseId),
        redesignApi.listTermActivitiesWithRevisions(termId),
        redesignApi.listTopicPrerequisites(loadedTerm.courseId).then(pairs => ({ pairs, failed: false })).catch(() => ({ pairs: [], failed: true })),
        loadedTerm.status === "closed" ? Promise.resolve(null) : redesignApi.previewMilestoneDating(termId, {}).catch(() => null),
      ]);

      const [learningModuleDetails, moduleVersions, diffs, topicDetails] = await Promise.all([
        Promise.all(loadedLearningModules.map((learningModule) => redesignApi.getLearningModule(learningModule.id))),
        Promise.all(loadedLearningModules.map((learningModule) => redesignApi.listLearningModuleVersions(learningModule.id))),
        Promise.all(
          loadedTermLearningModules.map((termLearningModule) =>
            redesignApi.getPlannedDeliveredDiff(termLearningModule.id),
          ),
        ),
        Promise.all(loadedTopics.map((topic) => redesignApi.getTopic(topic.id))),
      ]);

      const nextCurrentLmVersions = new Map<Id, LearningModuleVersionDto | null>();
      for (const detail of learningModuleDetails) {
        nextCurrentLmVersions.set(detail.learningModule.id, detail.currentVersion);
      }

      const nextVersionsByLearningModuleId = new Map<Id, LearningModuleVersionDto[]>();
      const versionMap = new Map<Id, LearningModuleVersionDto>();
      const referencedTopicVersionIds = new Set<Id>();
      for (const versions of moduleVersions) {
        if (versions[0]) {
          nextVersionsByLearningModuleId.set(versions[0].learningModuleId, versions);
        }
        for (const version of versions) {
          versionMap.set(version.id, version);
          for (const topic of version.topics) {
            referencedTopicVersionIds.add(topic.topicVersionId);
          }
        }
      }

      const workspaceRows: ModuleWorkspace[] = loadedTermLearningModules.map((termLearningModule, index) => {
        const plannedVersion = versionMap.get(termLearningModule.learningModuleVersionId);
        if (!plannedVersion) {
          throw new Error(`Planned version ${termLearningModule.learningModuleVersionId} is missing.`);
        }
        const deliveredVersion = termLearningModule.deliveredLearningModuleVersionId
          ? (versionMap.get(termLearningModule.deliveredLearningModuleVersionId) ?? null)
          : null;
        return {
          termLearningModule,
          plannedVersion,
          deliveredVersion,
          diff: diffs[index]!,
        };
      });

      const currentTopicVersions: TopicVersionDto[] = [];
      for (const detail of topicDetails) {
        if (detail.currentVersion) currentTopicVersions.push(detail.currentVersion);
      }

      for (const revisions of Object.values(loadedActivities.revisionsByTermActivityId)) {
        for (const revision of [revisions.planned, revisions.delivered]) {
          for (const action of revision?.topicActions ?? []) referencedTopicVersionIds.add(action.topicVersionId);
        }
      }
      const nextTopicVersionsById = new Map(currentTopicVersions.map(version => [version.id, version]));
      const missingTopicVersionIds = [...referencedTopicVersionIds]
        .filter(id => !nextTopicVersionsById.has(id));
      const resolvedTopicVersions = await Promise.allSettled(
        missingTopicVersionIds.map(id => redesignApi.getTopicVersion(id)),
      );
      for (const result of resolvedTopicVersions) {
        if (result.status === "fulfilled") nextTopicVersionsById.set(result.value.id, result.value);
      }

      setPrerequisites(loadedPrerequisites.pairs);
      setPrerequisitesFailed(loadedPrerequisites.failed);
      setDatingPreview(loadedDating);
      setDatingFailed(loadedTerm.status !== "closed" && loadedDating === null);
      setTerm(loadedTerm);
      setSiblingTerms(loadedSiblings.filter(sibling => !sibling.archivedAt).sort((left, right) => left.startDate.localeCompare(right.startDate)));
      if (!course) {
        const saved = readDraft(exceptionDraftKey(loadedCourse.instructorId, termId));
        if (saved) {
          setDraft(saved);
          setExceptionsOpen(true);
        }
      }
      setCourse(loadedCourse);
      setCourseLearningModules(loadedLearningModules);
      setCurrentVersionsByLearningModuleId(nextCurrentLmVersions);
      setVersionsByLearningModuleId(nextVersionsByLearningModuleId);
      setModuleWorkspaces(workspaceRows);
      // Swaps of the pinned calendar, including dates with no class slot. A failure leaves the slot-borne swaps.
      setTeachingDaySwaps(await (redesignApi.listTeachingDaySwaps?.(termId) ?? Promise.resolve([])).catch(() => []));
      setCalendarSlots(loadedCalendarSlots);
      setCalendarExceptions(loadedCalendarExceptions);
      setTermActivities(loadedActivities.termActivities);
      setActivityRevisions(loadedActivities.revisionsByTermActivityId);
      setActivityTypes(loadedActivityTypes);
      setAvailableTopicVersions(
        currentTopicVersions.slice().sort((left, right) => left.title.localeCompare(right.title)),
      );
      setTopicVersionsById(nextTopicVersionsById);
      setEditingTermLearningModuleId((current) =>
        current && workspaceRows.some((row) => row.termLearningModule.id === current) ? current : null,
      );
      setPendingTransition(null);
      setTransitionError(null);
      setShowAdoptPanel((current) => current && loadedLearningModules.length > workspaceRows.length);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load term workspace.");
    } finally {
      setLoading(false);
    }
  }

  const loadFromEffect = useEffectEvent(loadWorkspace);

  useEffect(() => {
    void loadFromEffect();
  }, [termId]);

  // Later reloads keep the instructor's place: only the first load moves focus to the linked step.
  const pendingStep = useRef(step);
  useEffect(() => {
    if (loading || !term || !pendingStep.current) return;
    const target = STEP_TARGETS[pendingStep.current].map((id) => document.getElementById(id)).find(Boolean);
    if (!target) return;
    pendingStep.current = undefined;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "start" });
  }, [loading, term]);

  const classDays = calendarSlots.filter((slot) => slot.slotType === "class_day");
  const existingLearningModuleIds = useMemo(
    () => new Set(moduleWorkspaces.map((workspace) => workspace.termLearningModule.learningModuleId)),
    [moduleWorkspaces],
  );
  const adoptableLearningModuleCount = courseLearningModules.filter(
    (learningModule) => !existingLearningModuleIds.has(learningModule.id),
  ).length;
  const nextLearningModuleSequence =
    moduleWorkspaces.reduce(
      (maxSequence, workspace) => Math.max(maxSequence, workspace.termLearningModule.sequence),
      0,
    ) + 1;
  const learningModuleLabels = useMemo(
    () =>
      new Map(
        moduleWorkspaces.map((workspace) => [
          workspace.termLearningModule.id,
          workspace.plannedVersion.title,
        ]),
      ),
    [moduleWorkspaces],
  );
  const learningModuleSequences = useMemo(
    () => new Map(moduleWorkspaces.map((workspace) => [workspace.termLearningModule.id, workspace.termLearningModule.sequence])),
    [moduleWorkspaces],
  );
  // The occurrence model provides local dates for coverage and planning.
  const calendarModel = useMemo(
    () => buildTermWorkspaceModel({
      term: term ?? { startDate: "", endDate: "", meetingPatterns: [] },
      today: todayInTermZone,
      timeZone: termTimeZone,
      calendarSlots,
      teachingDaySwaps,
      exceptions: calendarExceptions,
      termActivities,
      revisionsByTermActivityId: activityRevisions,
      learningModuleSequences: learningModuleSequences,
    }),
    [term, todayInTermZone, termTimeZone, calendarSlots, teachingDaySwaps, calendarExceptions, termActivities, activityRevisions, learningModuleSequences],
  );
  const orderResult = useMemo(() => checkTermOrder({
    termActivities, revisionsByTermActivityId: activityRevisions, calendarSlots, calendar: calendarModel,
    topicVersions: [...topicVersionsById.values()], prerequisites,
    topicLabels: Object.fromEntries([...topicVersionsById.values()].map(topic => [topic.topicId, topic.title])),
    timeZone: termTimeZone,
  }), [termActivities, activityRevisions, calendarSlots, calendarModel, topicVersionsById, prerequisites, termTimeZone]);
  const hasDatedMeetings = calendarModel.meetings.length > 0;
  const planning = useMemo(
    () => summarizeTermPlanning(calendarModel, calendarSlots, calendarExceptions),
    [calendarModel, calendarSlots, calendarExceptions],
  );

  const calendarTimeline = useMemo(
    () => buildTermCalendarTimeline({ calendarSlots, sessions: [], today: todayInTermZone, exceptions: calendarExceptions }),
    [calendarSlots, calendarExceptions, todayInTermZone],
  );

  const coverage = useMemo(() => buildTermCoverage(
    calendarModel, termActivities, activityRevisions, availableTopicVersions,
    new Map([...topicVersionsById].map(([id, topic]) => [id, topic.topicId])),
  ), [calendarModel, termActivities, activityRevisions, availableTopicVersions, topicVersionsById]);
  const moduleDates = useMemo(() => buildTermModuleDates(
    calendarModel, termActivities, activityRevisions, availableTopicVersions, topicVersionsById,
  ), [calendarModel, termActivities, activityRevisions, availableTopicVersions, topicVersionsById]);
  const undatedMeetings = calendarModel.undatedMeetings;
  const datingActivity = termActivities.find(({ id }) => id === datingActivityId);
  const datingRevision = datingActivity && effectiveRevision(activityRevisions[datingActivity.id]);
  const targetedMeetings = undatedMeetings.filter(({ activity }) => {
    if (placementActivityId) return activity.id === placementActivityId;
    if (!placementGap) return false;
    return !placementGap.typeVersionId || activity.activityTypeVersionId === placementGap.typeVersionId
      || activityTypeKey(activity.activityTypeId, activity.activityTypeVersionId) === placementGap.typeKey;
  });
  function focusPanel(id: string) {
    requestAnimationFrame(() => {
      const panel = document.getElementById(id);
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView?.({ block: "start" });
    });
  }

  function openPlacement(gap?: CalendarGap, activityId?: Id) {
    setPlacementGap(gap);
    setPlacementActivityId(activityId);
    setShowPlaceMeetings(true);
    focusPanel("term-step-meetings");
  }

  function openDating(activityId?: Id, milestoneId?: Id) {
    setDatingActivityId(activityId);
    setDatingMilestoneId(milestoneId);
    setDatingAnnouncement("");
    setShowDateMilestones(true);
    focusPanel("term-step-milestones");
  }
  const topicLabels = useMemo(
    () => new Map([...topicVersionsById.entries()].map(([id, topic]) => [id, topic.title])),
    [topicVersionsById],
  );

  async function handleConfirmTransition() {
    if (!term || !pendingTransition) return;
    setTransitionBusy(true);
    setTransitionError(null);
    try {
      await redesignApi.transitionTerm(term.id, pendingTransition, term.status);
      await loadWorkspace();
      setPendingTransition(null);
    } catch (caught) {
      setTransitionError(caught instanceof Error ? caught.message : "Unable to update term lifecycle.");
    } finally {
      setTransitionBusy(false);
    }
  }

  async function handleDeleteTerm() {
    if (!term || transitionBusy) return;
    setTransitionBusy(true);
    setTransitionError(null);
    try {
      await redesignApi.deleteTerm(term.id);
      router.replace(`/courses/${term.courseId}`);
    } catch (caught) {
      setTransitionError(caught instanceof Error ? caught.message : "Unable to delete the Term.");
      setTransitionBusy(false);
    }
  }

  async function handleSaveDeliveredRevision(
    termLearningModuleId: Id,
    request: CreateDeliveredRevisionRequest,
  ) {
    await redesignApi.createDeliveredRevision(termLearningModuleId, request);
    setEditingTermLearningModuleId(null);
    await loadWorkspace();
  }

  useEffect(() => {
    const field = fieldError && exceptionForm.current?.elements.namedItem(fieldError.field);
    if (field instanceof HTMLElement) {
      field.focus({ preventScroll: true });
      field.scrollIntoView?.({ block: "center" });
    }
  }, [fieldError]);

  useEffect(() => {
    if (!exceptionPreview) return;
    exceptionPreviewHeading.current?.focus({ preventScroll: true });
    exceptionPreviewHeading.current?.scrollIntoView?.({ block: "start" });
  }, [exceptionPreview]);

  function changeDraft(next: ExceptionDraft) {
    setDraft(next);
    setFieldError(null);
    setExceptionError(null);
    if (!draftKey) return;
    try {
      if (next === emptyDraft) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey, JSON.stringify(next));
    } catch {
      // Storage can be blocked. The current form remains usable in memory.
    }
  }

  function beginEditingException(exception: TermCalendarExceptionDto) {
    changeDraft({
      action: exception.action,
      calendarSlotId: exception.calendarSlotId ?? "",
      targetDate: exception.targetDate ?? "",
      activityTypeVersionId: exception.activityTypeVersionId ?? "",
      startsAt: instantToZonedInput(exception.startsAt, termTimeZone),
      endsAt: instantToZonedInput(exception.endsAt, termTimeZone),
      label: exception.label ?? "",
      reason: exception.reason ?? "",
      editingId: exception.id,
    });
  }

  function fieldProps(field: keyof ExceptionDraft) {
    return {
      name: field,
      "aria-invalid": fieldError?.field === field || undefined,
      "aria-describedby": fieldError?.field === field ? "exception-field-error" : undefined,
      className: "mt-1 block w-full min-w-0 rounded-md border border-slate-300 p-2 text-base md:text-sm aria-invalid:border-rose-700",
    };
  }

  async function handlePreviewCalendarException(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (exceptionBusy || exceptionPreview) return;
    setExceptionError(null);
    const original = calendarExceptions.find(({ id }) => id === draft.editingId);
    if (draft.editingId && !original) {
      setExceptionError("This exception was removed. Discard the draft to start again.");
      return;
    }
    const startsAt = readZonedInput(draft.startsAt, original?.startsAt, termTimeZone);
    const endsAt = readZonedInput(draft.endsAt, original?.endsAt, termTimeZone);
    if (draft.calendarSlotId && !calendarSlots.some(slot => slot.id === draft.calendarSlotId)) {
      return setFieldError({ field: "calendarSlotId", message: "Choose a current calendar slot or a date-only target." });
    }
    if (draft.action === "replace" && !draft.calendarSlotId) {
      return setFieldError({ field: "calendarSlotId", message: "Choose the calendar slot to replace." });
    }
    if (draft.action === "add" && !draft.activityTypeVersionId) {
      return setFieldError({ field: "activityTypeVersionId", message: "Choose an Activity type for the added meeting." });
    }
    if (draft.action === "add" && !draft.startsAt) {
      return setFieldError({ field: "startsAt", message: "Enter the start date and time for the added meeting." });
    }
    if (!draft.targetDate && !draft.startsAt && (!draft.calendarSlotId || draft.action === "replace")) {
      return setFieldError({
        field: "targetDate",
        message: draft.action === "replace"
          ? "Choose a target date or enter a start date and time."
          : "Choose a calendar slot, a target date, or a start date and time.",
      });
    }
    if (draft.startsAt && !startsAt) {
      return setFieldError({ field: "startsAt", message: `Enter a valid start time in ${termTimeZone}.` });
    }
    if (draft.endsAt && !endsAt) {
      return setFieldError({ field: "endsAt", message: `Enter a valid end time in ${termTimeZone}.` });
    }
    if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      return setFieldError({ field: "endsAt", message: "Choose an end time after the start time." });
    }
    const fields = {
      action: draft.action,
      activityTypeVersionId: draft.activityTypeVersionId || null,
      calendarSlotId: draft.calendarSlotId || null,
      targetDate: draft.targetDate || null,
      startsAt,
      endsAt,
      label: draft.label || null,
      reason: draft.reason || null,
    };
    await previewException(draft.editingId
      ? { operation: "update", exceptionId: draft.editingId, fields }
      : { operation: "create", fields });
  }

  async function previewException(change: TermCalendarExceptionChange) {
    if (exceptionBusy || exceptionPreview) return;
    setExceptionsOpen(true);
    setFieldError(null);
    setExceptionBusy(true);
    setExceptionError(null);
    setConfirmPastException(false);
    try {
      const request = { change };
      setExceptionPreview({ request, result: await redesignApi.previewTermCalendarException(termId, request) });
    } catch (caught) {
      setExceptionError(caught instanceof Error ? caught.message : "Unable to preview the calendar exception.");
    } finally {
      setExceptionBusy(false);
    }
  }

  async function applyException() {
    if (!exceptionPreview || exceptionBusy) return;
    const { result, request } = exceptionPreview;
    setExceptionBusy(true);
    setExceptionError(null);
    try {
      await redesignApi.applyTermCalendarException(termId, {
        ...request, previewToken: result.previewToken, expectedState: result.expectedState,
        confirmPast: confirmPastException,
      });
      setCalendarAnnouncement("Calendar exception applied.");
      setExceptionPreview(null);
      if (request.change.operation !== "delete" || request.change.exceptionId === draft.editingId) {
        changeDraft(emptyDraft);
      }
      await loadWorkspace();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) setExceptionPreview(null);
      setExceptionError(caught instanceof Error ? caught.message : "Unable to apply the calendar exception.");
    } finally {
      setExceptionBusy(false);
    }
  }

  function handleResolveSpecialSlot(slot: CalendarSlotDto) {
    return previewException({ operation: "create", fields: {
      action: "modify",
      calendarSlotId: slot.id,
      targetDate: slot.date,
      label: `Alternate schedule: ${slot.label ?? slot.date}`,
      reason: "Instructor-approved alternate schedule.",
    } });
  }

  if (loading && !term) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-40 rounded-3xl bg-slate-100" />
        <div className="grid gap-6 xl:grid-cols-2">
          <div className="h-48 rounded-2xl bg-slate-100" />
          <div className="h-48 rounded-2xl bg-slate-100" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6">
        <p className="text-sm font-medium text-rose-800">Failed to load term workspace</p>
        <p className="mt-1 text-sm text-rose-700">{error}</p>
      </div>
    );
  }

  if (!term || !course) {
    return <p className="text-sm text-rose-700">Term not found.</p>;
  }

  const transition = term.archivedAt ? null : TRANSITIONS[term.status];
  const canDelete = term.status === "planned" && !term.archivedAt &&
    !termActivities.some(activity => activity.deliveredRevisionId) &&
    !moduleWorkspaces.some(({ termLearningModule }) => termLearningModule.deliveredLearningModuleVersionId);

  return (
    <TermActivityLinkProvider open={(id, trigger) => moduleCalendarRef.current?.openItem(id, trigger)}>
    <div className="space-y-8">
      <p role="status" aria-label="Milestone dating result" aria-live="polite" tabIndex={-1} ref={datingStatusRef}>{datingAnnouncement}</p>
      <TermCalendar
        moduleControlsRef={moduleCalendarRef}
        onReturnToModule={(id) => {
          const summaryId = `term-module-${id}`;
          const disclosure = document.getElementById(summaryId)?.closest("details");
          if (disclosure) disclosure.open = true;
          focusPanel(summaryId);
        }}
        term={term}
        course={course}
        siblingTerms={siblingTerms}
        today={todayInTermZone}
        timeZone={termTimeZone}
        calendarSlots={calendarSlots}
        teachingDaySwaps={teachingDaySwaps}
        exceptions={calendarExceptions}
        termActivities={termActivities}
        revisionsByTermActivityId={activityRevisions}
        learningModuleLabels={learningModuleLabels}
        learningModuleSequences={learningModuleSequences}
        topicLabels={topicLabels}
        onPlaceMeetings={term.status !== "closed" && undatedMeetings.length > 0 ? openPlacement : undefined}
        onDateMilestones={term.status !== "closed" ? openDating : undefined}
        coverage={coverage}
        calendarModel={calendarModel}
        onCorrectTopicActions={term.status === "active" ? (id) => () => {
          setCorrectionTargetId(id);
          focusPanel("today-correct-meeting");
        } : undefined}
        effortEditor={<TermActivityEffortList courseId={term.courseId} activities={termActivities} revisions={activityRevisions} status={term.status} onApplied={loadWorkspace} />}
        attentionExtras={calendarSlots.length || hasDatedMeetings || orderResult.undated.count || planning.unresolvedSpecialSlots.length || planning.cancelledMeetings.length ? (
          <div className="mt-3 space-y-2">
            {classDays.length ? <p className="text-sm text-slate-600">{TODAY_SIGNAL_COPY[calendarTimeline.todaySignal]} {calendarTimeline.completedClassDays} of {calendarTimeline.totalClassDays} class days reached ({calendarTimeline.progressPercent}%).</p> : null}
            {planning.unresolvedSpecialSlots.length ? <details className="text-sm">
              <summary className="cursor-pointer">{planning.unresolvedSpecialSlots.length} special/finals slot(s) need an explicit alternate schedule.</summary>
              <ul className="mt-2 space-y-2">{planning.unresolvedSpecialSlots.map((slot) => <li key={slot.id}>
                <ActionNotice title={`${slot.label ?? "Finals"} · ${formatShortDate(slot.date)}`}
                  action={{ label: "Record alternate schedule", onClick: () => { if (!exceptionBusy) void handleResolveSpecialSlot(slot); } }} />
              </li>)}</ul>
            </details> : null}
            {planning.cancelledMeetings.length ? <p className="text-sm">{planning.cancelledMeetings.length} cancelled meeting(s) keep their dates and numbers in the calendar.</p> : null}
      {(hasDatedMeetings || orderResult.undated.count > 0) ? <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        {prerequisitesFailed ? <p className="mb-3 text-sm text-amber-800">Prerequisite order was not checked because the prerequisite pairs could not be loaded.</p> : null}
        <TermOrderFindingsPanel resolveUndated={term.status === "closed" ? undefined : (item) => {
          if (!item.milestoneId && effectiveRevision(activityRevisions[item.termActivityId])?.detail.behaviorFamily === "meeting") openPlacement(undefined, item.termActivityId);
          else openDating(item.termActivityId, item.milestoneId ?? undefined);
        }} milestoneLabels={Object.fromEntries(Object.values(activityRevisions).flatMap((pair) =>
          effectiveRevision(pair)?.milestones.map(({ id, label }) => [id, label]) ?? []))}
          activityTitles={Object.fromEntries(Object.entries(activityRevisions).flatMap(([id, pair]) => {
            const revision = effectiveRevision(pair);
            return revision ? [[id, revision.title]] : [];
          }))}
          result={orderResult} activityLabels={Object.fromEntries(termActivities.map(activity => [activity.id, activity.adoptedLabel]))} />
      </div> : null}

            {calendarSlots.length ? <details className="text-sm">
              <summary id="term-calendar-sources" className="cursor-pointer">Calendar date sources and capacity</summary>
              <ul className="mt-2 grid max-h-72 gap-2 overflow-auto sm:grid-cols-2">
                {calendarTimeline.allRows.map(({ slot, provenance }) => <li key={slot.id} className="rounded bg-slate-50 p-2">
                  <p>{formatShortDate(slot.date)} · {slot.label ?? formatSlotTypeLabel(slot.slotType)}</p>
                  <p>{provenance === "calendar_inherited" ? "Institution calendar" : "Term-specific"} · {formatInstructionalCapacityLabel(slot.instructionalCapacity)}</p>
                  {slot.capacityReason ? <p>{slot.capacityReason}</p> : null}
                  {slot.instructionalCapacity !== "normal" && slot.capacitySource ? <p>Capacity source: {formatCapacitySourceLabel(slot.capacitySource)}</p> : null}
                  {slot.source ? <p>Schedule source: {slot.source}</p> : null}
                </li>)}
              </ul>
            </details> : null}
          </div>
        ) : undefined}
        onApplied={loadWorkspace}
        todayPanel={term.status === "active" ? (
          <ActiveTermDailyDriver
            calendar={calendarModel}
            exceptions={calendarExceptions}
            termActivities={termActivities}
            revisionsByTermActivityId={activityRevisions}
            today={todayInTermZone}
            timeZone={termTimeZone}
            meetingTimeZone={meetingTimeZone}
            calendarSlots={calendarSlots}
            learningModuleLabels={learningModuleLabels}
            topicLabels={topicLabels}
            onPlaceMeetings={undatedMeetings.length ? () => openPlacement() : undefined}
            onApplied={loadWorkspace}
            correctionTargetId={correctionTargetId}
            onCorrectionTargetChange={setCorrectionTargetId}
          />
        ) : undefined}
        headerActions={transition ? (
          <div className="flex flex-col items-end gap-3">
            <button
              type="button"
              onClick={() => {
                setPendingTransition(transition.transition);
                setConfirmDelete(false);
                setTransitionError(null);
              }}
              id={transition.transition === "activate" ? "activate-term" : undefined}
              ref={transitionButtonRef}
              disabled={transitionBusy}
              className="rounded-lg border border-[#c0c8c4] bg-white px-4 py-2 text-sm font-medium text-[#1a1c1b] disabled:opacity-60"
            >
              {transition.label}
            </button>
            {canDelete && (
              <button type="button" disabled={transitionBusy}
                onClick={() => {
                  setConfirmDelete(true);
                  setPendingTransition(null);
                  setTransitionError(null);
                }}
                className="rounded-lg border border-rose-200 bg-white px-4 py-2 text-sm font-medium text-rose-800 disabled:opacity-60"
              >
                Delete term
              </button>
            )}
            {canDelete && confirmDelete && (
              <div role="group" aria-label="Delete term confirmation" className="rounded-2xl border border-rose-200 bg-white p-4 text-left text-sm">
                <p>Delete {term.name} from the Course’s Term list?</p>
                <div className="mt-3 flex flex-wrap gap-3">
                  <button type="button" onClick={handleDeleteTerm} disabled={transitionBusy}
                    className="rounded-lg bg-rose-800 px-3 py-2 font-medium text-white disabled:opacity-60">
                    {transitionBusy ? "Deleting…" : "Confirm deletion"}
                  </button>
                  <button type="button" onClick={() => {
                    setConfirmDelete(false);
                    setTransitionError(null);
                  }} disabled={transitionBusy} className="rounded-lg border border-slate-300 px-3 py-2">
                    Cancel deletion
                  </button>
                </div>
                {transitionError && <p role="alert" className="mt-3 text-rose-700">{transitionError}</p>}
              </div>
            )}
            {pendingTransition ? (
              <div className="w-full max-w-xl text-left">
                <LifecycleConfirmPanel
                  transition={pendingTransition}
                  expectedStatus={term.status}
                  busy={transitionBusy}
                  onConfirm={handleConfirmTransition}
                  onCancel={() => {
                    if (transitionBusy) return;
                    setPendingTransition(null);
                    setTransitionError(null);
                    transitionButtonRef.current?.focus();
                  }}
                />
                {transitionError ? <p role="alert" className="mt-3 text-sm text-rose-700">{transitionError}</p> : null}
              </div>
            ) : null}
          </div>
        ) : null}
      />
      {term.calendarSource ? (
        <section aria-label="University term source" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">University term</h2>
          <p className="mt-1 text-sm text-slate-600">
            Pinned to {term.calendarSource.name} from the {term.calendarSource.academicCalendarName} calendar, version {term.calendarSource.version}.
            Instructional and finals dates, breaks, holidays, and teaching-day swaps are inherited from it and shared with other courses.
            Adjustments to this course&apos;s own meetings are listed separately under Calendar exceptions.
          </p>
          <InstitutionTermSource term={term.calendarSource} />
        </section>
      ) : null}
      <section aria-label="Term setup and summary" className="space-y-2">
        <h2 className="text-lg font-semibold">Term setup</h2>
        <div className="flex flex-wrap gap-4 text-sm">
          <a className="underline" href={term.status !== "closed" && term.academicCalendarVersionId ? "#term-step-class-days" : "#term-calendar-sources"} onClick={() => {
            if (term.status !== "closed" && term.academicCalendarVersionId) {
              setShowEditCalendar(true);
              focusPanel("term-step-class-days");
            } else {
              const summary = document.getElementById("term-calendar-sources");
              const details = summary?.closest("details");
              if (details) details.open = true;
              summary?.focus();
            }
          }}>{classDays.length} class days</a>
          <a className="underline" href="#term-calendar-heading"><span>{calendarModel.meetings.length} <span>Meetings</span></span></a>
          <a className="underline" href="#term-coverage" onClick={() => {
            const control = document.getElementById("term-coverage");
            if (control?.getAttribute("aria-pressed") === "false") control.click();
            control?.focus();
          }}>{coverage.uncovered} uncovered Topics</a>
          {coverage.assessments.length ? <a className="underline" href="#term-assessments" onClick={() => {
            const details = document.querySelector<HTMLDetailsElement>("#term-assessments");
            if (details) { details.open = true; details.querySelector("summary")?.focus(); }
          }}>{coverage.assessments.length} assessments</a> : null}
        </div>
      {term.status !== "closed" && term.academicCalendarVersionId ? <section id="term-step-class-days" tabIndex={-1} aria-label="Edit calendar" className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-slate-700">Change the days and times this course meets, then preview the effect on the calendar.</p>
        <button type="button" aria-expanded={showEditCalendar} aria-controls="edit-calendar-panel" className="mt-2 w-full rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-sky-800 sm:w-auto" onClick={() => setShowEditCalendar((open) => !open)}>Edit calendar</button>
        {showEditCalendar ? <div id="edit-calendar-panel"><EditCalendarPanel term={term} onApplied={async () => { setShowEditCalendar(false); await loadWorkspace(); }} onReload={async () => { await loadWorkspace(); }} /></div> : null}
      </section> : null}
      {step === "class-days" && term.status !== "closed" && !term.academicCalendarVersionId ? (
        <p id="term-step-class-days" tabIndex={-1} className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700 shadow-sm">
          This Term does not use an Institution calendar, so its class days cannot be changed here. This Term uses its saved dates.
        </p>
      ) : null}
      {term.status !== "closed" && undatedMeetings.length > 0 ? <section id="term-step-meetings" tabIndex={-1} className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Meeting placement">
        <p className="text-sm text-slate-700">{undatedMeetings.length} undated meeting(s).</p>
        <button type="button" className="mt-2 text-sm font-medium text-sky-800 underline" onClick={() => openPlacement()}>Place meetings on the calendar</button>
        {showPlaceMeetings ? <><button type="button" className="ml-4 text-sm text-slate-600 underline" onClick={() => setShowPlaceMeetings(false)}>Close placement</button>{targetedMeetings.length ? <TargetedScheduleForm key={placementGap?.key ?? placementActivityId}
          mode="meeting" candidates={targetedMeetings} gap={placementGap} calendarSlots={calendarSlots}
          timeZone={termTimeZone} todayInTermZone={todayInTermZone}
          meetingTimeZone={(activity) => meetingTimeZone(activity, { date: placementGap?.date })}
          onApplied={async () => { setShowPlaceMeetings(false); await loadWorkspace(); }} />
          : <PlaceMeetingsPanel termId={termId} onApplied={async () => { setShowPlaceMeetings(false); await loadWorkspace(); }} />}</> : null}
      </section> : null}
      {term.status !== "closed" && (datingCount > 0 || blockedDatingCount > 0 || datingActivityId || calendarModel.undatedMilestones.length > 0) ? <section id="term-step-milestones" tabIndex={-1} aria-label="Milestone dating" className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-slate-700">{datingCount > 0
          ? `${datingCount} milestone(s) ready to date or create.`
          : blockedDatingCount ? `${blockedDatingCount} milestone(s) cannot be dated from the calendar yet.` : "Milestone dating"}</p>
        <button type="button" className="mt-2 text-sm font-medium text-sky-800 underline" onClick={() => openDating()}>{blockedDatingCount && !datingCount ? "Show the reasons" : "Date milestones"}</button>
        {showDateMilestones ? <>
          <button type="button" className="ml-4 text-sm text-slate-600 underline" onClick={() => { setShowDateMilestones(false); setDatingActivityId(undefined); }}>Close milestone dating</button>
          {datingActivity && datingRevision
            ? <TargetedScheduleForm key={`${datingActivity.id}:${datingMilestoneId ?? ""}`} mode="milestone" initialMilestoneId={datingMilestoneId} candidates={[{ activity: datingActivity, revision: datingRevision }]}
              timeZone={termTimeZone} todayInTermZone={todayInTermZone} onApplied={async () => { setShowDateMilestones(false); setDatingActivityId(undefined); await loadWorkspace(); setDatingAnnouncement("Milestone date saved."); }} />
            : <DateMilestonesPanel termId={termId} onEditItem={openDating} timeZone={term?.meetingPatterns?.[0]?.timeZone ?? null} onApplied={async (count) => { setShowDateMilestones(false); await loadWorkspace(); setDatingAnnouncement(`${count} milestone(s) dated or created.`); }} />}
        </> : null}
      </section> : null}
      {datingFailed ? <p role="status" className="text-sm text-amber-800">Milestone dates could not be checked. <button type="button" className="underline" onClick={() => void loadWorkspace()}>Retry</button></p> : null}
      <details open={exceptionsOpen} onToggle={(event) => setExceptionsOpen(event.currentTarget.open)} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <summary className="cursor-pointer font-semibold text-slate-900">Calendar exceptions</summary>
        <p className="mt-1 text-sm text-slate-600">Record Term-specific cancel, add, replace, or modify decisions without changing the institution calendar.</p>
        <p aria-live="polite" className="sr-only">{calendarAnnouncement}</p>
        <div className="mt-4 space-y-2">
          {calendarExceptions.length === 0 ? <p className="text-sm text-slate-500">No Term calendar exceptions recorded.</p> : calendarExceptions.map((exception) => (
            <div key={exception.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-sm">
              <span><span className="font-medium capitalize text-slate-900">{exception.action}</span>{exception.label ? ` · ${exception.label}` : ""}{exception.targetDate ? ` · ${exception.targetDate}` : ""}{exception.startsAt ? ` · ${formatCalendarDateTime(exception.startsAt, termTimeZone)}` : ""}{exception.endsAt ? ` to ${formatCalendarDateTime(exception.endsAt, termTimeZone)}` : ""}{exception.reason ? ` · ${exception.reason}` : ""}</span>
              <span className="flex gap-2"><button type="button" onClick={() => beginEditingException(exception)} disabled={exceptionBusy || !!exceptionPreview} className="text-sky-700 disabled:opacity-60">Edit</button><button type="button" onClick={() => void previewException({ operation: "delete", exceptionId: exception.id })} disabled={exceptionBusy || !!exceptionPreview} className="text-rose-700 disabled:opacity-60">Delete</button></span>
            </div>
          ))}
        </div>
        <form ref={exceptionForm} noValidate className="mt-4 rounded-xl border border-slate-200 p-3" onSubmit={(event) => void handlePreviewCalendarException(event)}>
          <fieldset disabled={exceptionBusy || !!exceptionPreview} className="grid gap-3 disabled:opacity-60 sm:grid-cols-2 [&>label]:min-w-0">
            <label className="text-sm text-slate-700">
              Action
              <select aria-label="Exception action" {...fieldProps("action")} value={draft.action}
                onChange={event => changeDraft({ ...draft, action: event.target.value as TermCalendarExceptionAction })}>
                <option value="cancel">Cancel</option>
                <option value="add">Add</option>
                <option value="replace">Replace</option>
                <option value="modify">Modify</option>
              </select>
            </label>
            <label className="text-sm text-slate-700">
              Calendar slot
              <select aria-label="Exception calendar slot" {...fieldProps("calendarSlotId")} value={draft.calendarSlotId}
                onChange={event => {
                  const slot = calendarSlots.find(candidate => candidate.id === event.target.value);
                  changeDraft({ ...draft, calendarSlotId: event.target.value, targetDate: slot?.date ?? draft.targetDate });
                }}>
                <option value="">Date-only target</option>
                {draft.calendarSlotId && !calendarSlots.some(slot => slot.id === draft.calendarSlotId) ? (
                  <option value={draft.calendarSlotId}>Slot no longer available</option>
                ) : null}
                {calendarSlots.map(slot => (
                  <option key={slot.id} value={slot.id}>{slot.date} · {slot.label ?? formatSlotTypeLabel(slot.slotType)}</option>
                ))}
              </select>
            </label>
            <label className="text-sm text-slate-700">
              Target date
              <input aria-label="Exception target date" type="date" {...fieldProps("targetDate")} value={draft.targetDate}
                onChange={event => changeDraft({ ...draft, targetDate: event.target.value })} />
            </label>
            <label className="text-sm text-slate-700">
              Label
              <input aria-label="Exception label" {...fieldProps("label")} value={draft.label}
                onChange={event => changeDraft({ ...draft, label: event.target.value })} />
            </label>
            <label className="text-sm text-slate-700">
              Reason
              <input aria-label="Exception reason" {...fieldProps("reason")} value={draft.reason}
                onChange={event => changeDraft({ ...draft, reason: event.target.value })} />
            </label>
            <label className="text-sm text-slate-700">
              Activity type
              <select aria-label="Exception activity type" required={draft.action === "add"}
                {...fieldProps("activityTypeVersionId")} value={draft.activityTypeVersionId}
                onChange={event => changeDraft({ ...draft, activityTypeVersionId: event.target.value })}>
                <option value="">Any activity type</option>
                {activityTypes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                {draft.activityTypeVersionId && !activityTypes.some(({ id }) => id === draft.activityTypeVersionId) ? (
                  <option value={draft.activityTypeVersionId}>
                    {termActivities.find(({ activityTypeVersionId }) => activityTypeVersionId === draft.activityTypeVersionId)?.adoptedLabel ?? "Previously recorded activity type"}
                  </option>
                ) : null}
              </select>
            </label>
            <label className="text-sm text-slate-700">
              Starts at ({termTimeZone})
              <input aria-label="Exception starts at" type="datetime-local" {...fieldProps("startsAt")} value={draft.startsAt}
                onChange={event => changeDraft({ ...draft, startsAt: event.target.value })} />
            </label>
            <label className="text-sm text-slate-700">
              Ends at ({termTimeZone})
              <input aria-label="Exception ends at" type="datetime-local" {...fieldProps("endsAt")} value={draft.endsAt}
                onChange={event => changeDraft({ ...draft, endsAt: event.target.value })} />
            </label>
            {fieldError ? (
              <p id="exception-field-error" role="alert" className="text-sm text-rose-700 sm:col-span-2">{fieldError.message}</p>
            ) : null}
            <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
              <button ref={previewButton} type="submit" hidden={!!exceptionPreview} disabled={exceptionBusy}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                Preview exception
              </button>
              {draft !== emptyDraft ? (
                <button type="button" onClick={() => changeDraft(emptyDraft)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                  {draft.editingId ? "Cancel edit" : "Discard draft"}
                </button>
              ) : null}
            </div>
          </fieldset>
        </form>
        {exceptionError ? <p role="alert" className="mt-3 text-sm text-rose-700">{exceptionError}</p> : null}
        {exceptionPreview ? (
          <section className="mt-4 space-y-3 rounded-xl border border-slate-200 p-4 text-sm" aria-labelledby="exception-preview-heading">
            <h3 id="exception-preview-heading" ref={exceptionPreviewHeading} tabIndex={-1} className="scroll-mt-4 font-semibold">
              {exceptionPreview.request.change.operation === "delete" ? "Remove exception" : "Calendar exception preview"}
            </h3>
            <ExceptionImpact result={exceptionPreview.result} timeZone={termTimeZone} />
            {exceptionPreview.result.pastDates.length > 0 ? (
              <label className="flex min-h-6 items-center gap-2">
                <input type="checkbox" checked={confirmPastException} disabled={exceptionBusy} onChange={(event) => setConfirmPastException(event.target.checked)} />
                Confirm changes to past dates ({exceptionPreview.result.pastDates.join(", ")})
              </label>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="rounded-lg bg-slate-900 px-4 py-2 font-medium text-white disabled:opacity-60"
                disabled={exceptionBusy || (exceptionPreview.result.pastDates.length > 0 && !confirmPastException)}
                onClick={() => void applyException()}>Apply exception</button>
              <button type="button" disabled={exceptionBusy} className="rounded-lg border border-slate-300 px-4 py-2 font-medium"
                onClick={() => { setExceptionPreview(null); setConfirmPastException(false); requestAnimationFrame(() => previewButton.current?.focus()); }}>Cancel</button>
            </div>
          </section>
        ) : null}
      </details>

      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="term-step-modules" tabIndex={-1} className="scroll-mt-4 text-lg font-semibold text-slate-900">Planned vs. delivered learning modules</h2>

          </div>
          {term.status !== "closed" && adoptableLearningModuleCount > 0 ? (
            <button
              type="button"
              onClick={() => setShowAdoptPanel((current) => !current)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              {showAdoptPanel ? "Hide adoption form" : "Adopt learning module"}
            </button>
          ) : null}
        </div>

        {showAdoptPanel && term.status !== "closed" ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <AdoptLearningModulePanel
              termId={term.id}
              learningModules={courseLearningModules}
              currentVersionsByLearningModuleId={currentVersionsByLearningModuleId}
              versionsByLearningModuleId={versionsByLearningModuleId}
              existingLearningModuleIds={existingLearningModuleIds}
              nextSequence={nextLearningModuleSequence}
              onAdopted={async () => {
                setShowAdoptPanel(false);
                await loadWorkspace();
              }}
            />
          </div>
        ) : null}

        {term.status !== "closed" && moduleWorkspaces.length > 0 ? (
          <div id="term-step-activities" role="group" aria-label="Activity adoption" tabIndex={-1} className="scroll-mt-4">
            <button type="button" aria-expanded={showActivityAdoption} onClick={() => setShowActivityAdoption((open) => !open)} className="text-sm font-medium text-sky-800 underline">Adopt Activities</button>
            {showActivityAdoption ? <ActivityAdoptionPanel
              key={moduleWorkspaces.map((row) => `${row.termLearningModule.id}:${row.termLearningModule.learningModuleVersionId}`).join(",")}
              termId={term.id}
              selections={moduleWorkspaces.flatMap((row) => row.termLearningModule.learningModuleVersionId ? [{
                termLearningModuleId: row.termLearningModule.id,
                learningModuleVersionId: row.termLearningModule.learningModuleVersionId,
              }] : [])}
              onAdopted={loadWorkspace}
            /> : null}
          </div>
        ) : null}

        {courseLearningModules.length === 0 ? (
          <ActionNotice title="No course learning modules exist yet."
            action={{ label: "Create learning modules", href: `/courses/${term.courseId}` }} />
        ) : null}

        {courseLearningModules.length > 0 && adoptableLearningModuleCount === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            All course learning modules are already adopted for this term.
          </div>
        ) : null}

        {moduleWorkspaces.length === 0 && courseLearningModules.length > 0 ? (
          <ActionNotice title="No learning modules adopted for this term yet."
            {...(term.status === "closed" ? { reason: "This Term is closed." }
              : { action: { label: "Open module adoption", onClick: () => { setShowAdoptPanel(true); focusPanel("term-step-modules"); } } })} />
        ) : null}

        {moduleWorkspaces.length > 0 ? (
          <div className="divide-y divide-slate-200">
            {moduleWorkspaces.map((workspace) => {
              const moduleId = workspace.termLearningModule.id;
              const schedule = moduleDates.get(moduleId);
              const firstDate = schedule?.dated[0]?.date;
              const lastDate = schedule?.dated.at(-1)?.date;
              const isEditing = editingTermLearningModuleId === workspace.termLearningModule.id;
              const effectiveDeliveredVersion = workspace.deliveredVersion ?? workspace.plannedVersion;
              const moduleCurrentVersion =
                currentVersionsByLearningModuleId.get(workspace.termLearningModule.learningModuleId) ?? null;

              return (
                <article key={workspace.termLearningModule.id} className="py-2">
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                    <details className="min-w-0 flex-1 break-words text-sm">
                      <summary id={`term-module-${moduleId}`} className="cursor-pointer scroll-mt-4">
                        <span className="font-semibold text-slate-900">{workspace.plannedVersion.title}</span>
                        <span data-module-dates className="ml-2 text-xs text-slate-600">
                          {firstDate ? formatShortDate(firstDate) : "No dates"}
                          {lastDate && lastDate !== firstDate ? ` – ${formatShortDate(lastDate)}` : ""}
                        </span>
                        {workspace.diff.topicChanges.length > 0 ? (
                          <span className="ml-2 text-xs font-medium text-[#1e4d40]">Changed from plan</span>
                        ) : null}
                      </summary>
                      {schedule ? <TermModuleSchedule schedule={schedule} closed={term.status === "closed"}
                        onOpen={(id, trigger) => moduleCalendarRef.current?.openItem(id, trigger)}
                        onDate={(id, meeting) => meeting ? openPlacement(undefined, id) : openDating(id)}
                        onShowCalendar={(date) => moduleCalendarRef.current?.showModule(moduleId, date)} />
                        : <p className="mt-2 text-slate-600">No activities adopted.</p>}
                      <details className="mt-3">
                        <summary className="cursor-pointer font-medium">Planned vs. delivered</summary>
                        <p className="mt-2 text-xs text-slate-600">
                          Sequence {workspace.termLearningModule.sequence} · planned revision {workspace.plannedVersion.revision}
                          {workspace.deliveredVersion ? ` · delivered revision ${workspace.deliveredVersion.revision}` : ""}
                          {moduleCurrentVersion && moduleCurrentVersion.id !== workspace.plannedVersion.id
                            ? ` · course revision ${moduleCurrentVersion.revision}` : ""}
                        </p>
                        {workspace.termLearningModule.notes ? <p className="mt-2 text-slate-600">{workspace.termLearningModule.notes}</p> : null}
                        <div className="mt-2 grid gap-3 xl:grid-cols-2">
                          <div className="rounded-xl bg-slate-50 p-4">
                            <p className="mb-2 text-sm font-medium text-slate-700">Planned snapshot</p>
                            {workspace.plannedVersion.learningObjectives.length > 0 ? (
                              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                                {workspace.plannedVersion.learningObjectives.map((objective) => (
                                  <li key={objective}>{objective}</li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-sm text-slate-400 italic">No learning objectives recorded.</p>
                            )}
                          </div>

                          {workspace.deliveredVersion ? <div className="rounded-xl bg-slate-50 p-4">
                            <p className="mb-2 text-sm font-medium text-slate-700">
                              {term.status === "closed" ? "Delivered snapshot" : "Current delivery snapshot"}
                            </p>
                            {effectiveDeliveredVersion.learningObjectives.length > 0 ? (
                              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                                {effectiveDeliveredVersion.learningObjectives.map((objective) => (
                                  <li key={objective}>{objective}</li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-sm text-slate-400 italic">No learning objectives recorded.</p>
                            )}
                          </div> : null}
                        </div>
                        {workspace.diff.topicChanges.length > 0 ? (
                          <div className="mt-4 rounded-xl border border-slate-200 p-4">
                            <p className="text-sm font-medium text-slate-900">Planned vs. delivered diff</p>
                            <div className="mt-2 space-y-1.5">
                              {workspace.diff.topicChanges.map((change) => (
                                <div key={`${change.kind}-${change.topicId}`} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                                  {change.topicId === "__module_objectives__" ? (
                                    <p className="text-slate-700">Learning objectives changed during delivery.</p>
                                  ) : (
                                    <p className="text-slate-700">
                                      <span className="font-medium text-slate-900">
                                        {topicVersionsById.get(change.deliveredTopicVersionId ?? change.plannedTopicVersionId ?? "")?.title ?? "Topic"}
                                      </span>{" "}
                                      {change.kind === "added"
                                        ? `added at delivered position ${change.deliveredSequence}.`
                                        : change.kind === "removed"
                                          ? `removed from planned position ${change.plannedSequence}.`
                                          : change.kind === "reordered"
                                            ? `moved from position ${change.plannedSequence} to ${change.deliveredSequence}.`
                                            : "changed."}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </details>
                    </details>
                    {term.status === "active" ? (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTermLearningModuleId((current) =>
                            current === workspace.termLearningModule.id ? null : workspace.termLearningModule.id,
                          )
                        }
                        className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                      >
                        {isEditing ? "Hide editor" : "Record delivery change"}
                      </button>
                    ) : term.status === "closed" ? (
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
                        Read-only snapshot
                      </span>
                    ) : null}
                  </div>

                  {term.status === "active" && isEditing ? (
                    <div className="mt-5">
                      <DeliveredRevisionEditor
                        plannedVersion={workspace.plannedVersion}
                        deliveredVersion={workspace.deliveredVersion}
                        availableTopicVersions={availableTopicVersions}
                        onCancel={() => setEditingTermLearningModuleId(null)}
                        onSave={(request) => handleSaveDeliveredRevision(workspace.termLearningModule.id, request)}
                      />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : null}
        </section>
      </section>
    </div>
    </TermActivityLinkProvider>
  );
}
