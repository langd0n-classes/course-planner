"use client";

import { effectiveRevision, isUndatedMeeting, localDate } from "@/lib/term-revision-rules";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent } from "react";
import { countMilestoneDatingChanges } from "@/lib/milestone-dating-count";
import { redesignApi } from "@/lib/redesign-api-client";
import type {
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
  TermLifecycleTransition,
  TopicVersionDto,
  TopicPrerequisiteDto,
  MilestoneDatingPreviewResponse,
} from "@/lib/redesign-contract";
import { buildTermCalendarTimeline } from "@/lib/redesign-workspace";
import {
  capacityBadgeClass,
  formatCapacitySourceLabel,
  formatInstructionalCapacityLabel,
  isCapacityAdvisory,
} from "./CalendarCapacityPresentation";
import { checkTermOrder } from "@/lib/term-order-checks";
import TermOrderFindingsPanel from "./TermOrderFindingsPanel";
import DateMilestonesPanel from "./DateMilestonesPanel";
import PlaceMeetingsPanel from "./PlaceMeetingsPanel";
import EditCalendarPanel from "./EditCalendarPanel";
import type { TermStep } from "@/lib/term-step";
import AdoptLearningModulePanel from "./AdoptLearningModulePanel";
import ActivityAdoptionPanel from "./ActivityAdoptionPanel";
import DeliveredRevisionEditor from "./DeliveredRevisionEditor";
import GapNotice from "./GapNotice";
import TermActivityEffortList from "./TermActivityEffortList";
import ActiveTermDailyDriver from "./ActiveTermDailyDriver";
import TermCalendar from "./TermCalendar";
import { InstitutionTermSource } from "./InstitutionTermPicker";
import { buildTermWorkspaceModel, meetingSeriesLabel, meetingZoneResolver, summarizeTermPlanning } from "@/lib/term-calendar";
import LifecycleConfirmPanel from "./LifecycleConfirmPanel";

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
  "class-days": ["term-step-class-days", "term-calendar-heading"],
  activities: ["term-step-activities", "term-step-modules"],
  meetings: ["term-step-meetings", "calendar-attention"],
  milestones: ["term-step-milestones", "calendar-attention"],
  attention: ["calendar-attention"],
};

export default function TermWorkspacePage({ termId, step }: Props) {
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
  const [moduleWorkspaces, setModuleWorkspaces] = useState<ModuleWorkspace[]>([]);
  const [calendarSlots, setCalendarSlots] = useState<Awaited<ReturnType<typeof redesignApi.listCalendarSlots>>>([]);
  const [teachingDaySwaps, setTeachingDaySwaps] = useState<CalendarSlotTeachingDaySwapDto[]>([]);
  const [calendarExceptions, setCalendarExceptions] = useState<TermCalendarExceptionDto[]>([]);
  const [siblingTerms, setSiblingTerms] = useState<TermDto[]>([]);
  const [termActivities, setTermActivities] = useState<Awaited<ReturnType<typeof redesignApi.listTermActivitiesWithRevisions>>["termActivities"]>([]);
  const [activityRevisions, setActivityRevisions] = useState<Awaited<ReturnType<typeof redesignApi.listTermActivitiesWithRevisions>>["revisionsByTermActivityId"]>({});
  const [coverageHealth, setCoverageHealth] = useState<Awaited<ReturnType<typeof redesignApi.computeCoverageHealth>> | null>(null);
  const [assessments, setAssessments] = useState<Awaited<ReturnType<typeof redesignApi.listTermAssessments>>>([]);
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
  const [showPlaceMeetings, setShowPlaceMeetings] = useState(step === "meetings");
  const [showEditCalendar, setShowEditCalendar] = useState(step === "class-days");
  const [showAdoptPanel, setShowAdoptPanel] = useState(step === "activities");
  const [pendingTransition, setPendingTransition] = useState<TermLifecycleTransition | null>(null);
  const [transitionBusy, setTransitionBusy] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [showAllCalendarRows, setShowAllCalendarRows] = useState(false);
  const [exceptionAction, setExceptionAction] = useState<TermCalendarExceptionAction>("modify");
  const [exceptionCalendarSlotId, setExceptionCalendarSlotId] = useState("");
  const [exceptionTargetDate, setExceptionTargetDate] = useState("");
  const [exceptionActivityTypeVersionId, setExceptionActivityTypeVersionId] = useState("");
  const [exceptionStartsAt, setExceptionStartsAt] = useState("");
  const [exceptionEndsAt, setExceptionEndsAt] = useState("");
  const [exceptionLabel, setExceptionLabel] = useState("");
  const [exceptionReason, setExceptionReason] = useState("");
  const [editingExceptionId, setEditingExceptionId] = useState<Id | null>(null);
  const [exceptionBusy, setExceptionBusy] = useState(false);
  const [exceptionError, setExceptionError] = useState<string | null>(null);
  const [calendarAnnouncement, setCalendarAnnouncement] = useState("");
  const transitionButtonRef = useRef<HTMLButtonElement | null>(null);
  const undatedMeetings = termActivities.filter(activity => {
    const revision = activityRevisions[activity.id]?.planned;
    return !activity.archivedAt && revision?.detail.behaviorFamily === "meeting" && revision.detail.status !== "canceled" && isUndatedMeeting({ delivered: activityRevisions[activity.id]?.delivered, planned: revision.detail });
  });
  const termTimeZone = term?.meetingPatterns?.[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayInTermZone = localDate(new Date(), termTimeZone)!;
  const meetingTimeZone = useMemo(
    () => meetingZoneResolver({ termActivities, meetingPatterns: term?.meetingPatterns ?? [], exceptions: calendarExceptions, calendarSlots, teachingDaySwaps, timeZone: termTimeZone }),
    [termActivities, term?.meetingPatterns, calendarExceptions, calendarSlots, teachingDaySwaps, termTimeZone],
  );
  const orderResult = useMemo(() => checkTermOrder({
    termActivities, revisionsByTermActivityId: activityRevisions, calendarSlots,
    topicVersions: [...topicVersionsById.values()], prerequisites,
    topicLabels: Object.fromEntries([...topicVersionsById.values()].map(topic => [topic.topicId, topic.title])),
    timeZone: termTimeZone,
  }), [termActivities, activityRevisions, calendarSlots, topicVersionsById, prerequisites, termTimeZone]);
  const hasDatedMeetings = termActivities.some(activity => {
    const revisions = activityRevisions[activity.id];
    const revision = effectiveRevision(revisions);
    return !activity.archivedAt && revision?.detail.behaviorFamily === "meeting" && Boolean(revision.detail.startsAt || revision.detail.calendarSlotId);
  });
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
        loadedCoverageHealth,
        loadedAssessments,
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
        redesignApi.computeCoverageHealth(termId),
        redesignApi.listTermAssessments(termId),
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
        .filter(id => !nextTopicVersionsById.has(id)).slice(0, 100);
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
      setCoverageHealth(loadedCoverageHealth);
      setAssessments(loadedAssessments);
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
  // One occurrence model feeds the calendar, the planning gaps, and the timeline below.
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
  const planning = useMemo(
    () => summarizeTermPlanning(calendarModel, calendarSlots, calendarExceptions),
    [calendarModel, calendarSlots, calendarExceptions],
  );

  const calendarTimeline = useMemo(
    () => buildTermCalendarTimeline({ calendarSlots, sessions: [], today: todayInTermZone, exceptions: calendarExceptions }),
    [calendarSlots, calendarExceptions, todayInTermZone],
  );

  const visibleCalendarRows = showAllCalendarRows ? calendarTimeline.allRows : calendarTimeline.windowRows;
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

  async function handleSaveDeliveredRevision(
    termLearningModuleId: Id,
    request: CreateDeliveredRevisionRequest,
  ) {
    await redesignApi.createDeliveredRevision(termLearningModuleId, request);
    setEditingTermLearningModuleId(null);
    await loadWorkspace();
  }

  function resetExceptionForm() {
    setExceptionAction("modify");
    setExceptionCalendarSlotId("");
    setExceptionTargetDate("");
    setExceptionActivityTypeVersionId("");
    setExceptionStartsAt("");
    setExceptionEndsAt("");
    setExceptionLabel("");
    setExceptionReason("");
    setEditingExceptionId(null);
    setExceptionError(null);
  }

  function beginEditingException(exception: TermCalendarExceptionDto) {
    setExceptionAction(exception.action);
    setExceptionCalendarSlotId(exception.calendarSlotId ?? "");
    setExceptionTargetDate(exception.targetDate ?? "");
    setExceptionActivityTypeVersionId(exception.activityTypeVersionId ?? "");
    setExceptionStartsAt(exception.startsAt ?? "");
    setExceptionEndsAt(exception.endsAt ?? "");
    setExceptionLabel(exception.label ?? "");
    setExceptionReason(exception.reason ?? "");
    setEditingExceptionId(exception.id);
    setExceptionError(null);
  }

  async function handleSaveCalendarException(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExceptionBusy(true);
    setExceptionError(null);
    const input = {
      action: exceptionAction,
      activityTypeVersionId: exceptionActivityTypeVersionId || null,
      calendarSlotId: exceptionCalendarSlotId || null,
      targetDate: exceptionTargetDate || null,
      startsAt: exceptionStartsAt || null,
      endsAt: exceptionEndsAt || null,
      label: exceptionLabel || null,
      reason: exceptionReason || null,
    };
    try {
      const saved = editingExceptionId
        ? await redesignApi.updateTermCalendarException(termId, editingExceptionId, input)
        : await redesignApi.createTermCalendarException(termId, input);
      setCalendarExceptions((current) =>
        editingExceptionId
          ? current.map((exception) => exception.id === saved.id ? saved : exception)
          : [...current, saved],
      );
      setCalendarAnnouncement(editingExceptionId ? "Calendar exception updated." : "Calendar exception created.");
      resetExceptionForm();
    } catch (caught) {
      setExceptionError(caught instanceof Error ? caught.message : "Unable to save calendar exception.");
    } finally {
      setExceptionBusy(false);
    }
  }

  async function handleDeleteCalendarException(exceptionId: Id) {
    setExceptionBusy(true);
    setExceptionError(null);
    try {
      await redesignApi.deleteTermCalendarException(termId, exceptionId);
      setCalendarExceptions((current) => current.filter((exception) => exception.id !== exceptionId));
      if (editingExceptionId === exceptionId) resetExceptionForm();
      setCalendarAnnouncement("Calendar exception deleted.");
    } catch (caught) {
      setExceptionError(caught instanceof Error ? caught.message : "Unable to delete calendar exception.");
    } finally {
      setExceptionBusy(false);
    }
  }

  async function handleResolveSpecialSlot(slot: CalendarSlotDto) {
    setExceptionBusy(true);
    setExceptionError(null);
    try {
      const exception = await redesignApi.createTermCalendarException(termId, {
        action: "modify",
        calendarSlotId: slot.id,
        targetDate: slot.date,
        label: `Alternate schedule: ${slot.label ?? slot.date}`,
        reason: "Instructor-approved alternate schedule.",
      });
      setCalendarExceptions((current) => [...current, exception]);
      setCalendarAnnouncement(`${slot.label ?? slot.date} marked with an explicit alternate schedule.`);
    } catch (caught) {
      setExceptionError(caught instanceof Error ? caught.message : "Unable to resolve alternate schedule.");
    } finally {
      setExceptionBusy(false);
    }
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

  const transition = TRANSITIONS[term.status];

  return (
    <div className="space-y-8">
      <p role="status" aria-label="Milestone dating result" aria-live="polite" tabIndex={-1} ref={datingStatusRef}>{datingAnnouncement}</p>
      <TermCalendar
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
        onPlaceMeetings={term.status !== "closed" && undatedMeetings.length > 0 ? () => setShowPlaceMeetings(true) : undefined}
        onApplied={loadWorkspace}
        headerActions={transition ? (
          <div className="flex flex-col items-end gap-3">
            <button
              type="button"
              onClick={() => setPendingTransition(transition.transition)}
              ref={transitionButtonRef}
              disabled={transitionBusy}
              className="rounded-lg border border-[#c0c8c4] bg-white px-4 py-2 text-sm font-medium text-[#1a1c1b] disabled:opacity-60"
            >
              {transition.label}
            </button>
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
      <section className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm" aria-label="Term setup and summary">
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl bg-slate-50 p-4">
            <p className="text-xs uppercase tracking-wide text-slate-500">Class days</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">{classDays.length}</p>
          </div>
          <div className={`rounded-2xl p-4 ${calendarModel.meetings.length === 0 ? "bg-amber-50" : "bg-slate-50"}`}>
            <p className="text-xs uppercase tracking-wide text-slate-500">Meetings</p>
            <p className={`mt-1 text-2xl font-semibold ${calendarModel.meetings.length === 0 ? "text-amber-700" : "text-slate-900"}`}>
              {calendarModel.meetings.length}
            </p>
          </div>
          <div className={`rounded-2xl p-4 ${(coverageHealth?.uncovered ?? 0) > 0 ? "bg-amber-50" : "bg-slate-50"}`}>
            <p className="text-xs uppercase tracking-wide text-slate-500">Uncovered topics</p>
            <p className={`mt-1 text-2xl font-semibold ${(coverageHealth?.uncovered ?? 0) > 0 ? "text-amber-700" : "text-slate-900"}`}>
              {coverageHealth?.uncovered ?? 0}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <p className="text-xs uppercase tracking-wide text-slate-500">Assessments</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">{assessments.length}</p>
          </div>
        </div>
      </section>

      {term.status !== "closed" && undatedMeetings.length > 0 ? <section id="term-step-meetings" tabIndex={-1} className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Meeting placement">
        <p className="text-sm text-slate-700">{undatedMeetings.length} undated meeting(s).</p>
        <button type="button" className="mt-2 text-sm font-medium text-sky-800 underline" onClick={() => setShowPlaceMeetings(true)}>Place meetings on the calendar</button>
        {showPlaceMeetings ? <><button type="button" className="ml-4 text-sm text-slate-600 underline" onClick={() => setShowPlaceMeetings(false)}>Close placement</button><PlaceMeetingsPanel termId={termId} onApplied={async () => { setShowPlaceMeetings(false); await loadWorkspace(); }} /></> : null}
      </section> : null}
      {term.status !== "closed" && term.academicCalendarVersionId ? <section id="term-step-class-days" tabIndex={-1} aria-label="Edit calendar" className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-slate-700">Change the days and times this course meets, then preview the effect on the calendar.</p>
        <button type="button" aria-expanded={showEditCalendar} aria-controls="edit-calendar-panel" className="mt-2 w-full rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-sky-800 sm:w-auto" onClick={() => setShowEditCalendar((open) => !open)}>Edit calendar</button>
        {showEditCalendar ? <div id="edit-calendar-panel"><EditCalendarPanel term={term} onApplied={async () => { setShowEditCalendar(false); await loadWorkspace(); }} onReload={async () => { await loadWorkspace(); }} /></div> : null}
      </section> : null}
      {step === "class-days" && term.status !== "closed" && !term.academicCalendarVersionId ? (
        <p id="term-step-class-days" tabIndex={-1} className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700 shadow-sm">
          This Term does not use an Institution calendar, so its class days cannot be changed here. Create a Term from an Institution calendar to set class days.
        </p>
      ) : null}
      {term.status !== "closed" && (datingCount > 0 || blockedDatingCount > 0) ? <section id="term-step-milestones" tabIndex={-1} aria-label="Milestone dating" className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-slate-700">{datingCount > 0
          ? `${datingCount} milestone(s) ready to date or create.`
          : `${blockedDatingCount} milestone(s) cannot be dated from the calendar yet.`}</p>
        <button type="button" className="mt-2 text-sm font-medium text-sky-800 underline" onClick={() => { setDatingAnnouncement(""); setShowDateMilestones(true); }}>{datingCount > 0 ? "Date milestones" : "Show the reasons"}</button>
        {showDateMilestones ? <>
          <button type="button" className="ml-4 text-sm text-slate-600 underline" onClick={() => setShowDateMilestones(false)}>Close milestone dating</button>
          <DateMilestonesPanel termId={termId} timeZone={term?.meetingPatterns?.[0]?.timeZone ?? null} onApplied={async (count) => { setShowDateMilestones(false); await loadWorkspace(); setDatingAnnouncement(`${count} milestone(s) dated or created.`); }} />
        </> : null}
      </section> : null}
      {datingFailed ? <p role="status" className="text-sm text-amber-800">Milestone dates could not be checked. <button type="button" className="underline" onClick={() => void loadWorkspace()}>Retry</button></p> : null}
      {hasDatedMeetings ? <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        {prerequisitesFailed ? <p className="mb-3 text-sm text-amber-800">Prerequisite order was not checked because the prerequisite pairs could not be loaded.</p> : null}
        <TermOrderFindingsPanel result={orderResult} activityLabels={Object.fromEntries(termActivities.map(activity => [activity.id, activity.adoptedLabel]))} />
      </div> : null}
      <TermActivityEffortList courseId={term.courseId} activities={termActivities} revisions={activityRevisions} status={term.status} onApplied={loadWorkspace} />

      <ActiveTermDailyDriver
        termActivities={termActivities}
        revisionsByTermActivityId={activityRevisions}
        today={todayInTermZone}
        timeZone={termTimeZone}
        meetingTimeZone={meetingTimeZone}
        calendarSlots={calendarSlots}
        learningModuleLabels={learningModuleLabels}
        topicLabels={topicLabels}
        editable={term.status === "active"}
        onPlaceMeetings={term.status !== "closed" ? () => setShowPlaceMeetings(true) : undefined}
        onApplied={loadWorkspace}
      />

      <section className="grid gap-6 xl:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Planning gaps</h2>
          <div className="mt-4 space-y-3">
            {planning.gaps.length === 0 && planning.undatedMeetings.length === 0 && planning.unresolvedSpecialSlots.length === 0 ? (
              <p className="text-sm text-slate-500">No date gaps visible right now.</p>
            ) : null}
            {planning.gaps.length > 0 ? (
              <GapNotice title={`${planning.gaps.length} expected meeting(s) have no meeting scheduled.`}>
                {planning.gaps.slice(0, 5).map((gap) => `${gap.date} (${gap.typeLabel})`).join(", ")}
                {planning.gaps.length > 5 ? ` +${planning.gaps.length - 5} more` : ""}
              </GapNotice>
            ) : null}
            {planning.undatedMeetings.length > 0 ? (
              <GapNotice title={`${planning.undatedMeetings.length} meeting(s) have no date.`}>
                {planning.undatedMeetings.slice(0, 5).map(({ activity, revision }) => revision.title || activity.adoptedLabel).join(", ")}
                {planning.undatedMeetings.length > 5 ? ` +${planning.undatedMeetings.length - 5} more` : ""}
              </GapNotice>
            ) : null}
            {planning.unresolvedSpecialSlots.length > 0 ? (
              <GapNotice title={`${planning.unresolvedSpecialSlots.length} special/finals slot(s) need an explicit alternate schedule.`}>
                <div className="space-y-2">
                  {planning.unresolvedSpecialSlots.slice(0, 5).map((slot) => (
                    <div key={slot.id} className="flex flex-wrap items-center gap-2">
                      <span>{slot.label ?? slot.date}</span>
                      <button type="button" onClick={() => void handleResolveSpecialSlot(slot)} disabled={exceptionBusy} className="rounded-md border border-amber-300 bg-white px-2 py-1 text-xs font-medium text-amber-800 disabled:opacity-60">
                        Record alternate schedule
                      </button>
                    </div>
                  ))}
                  {planning.unresolvedSpecialSlots.length > 5 ? <span>+{planning.unresolvedSpecialSlots.length - 5} more</span> : null}
                </div>
              </GapNotice>
            ) : null}
            {planning.cancelledMeetings.length > 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                <span className="font-medium">{planning.cancelledMeetings.length} meeting(s) cancelled.</span>{" "}
                Each keeps its date and number. Place another meeting on the date to cover it.
              </div>
            ) : null}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Coverage health</h2>
          {coverageHealth ? (
            <dl className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs uppercase tracking-wide text-slate-500">Fully covered</dt>
                <dd className="mt-0.5 text-xl font-semibold text-slate-900">{coverageHealth.fullyCovered}</dd>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs uppercase tracking-wide text-slate-500">Partially covered</dt>
                <dd className="mt-0.5 text-xl font-semibold text-slate-900">{coverageHealth.partiallyCovered}</dd>
              </div>
              <div className={`rounded-xl p-3 ${coverageHealth.uncovered > 0 ? "bg-amber-50" : "bg-slate-50"}`}>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Uncovered</dt>
                <dd className={`mt-0.5 text-xl font-semibold ${coverageHealth.uncovered > 0 ? "text-amber-700" : "text-slate-900"}`}>
                  {coverageHealth.uncovered}
                </dd>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs uppercase tracking-wide text-slate-500">Total tracked</dt>
                <dd className="mt-0.5 text-xl font-semibold text-slate-900">{coverageHealth.totalTopics}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-4 text-sm text-slate-500">Coverage data not available.</p>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">Calendar exceptions</h2>
        <p className="mt-1 text-sm text-slate-600">Record Term-specific cancel, add, replace, or modify decisions without changing the institution calendar.</p>
        <p aria-live="polite" className="sr-only">{calendarAnnouncement}</p>
        {exceptionError ? <p className="mt-3 text-sm text-rose-700">{exceptionError}</p> : null}
        <div className="mt-4 space-y-2">
          {calendarExceptions.length === 0 ? <p className="text-sm text-slate-500">No Term calendar exceptions recorded.</p> : calendarExceptions.map((exception) => (
            <div key={exception.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-sm">
              <span><span className="font-medium capitalize text-slate-900">{exception.action}</span>{exception.label ? ` · ${exception.label}` : ""}{exception.targetDate ? ` · ${exception.targetDate}` : ""}{exception.reason ? ` · ${exception.reason}` : ""}</span>
              <span className="flex gap-2"><button type="button" onClick={() => beginEditingException(exception)} className="text-sky-700">Edit</button><button type="button" onClick={() => void handleDeleteCalendarException(exception.id)} disabled={exceptionBusy} className="text-rose-700 disabled:opacity-60">Delete</button></span>
            </div>
          ))}
        </div>
        <form className="mt-4 grid gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-2" onSubmit={(event) => void handleSaveCalendarException(event)}>
          <label className="text-sm text-slate-700">Action<select aria-label="Exception action" value={exceptionAction} onChange={(event) => setExceptionAction(event.target.value as TermCalendarExceptionAction)} className="mt-1 block w-full rounded-md border border-slate-300 p-2"><option value="cancel">Cancel</option><option value="add">Add</option><option value="replace">Replace</option><option value="modify">Modify</option></select></label>
          <label className="text-sm text-slate-700">Calendar slot<select aria-label="Exception calendar slot" value={exceptionCalendarSlotId} onChange={(event) => { setExceptionCalendarSlotId(event.target.value); const slot = calendarSlots.find((candidate) => candidate.id === event.target.value); if (slot) setExceptionTargetDate(slot.date); }} className="mt-1 block w-full rounded-md border border-slate-300 p-2"><option value="">Date-only target</option>{calendarSlots.map((slot) => <option key={slot.id} value={slot.id}>{slot.date} · {slot.label ?? formatSlotTypeLabel(slot.slotType)}</option>)}</select></label>
          <label className="text-sm text-slate-700">Target date<input aria-label="Exception target date" type="date" value={exceptionTargetDate} onChange={(event) => setExceptionTargetDate(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 p-2" /></label>
          <label className="text-sm text-slate-700">Label<input aria-label="Exception label" value={exceptionLabel} onChange={(event) => setExceptionLabel(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 p-2" /></label>
          <label className="text-sm text-slate-700">Reason<input aria-label="Exception reason" value={exceptionReason} onChange={(event) => setExceptionReason(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 p-2" /></label>
          <label className="text-sm text-slate-700">Activity type version ID (required for add)<input aria-label="Exception activity type version ID" value={exceptionActivityTypeVersionId} onChange={(event) => setExceptionActivityTypeVersionId(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 p-2" /></label>
          <label className="text-sm text-slate-700">Starts at (ISO date-time)<input aria-label="Exception starts at" value={exceptionStartsAt} onChange={(event) => setExceptionStartsAt(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 p-2" /></label>
          <label className="text-sm text-slate-700">Ends at (ISO date-time)<input aria-label="Exception ends at" value={exceptionEndsAt} onChange={(event) => setExceptionEndsAt(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 p-2" /></label>
          <div className="flex items-end gap-2"><button type="submit" disabled={exceptionBusy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{editingExceptionId ? "Save exception" : "Create exception"}</button>{editingExceptionId ? <button type="button" onClick={resetExceptionForm} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">Cancel edit</button> : null}</div>
        </form>
      </section>

      {calendarSlots.length > 0 ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Calendar timeline</h2>
              <p className="mt-1 text-sm text-slate-500">
                {classDays.length} class day{classDays.length === 1 ? "" : "s"} in this term
                {showAllCalendarRows
                  ? ` · showing all ${calendarTimeline.allRows.length} dated slots`
                  : ` · showing ${visibleCalendarRows.length} dates around today`}
              </p>
            </div>
            {(calendarTimeline.hiddenBeforeCount > 0 || calendarTimeline.hiddenAfterCount > 0) ? (
              <button
                type="button"
                aria-controls="term-calendar-timeline"
                aria-expanded={showAllCalendarRows}
                onClick={() => setShowAllCalendarRows((current) => !current)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {showAllCalendarRows ? "Show less" : "Show all"}
              </button>
            ) : null}
          </div>

          <div className="mt-4 rounded-2xl bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-900">Semester progress</p>
                <p className="mt-1 text-sm text-slate-600">{TODAY_SIGNAL_COPY[calendarTimeline.todaySignal]}</p>
              </div>
              <div className="min-w-[14rem] flex-1">
                <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wide text-slate-500">
                  <span>
                    {calendarTimeline.completedClassDays} of {calendarTimeline.totalClassDays} class days reached
                  </span>
                  <span>{calendarTimeline.progressPercent}%</span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-slate-200">
                  <div
                    className="h-2 rounded-full bg-sky-600 transition-[width]"
                    style={{ width: `${calendarTimeline.progressPercent}%` }}
                  />
                </div>
              </div>
            </div>
            {!showAllCalendarRows && (calendarTimeline.hiddenBeforeCount > 0 || calendarTimeline.hiddenAfterCount > 0) ? (
              <p className="mt-3 text-xs text-slate-500">
                {calendarTimeline.hiddenBeforeCount > 0 ? `${calendarTimeline.hiddenBeforeCount} earlier` : "No earlier"}
                {" · "}
                {calendarTimeline.hiddenAfterCount > 0 ? `${calendarTimeline.hiddenAfterCount} later` : "No later"} dates hidden.
              </p>
            ) : null}
          </div>

          <div id="term-calendar-timeline" className="mt-4 divide-y divide-slate-100">
            {visibleCalendarRows.map((row) => {
              const { slot, isClassDay, isToday, provenance } = row;
              const dayEntries = calendarModel.entriesByDate.get(slot.date) ?? [];
              const dayMeetings = dayEntries.filter((entry) => entry.kind === "meeting");
              const dayGaps = dayEntries.filter((entry) => entry.kind === "gap");
              const isGap = isClassDay && dayGaps.length > 0;

              return (
                <div
                  key={slot.id}
                  className={`flex items-start gap-4 py-3 ${
                    isToday ? "rounded-xl bg-sky-50 px-3" : ""
                  } ${isGap ? "bg-amber-50/70 px-3" : ""}`}
                >
                  <span className={`w-24 shrink-0 text-sm tabular-nums ${isGap ? "text-amber-700" : "text-slate-600"}`}>
                    {slot.date}
                  </span>
                  <span
                    className={`w-24 shrink-0 rounded-md px-1.5 py-0.5 text-center text-xs font-medium ${
                      slot.slotType === "class_day"
                        ? "bg-sky-50 text-sky-800"
                        : slot.slotType === "holiday"
                          ? "bg-rose-50 text-rose-700"
                          : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {formatSlotTypeLabel(slot.slotType)}
                  </span>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-start gap-2">
                      <span className={`rounded-full border px-2 py-1 text-xs font-medium ${provenance === "calendar_inherited" ? "border-sky-200 bg-sky-50 text-sky-800" : "border-violet-200 bg-violet-50 text-violet-800"}`}>
                        {provenance === "calendar_inherited" ? "Institution calendar" : "Term-specific"}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-1 text-xs font-medium ${capacityBadgeClass(slot.instructionalCapacity)}`}
                        aria-label={`Instructional capacity: ${formatInstructionalCapacityLabel(slot.instructionalCapacity)}`}
                      >
                        {formatInstructionalCapacityLabel(slot.instructionalCapacity)}
                      </span>
                      {isCapacityAdvisory(slot) ? (
                        <>
                          <span className="rounded-full border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700">
                            Capacity source: {formatCapacitySourceLabel(slot.capacitySource)}
                          </span>
                          {slot.capacityReason ? (
                            <span className="min-w-0 text-xs text-slate-500">{slot.capacityReason}</span>
                          ) : null}
                          {slot.source ? (
                            <span className="min-w-0 text-xs text-slate-500">Schedule source: {slot.source}</span>
                          ) : null}
                        </>
                      ) : null}
                    </div>

                    {dayMeetings.map((entry) => entry.kind === "meeting" ? (
                      <p key={entry.key} className="truncate text-sm font-medium text-slate-900">
                        {meetingSeriesLabel(entry)}: {entry.title}
                        {entry.state === "cancelled" ? <span className="ml-2 text-xs font-normal text-rose-600">cancelled</span> : null}
                      </p>
                    ) : null)}
                    {dayGaps.map((entry) => entry.kind === "gap" ? (
                      <p key={entry.key} className="text-xs font-medium text-amber-700">
                        Planning gap: no {entry.typeLabel.toLowerCase()} scheduled.
                      </p>
                    ) : null)}
                    {dayMeetings.length === 0 && dayGaps.length === 0 ? (
                      <p className="text-sm text-slate-400">{slot.label ?? (isClassDay ? "No meeting expected" : "—")}</p>
                    ) : null}
                  </div>
                  {isToday ? (
                    <span className="rounded-full bg-sky-100 px-2 py-1 text-xs font-medium text-sky-800">
                      Today
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {assessments.length > 0 ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Assessments</h2>
          <div className="mt-4 space-y-2">
            {assessments.map((assessment) => (
              <div key={assessment.id} className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    {assessment.code}: {assessment.title}
                  </p>
                  <p className="text-xs text-slate-500">
                    {assessment.assessmentType}
                    {assessment.dueDate ? ` · due ${assessment.dueDate}` : ""}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="term-step-modules" tabIndex={-1} className="scroll-mt-4 text-lg font-semibold text-slate-900">Planned vs. delivered learning modules</h2>
            <p className="mt-1 text-sm text-slate-600">
              {term.status === "active"
                ? "Active terms can record delivery changes as immutable revisions."
                : term.status === "closed"
                  ? "Closed terms show the delivered snapshot read-only."
                  : "Planned terms can still adopt course learning modules before delivery begins."}
            </p>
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
            <ActivityAdoptionPanel
              key={moduleWorkspaces.map((row) => `${row.termLearningModule.id}:${row.termLearningModule.learningModuleVersionId}`).join(",")}
              termId={term.id}
              selections={moduleWorkspaces.flatMap((row) => row.termLearningModule.learningModuleVersionId ? [{
                termLearningModuleId: row.termLearningModule.id,
                learningModuleVersionId: row.termLearningModule.learningModuleVersionId,
              }] : [])}
              onAdopted={loadWorkspace}
            />
          </div>
        ) : null}

        {courseLearningModules.length === 0 ? (
          <GapNotice title="No course learning modules exist yet.">
            Create them in the course workspace before adopting them into this term.
          </GapNotice>
        ) : null}

        {courseLearningModules.length > 0 && adoptableLearningModuleCount === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            All course learning modules are already adopted for this term.
          </div>
        ) : null}

        {moduleWorkspaces.length === 0 && courseLearningModules.length > 0 ? (
          <GapNotice title="No learning modules adopted for this term yet.">
            Adopt one or more course learning modules to start building the term plan.
          </GapNotice>
        ) : null}

        {moduleWorkspaces.length > 0 ? (
          <div className="space-y-5">
            {moduleWorkspaces.map((workspace) => {
              const isEditing = editingTermLearningModuleId === workspace.termLearningModule.id;
              const effectiveDeliveredVersion = workspace.deliveredVersion ?? workspace.plannedVersion;
              const moduleCurrentVersion =
                currentVersionsByLearningModuleId.get(workspace.termLearningModule.learningModuleId) ?? null;

              return (
                <article key={workspace.termLearningModule.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h3 className="text-xl font-semibold text-slate-900">{workspace.plannedVersion.title}</h3>
                      <p className="mt-1 text-sm text-slate-500">
                        Sequence {workspace.termLearningModule.sequence} · planned rev. {workspace.plannedVersion.revision}
                        {workspace.deliveredVersion
                          ? ` · delivered rev. ${workspace.deliveredVersion.revision}`
                          : " · no in-term revisions yet"}
                        {moduleCurrentVersion && moduleCurrentVersion.id !== workspace.plannedVersion.id
                          ? ` · course is now at rev. ${moduleCurrentVersion.revision}`
                          : ""}
                      </p>
                      {workspace.termLearningModule.notes ? (
                        <p className="mt-2 text-sm text-slate-600">{workspace.termLearningModule.notes}</p>
                      ) : null}
                    </div>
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

                  <div className="mt-5 grid gap-5 xl:grid-cols-2">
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

                    <div className="rounded-xl bg-slate-50 p-4">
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
                    </div>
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
    </div>
  );
}
