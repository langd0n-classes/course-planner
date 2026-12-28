"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { redesignApi } from "@/lib/redesign-api-client";
import { displayInstitutionName } from "@/lib/display-institution-name";
import type {
  AcademicCalendarDto,
  ActivityTypeDto,
  ActivityTypeVersionDto,
  Id,
  InstitutionDto,
  LearningModuleDto,
  LearningModuleVersionDto,
  TermDto,
  TopicVersionDto,
  UpsertLearningModuleVersionRequest,
} from "@/lib/redesign-contract";
import { planActivityMove, suggestTopicStableCode } from "@/lib/redesign-workspace";
import CreateTermPanel from "./CreateTermPanel";
import ActionNotice from "./ActionNotice";
import LifecycleBadge from "./LifecycleBadge";
import RevisionHistoryPanel from "./RevisionHistoryPanel";
import TopicBrowser from "./TopicBrowser";
import CourseEffortSettings from "./CourseEffortSettings";
import ActivityBoard from "./ActivityBoard";
import LearningModuleEditor from "./LearningModuleEditor";

type Props = {
  courseId: string;
  /** Activity to open on the board, e.g. from a link on a Topic page. */
  initialActivityId?: string;
};

type InstitutionFormState =
  | { open: false }
  | { open: true; name: string; shortName: string; submitting: boolean; error: string | null };

type CalendarFormState =
  | { open: false }
  | {
      open: true;
      institutionId: Id;
      name: string;
      academicYear: string;
      sourceUri: string;
      submitting: boolean;
      error: string | null;
    };

type LinkInstitutionState =
  | { open: false }
  | { open: true; selectedId: Id; submitting: boolean; error: string | null };

type CreateLmState =
  | { open: false }
  | {
      open: true;
      stableCode: string;
      title: string;
      description: string;
      objectives: string;
      submitting: boolean;
      error: string | null;
    };

type CreateTopicState =
  | { open: false }
  | {
      open: true;
      stableCode: string;
      title: string;
      category: string;
      codeOverridden: boolean;
      submitting: boolean;
      error: string | null;
    };

type CreateActivityTypeState =
  | { open: false }
  | {
      open: true;
      label: string;
      behaviorFamily: "meeting" | "coursework" | "assessment";
      description: string;
      submitting: boolean;
      error: string | null;
    };

/**
 * Meeting Activity Type versions the Course has enabled, including an older
 * version it is pinned to. A type with several enabled versions shows the
 * revision number so the instructor can tell them apart.
 */
export function meetingTypeOptions(
  activityTypes: ActivityTypeDto[],
  versionsByTypeId: Map<Id, ActivityTypeVersionDto[]>,
  enabledVersionIds: ReadonlySet<Id>,
) {
  return activityTypes.flatMap((activityType) => {
    if (activityType.behaviorFamily !== "meeting" || activityType.archivedAt) return [];
    const enabled = (versionsByTypeId.get(activityType.id) ?? [])
      .filter((version) => enabledVersionIds.has(version.id))
      .sort((left, right) => right.revision - left.revision);
    return enabled.map((version) => ({
      activityTypeVersionId: version.id,
      label: version.label,
      ...(enabled.length > 1
        ? { choiceLabel: `${version.label} (revision ${version.revision}${version.id === activityType.currentVersionId ? ", current" : ""})` }
        : {}),
    }));
  });
}

export default function CourseWorkspacePage({ courseId, initialActivityId }: Props) {
  const [showEffortSettings, setShowEffortSettings] = useState(false);
  const [showCreateTerm, setShowCreateTerm] = useState(false);
  const [courseEdit, setCourseEdit] = useState<{ title: string; number: string; description: string; saving: boolean; error?: string } | null>(null);
  const [effortSettingsRevision, setEffortSettingsRevision] = useState(0);
  const [showTopicBrowser, setShowTopicBrowser] = useState(false);
  // Focus waits for the disclosure to be open: a browser cannot focus inside a closed one.
  const [topicTitleFocusRequest, setTopicTitleFocusRequest] = useState(0);
  useEffect(() => {
    if (topicTitleFocusRequest > 0 && showTopicBrowser) document.getElementById("new-topic-title")?.focus();
  }, [topicTitleFocusRequest, showTopicBrowser]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [course, setCourse] = useState<Awaited<ReturnType<typeof redesignApi.getCourse>> | null>(null);
  const [allInstitutions, setAllInstitutions] = useState<InstitutionDto[]>([]);
  const [institutions, setInstitutions] = useState<InstitutionDto[]>([]);
  const [calendars, setCalendars] = useState<AcademicCalendarDto[]>([]);
  const [terms, setTerms] = useState<TermDto[]>([]);
  const [learningModules, setLearningModules] = useState<LearningModuleDto[]>([]);
  const [currentVersionsByLearningModuleId, setCurrentVersionsByLearningModuleId] = useState(
    new Map<Id, LearningModuleVersionDto | null>(),
  );
  const [versionsByLearningModuleId, setVersionsByLearningModuleId] = useState(
    new Map<Id, LearningModuleVersionDto[]>(),
  );
  const [topics, setTopics] = useState<Awaited<ReturnType<typeof redesignApi.listTopics>>>([]);
  const [currentVersionsByTopicId, setCurrentVersionsByTopicId] = useState(new Map<Id, TopicVersionDto | null>());
  const [topicVersionsById, setTopicVersionsById] = useState(new Map<Id, TopicVersionDto>());
  const [activityTypes, setActivityTypes] = useState<ActivityTypeDto[]>([]);
  const [enabledTypeVersionIds, setEnabledTypeVersionIds] = useState<Set<Id>>(new Set());
  const [activityTypeVersionsById, setActivityTypeVersionsById] = useState(
    new Map<Id, ActivityTypeVersionDto[]>(),
  );

  const createdInstitutionRef = useRef<{ id: Id; name: string; shortName: string | null } | null>(null);
  const [institutionForm, setInstitutionForm] = useState<InstitutionFormState>({ open: false });
  const [calendarForm, setCalendarForm] = useState<CalendarFormState>({ open: false });
  const [linkInstForm, setLinkInstForm] = useState<LinkInstitutionState>({ open: false });
  const [editingModuleId, setEditingModuleId] = useState<Id | null>(null);
  const [createLmState, setCreateLmState] = useState<CreateLmState>({ open: false });
  const [createTopicState, setCreateTopicState] = useState<CreateTopicState>({ open: false });
  const [createActivityTypeState, setCreateActivityTypeState] = useState<CreateActivityTypeState>({
    open: false,
  });

  async function loadWorkspace(showLoading = true) {
    if (showLoading) setLoading(true);
    setError(null);
    try {
      const [
        loadedCourse,
        loadedAllInstitutions,
        loadedInstitutions,
        loadedTerms,
        loadedLearningModules,
        loadedTopics,
        loadedActivityTypes,
        loadedEnabledTypeVersions,
      ] = await Promise.all([
        redesignApi.getCourse(courseId),
        redesignApi.listInstitutions(),
        redesignApi.listCourseInstitutions(courseId),
        redesignApi.listTerms(courseId),
        redesignApi.listLearningModules(courseId),
        redesignApi.listTopics(courseId),
        redesignApi.listActivityTypes(),
        redesignApi.listCourseActivityTypeVersions(courseId),
      ]);

      const [
        moduleDetails,
        moduleVersions,
        topicDetails,
        institutionCalendars,
        loadedActivityTypeVersions,
      ] = await Promise.all([
        Promise.all(loadedLearningModules.map((lm) => redesignApi.getLearningModule(lm.id))),
        Promise.all(loadedLearningModules.map((lm) => redesignApi.listLearningModuleVersions(lm.id))),
        Promise.all(loadedTopics.map((topic) => redesignApi.getTopic(topic.id))),
        Promise.all(loadedInstitutions.map((inst) => redesignApi.listAcademicCalendars(inst.id))),
        Promise.all(loadedActivityTypes.map((activityType) => redesignApi.listActivityTypeVersions(activityType.id))),
      ]);

      const nextCurrentLmVersions = new Map<Id, LearningModuleVersionDto | null>();
      for (const detail of moduleDetails) {
        nextCurrentLmVersions.set(detail.learningModule.id, detail.currentVersion);
      }

      const nextVersionsByLmId = new Map<Id, LearningModuleVersionDto[]>();
      for (const versions of moduleVersions) {
        if (versions[0]) nextVersionsByLmId.set(versions[0].learningModuleId, versions);
      }

      const nextCurrentTopicVersions = new Map<Id, TopicVersionDto | null>();
      const neededTopicVersionIds = new Set<Id>();
      const nextTopicVersionsById = new Map<Id, TopicVersionDto>();
      for (const detail of topicDetails) {
        nextCurrentTopicVersions.set(detail.topic.id, detail.currentVersion);
        if (detail.currentVersion) nextTopicVersionsById.set(detail.currentVersion.id, detail.currentVersion);
      }
      for (const versions of nextVersionsByLmId.values()) {
        for (const version of versions) {
          for (const topic of version.topics) {
            if (!nextTopicVersionsById.has(topic.topicVersionId)) neededTopicVersionIds.add(topic.topicVersionId);
          }
        }
      }

      const loadedTopicVersions = await Promise.all(
        [...neededTopicVersionIds].map((id) => redesignApi.getTopicVersion(id)),
      );
      for (const topicVersion of loadedTopicVersions) {
        nextTopicVersionsById.set(topicVersion.id, topicVersion);
      }

      const nextActivityTypeVersionsById = new Map<Id, ActivityTypeVersionDto[]>();
      for (let index = 0; index < loadedActivityTypes.length; index += 1) {
        nextActivityTypeVersionsById.set(
          loadedActivityTypes[index]!.id,
          loadedActivityTypeVersions[index] ?? [],
        );
      }

      setCourse(loadedCourse);
      setAllInstitutions(loadedAllInstitutions.filter((institution) => !institution.archivedAt));
      setInstitutions(loadedInstitutions);
      setCalendars(institutionCalendars.flat());
      setTerms(loadedTerms.filter((term) => !term.archivedAt).sort((left, right) => left.startDate.localeCompare(right.startDate)));
      setLearningModules(loadedLearningModules);
      setCurrentVersionsByLearningModuleId(nextCurrentLmVersions);
      setVersionsByLearningModuleId(nextVersionsByLmId);
      setTopics(loadedTopics);
      setCurrentVersionsByTopicId(nextCurrentTopicVersions);
      setTopicVersionsById(nextTopicVersionsById);
      setActivityTypes(loadedActivityTypes);
      setEnabledTypeVersionIds(new Set(loadedEnabledTypeVersions.map((row) => row.activityTypeVersionId)));
      setActivityTypeVersionsById(nextActivityTypeVersionsById);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load course workspace.");
    } finally {
      setLoading(false);
    }
  }

  const loadFromEffect = useEffectEvent(() => {
    if (window.location.hash === "#topics") setShowTopicBrowser(true);
    if (window.location.hash === "#new-activity-type") openActivityTypeForm();
    void loadWorkspace();
  });

  useEffect(() => {
    loadFromEffect();
  }, [courseId]);

  async function handleSaveLearningModule(input: UpsertLearningModuleVersionRequest) {
    if (!editingModuleId) return;
    await redesignApi.createLearningModuleVersion(editingModuleId, input);
    setEditingModuleId(null);
    await loadWorkspace();
  }

  async function handlePublishLearningModule(versionId: Id) {
    await redesignApi.publishLearningModuleVersion(versionId);
    await loadWorkspace(false);
  }

  async function handleRestoreVersion(learningModuleId: Id, versionId: Id) {
    await redesignApi.restoreLearningModuleVersion(
      learningModuleId,
      versionId,
      "Restored from course workspace revision history.",
    );
    await loadWorkspace();
  }

  async function handleMoveActivity(activityVersionId: Id, destination: Id | "unassigned" | "cross-cutting", activityIdsByVersionId?: Record<Id, Id>) {
    if (destination === "cross-cutting") {
      throw new Error("Choose the learning-module scope in the activity detail before making an activity cross-cutting.");
    }
    const steps = planActivityMove({
      learningModules,
      currentVersionsByLearningModuleId,
      activityVersionId,
      destinationLearningModuleId: destination === "unassigned" ? null : destination,
      activityIdsByVersionId,
    });
    try {
      // Sequential and destination-first (see planActivityMove): a failure part
      // way through can only leave the card visible in two columns, never in none.
      for (const step of steps) {
        const current = currentVersionsByLearningModuleId.get(step.learningModuleId);
        if (!current) continue;
        await redesignApi.createLearningModuleVersion(step.learningModuleId, {
          expectedCurrentVersionId: step.expectedCurrentVersionId,
          title: current.title,
          description: current.description,
          studentDescription: current.studentDescription,
          learningObjectives: current.learningObjectives,
          notes: current.notes,
          defaultSequence: current.defaultSequence,
          changeSummary: "Moved activity from the activity board.",
          activities: step.activities,
          publish: true,
        });
      }
    } catch (error) {
      // Resync the board with whatever committed before surfacing the failure.
      await loadWorkspace(false);
      throw error;
    }
    // Keep the board mounted so it can follow the card and restore focus.
    await loadWorkspace(false);
  }

  async function handleCreateInstitution(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!institutionForm.open) return;
    setInstitutionForm({ ...institutionForm, submitting: true, error: null });
    try {
      const shortName = institutionForm.shortName || null;
      // A retry after a failed link reuses the Institution the first attempt
      // created, so each submission makes at most one row.
      let institutionId = createdInstitutionRef.current?.id;
      if (!institutionId || createdInstitutionRef.current?.name !== institutionForm.name
        || createdInstitutionRef.current.shortName !== shortName) {
        const institution = await redesignApi.createInstitution({ name: institutionForm.name, shortName });
        institutionId = institution.id;
        createdInstitutionRef.current = { id: institution.id, name: institutionForm.name, shortName };
      }
      const currentIds = institutions.map((item) => item.id);
      await redesignApi.replaceCourseInstitutions(courseId, [...currentIds, institutionId]);
      createdInstitutionRef.current = null;
      setInstitutionForm({ open: false });
      await loadWorkspace();
    } catch (err) {
      setInstitutionForm({
        ...institutionForm,
        submitting: false,
        error: err instanceof Error ? err.message : "Failed to create institution.",
      });
    }
  }

  async function handleLinkInstitution(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!linkInstForm.open) return;
    setLinkInstForm({ ...linkInstForm, submitting: true, error: null });
    try {
      const currentIds = institutions.map((item) => item.id);
      await redesignApi.replaceCourseInstitutions(courseId, [...currentIds, linkInstForm.selectedId]);
      setLinkInstForm({ open: false });
      await loadWorkspace();
    } catch (err) {
      setLinkInstForm({
        ...linkInstForm,
        submitting: false,
        error: err instanceof Error ? err.message : "Failed to link institution.",
      });
    }
  }

  async function handleCreateCalendar(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!calendarForm.open) return;
    setCalendarForm({ ...calendarForm, submitting: true, error: null });
    try {
      await redesignApi.createAcademicCalendar({
        institutionId: calendarForm.institutionId,
        name: calendarForm.name,
        academicYear: calendarForm.academicYear,
        sourceUri: calendarForm.sourceUri || null,
      });
      setCalendarForm({ open: false });
      await loadWorkspace();
    } catch (err) {
      setCalendarForm({
        ...calendarForm,
        submitting: false,
        error: err instanceof Error ? err.message : "Failed to create academic calendar.",
      });
    }
  }

  async function handleCreateLm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createLmState.open) return;
    setCreateLmState({ ...createLmState, submitting: true, error: null });
    try {
      const objectives = createLmState.objectives
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      await redesignApi.createLearningModule(courseId, createLmState.stableCode, {
        title: createLmState.title,
        description: createLmState.description || null,
        learningObjectives: objectives,
      });
      setCreateLmState({ open: false });
      await loadWorkspace();
    } catch (err) {
      setCreateLmState({
        ...createLmState,
        submitting: false,
        error: err instanceof Error ? err.message : "Failed to create learning module.",
      });
    }
  }

  async function handleCreateTopic(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createTopicState.open) return;
    setCreateTopicState({ ...createTopicState, submitting: true, error: null });
    try {
      await redesignApi.createTopic(
        courseId,
        createTopicState.stableCode,
        {
          title: createTopicState.title,
          category: createTopicState.category || null,
        },
      );
      setCreateTopicState({ open: false });
      await loadWorkspace();
    } catch (err) {
      setCreateTopicState({
        ...createTopicState,
        submitting: false,
        error: err instanceof Error ? err.message : "Failed to create topic.",
      });
    }
  }

  async function handleCreateActivityType(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createActivityTypeState.open) return;
    setCreateActivityTypeState({ ...createActivityTypeState, submitting: true, error: null });
    try {
      await redesignApi.createActivityType({
        courseId,
        behaviorFamily: createActivityTypeState.behaviorFamily,
        version: {
          label: createActivityTypeState.label,
          description: createActivityTypeState.description || null,
          publish: true,
        },
      });
      setCreateActivityTypeState({ open: false });
      await loadWorkspace(false);
    } catch (err) {
      setCreateActivityTypeState({
        ...createActivityTypeState,
        submitting: false,
        error: err instanceof Error ? err.message : "Failed to create activity type.",
      });
    }
  }

  const activeTerms = terms.filter((term) => term.status === "active");
  const plannedTerms = terms.filter((term) => term.status === "planned");
  const closedTerms = terms.filter((term) => term.status === "closed");
  const unlinkedInstitutions = allInstitutions.filter(
    (institution) => !institutions.some((linkedInstitution) => linkedInstitution.id === institution.id),
  );
  const needsInstitution = institutions.length === 0;
  const needsCalendar = institutions.length > 0 && calendars.length === 0;

  function openInstitutionSetup() {
    if (linkInstForm.open || institutionForm.open) {
      document.getElementById(linkInstForm.open ? "link-institution-picker" : "new-institution-name")?.focus();
      return;
    }
    if (unlinkedInstitutions.length > 0) {
      setLinkInstForm({
        open: true,
        selectedId: unlinkedInstitutions[0]!.id,
        submitting: false,
        error: null,
      });
      return;
    }

    setInstitutionForm({ open: true, name: "", shortName: "", submitting: false, error: null });
  }

  function openCalendarSetup(institutionId = institutions[0]?.id) {
    if (!institutionId) return;
    if (calendarForm.open) {
      document.getElementById("new-calendar-name")?.focus();
      return;
    }
    setCalendarForm({
      open: true,
      institutionId,
      name: "",
      academicYear: "",
      sourceUri: "",
      submitting: false,
      error: null,
    });
  }

  function openCourseEdit() {
    if (!course) return;
    if (courseEdit) {
      document.getElementById("course-title-input")?.focus();
      return;
    }
    setCourseEdit({ title: course.title, number: course.number, description: course.description ?? "", saving: false });
  }

  async function saveCourseEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!course || !courseEdit || courseEdit.saving) return;
    const title = courseEdit.title.trim();
    const number = courseEdit.number.trim();
    if (!title || !number) return;
    setCourseEdit({ ...courseEdit, saving: true, error: undefined });
    try {
      setCourse(await redesignApi.updateCourse(courseId, {
        title, number, description: courseEdit.description.trim() || null,
        numberIsPlaceholder: course.numberIsPlaceholder && number === course.number,
        titleIsPlaceholder: course.titleIsPlaceholder && title === course.title,
      }));
      setCourseEdit(null);
    } catch (error) {
      setCourseEdit({ ...courseEdit, saving: false, error: error instanceof Error ? error.message : "Unable to save Course details." });
    }
  }

  function openModuleForm() {
    if (createLmState.open) document.getElementById("new-module-code")?.focus();
    else setCreateLmState({ open: true, stableCode: "", title: "", description: "", objectives: "", submitting: false, error: null });
  }

  function openTopicForm() {
    setShowTopicBrowser(true);
    if (createTopicState.open) setTopicTitleFocusRequest((request) => request + 1);
    else setCreateTopicState({ open: true, stableCode: "", title: "", category: "", codeOverridden: false, submitting: false, error: null });
  }

  function goToTopics() {
    setShowTopicBrowser(true);
    const browser = document.getElementById("topics");
    browser?.scrollIntoView?.();
    browser?.querySelector<HTMLElement>("summary")?.focus();
  }

  function openActivityTypeForm() {
    if (createActivityTypeState.open) document.getElementById("new-activity-type-label")?.focus();
    else setCreateActivityTypeState({ open: true, label: "", behaviorFamily: "meeting", description: "", submitting: false, error: null });
  }

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-32 rounded-3xl bg-slate-100" />
        <div className="h-64 rounded-2xl bg-slate-100" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6">
        <p className="text-sm font-medium text-rose-800">Failed to load course workspace</p>
        <p className="mt-1 text-sm text-rose-700">{error}</p>
        <button type="button" onClick={() => void loadWorkspace()} className="mt-4 rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-medium text-rose-800">
          Try again
        </button>
      </div>
    );
  }

  if (!course) {
    return <p className="text-sm text-rose-700">Course not found.</p>;
  }

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <Link href="/" className="text-sm font-medium text-sky-700 hover:text-sky-800">← Courses</Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="break-words text-3xl font-semibold tracking-tight text-slate-950">{course.number} · {course.title}</h1>
            {institutions.length > 0 ? <p className="mt-1 text-sm text-slate-600">
              {institutions.map((institution) => displayInstitutionName(institution.name)).join(", ")}
            </p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={openCourseEdit} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium">Edit course details</button>
            <button type="button" aria-expanded={showEffortSettings} aria-controls="course-effort-settings" onClick={() => setShowEffortSettings((current) => !current)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium">Student effort settings</button>
          </div>
        </div>
        <nav aria-label="Course shortcuts" className="mt-3 flex flex-wrap gap-2 text-sm font-medium">
          <a href="#activity-board" className="rounded-lg border border-slate-300 px-3 py-2 text-slate-800">Activity board</a>
          <button type="button" onClick={goToTopics} className="rounded-lg border border-slate-300 px-3 py-2">Go to Topics</button>
          <button type="button" onClick={openTopicForm} className="rounded-lg border border-slate-300 px-3 py-2">Add a Topic</button>
          <button type="button" onClick={openActivityTypeForm} className="rounded-lg border border-slate-300 px-3 py-2">Add an Activity type</button>
        </nav>
        <div className="mt-3 flex flex-wrap gap-2">
          {course.numberIsPlaceholder ? <ActionNotice action={{ label: "Placeholder number", onClick: openCourseEdit }} /> : null}
          {course.description ? <p className="max-w-prose text-sm text-slate-600">{course.description}</p>
            : <ActionNotice action={{ label: "No course description.", onClick: openCourseEdit }} />}
        </div>
        {courseEdit ? <form onSubmit={saveCourseEdit} className="mt-4 grid max-w-2xl gap-3 sm:grid-cols-2">
          <label className="text-sm">Course title
            <input id="course-title-input" ref={focusOnMount} required value={courseEdit.title} onChange={(event) => setCourseEdit({ ...courseEdit, title: event.target.value })} disabled={courseEdit.saving} className="mt-1 block w-full rounded-lg border border-slate-300 p-2" />
          </label>
          <label className="text-sm">Course number
            <input required value={courseEdit.number} onChange={(event) => setCourseEdit({ ...courseEdit, number: event.target.value })} disabled={courseEdit.saving} className="mt-1 block w-full rounded-lg border border-slate-300 p-2" />
          </label>
          <label className="text-sm sm:col-span-2">Course description
            <textarea rows={3} value={courseEdit.description} onChange={(event) => setCourseEdit({ ...courseEdit, description: event.target.value })} disabled={courseEdit.saving} className="mt-1 block w-full rounded-lg border border-slate-300 p-2" />
          </label>
          {courseEdit.error ? <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{courseEdit.error}</p> : null}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="submit" disabled={courseEdit.saving || !courseEdit.title.trim() || !courseEdit.number.trim()} className="rounded-lg bg-slate-900 px-3 py-2 text-sm text-white disabled:bg-slate-400">
              {courseEdit.saving ? "Saving…" : "Save course details"}
            </button>
            <button type="button" disabled={courseEdit.saving} onClick={() => setCourseEdit(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Cancel</button>
          </div>
        </form> : null}
      </section>
      {showEffortSettings ? <div id="course-effort-settings">
        <CourseEffortSettings courseId={course.id} onChanged={() => setEffortSettingsRevision((value) => value + 1)} />
      </div> : null}

      {needsInstitution ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
          <p className="text-sm font-medium text-amber-800">Next step</p>
          <h2 className="text-lg font-semibold text-slate-900">Link an institution</h2>
          <p className="mt-1 text-sm text-slate-600">
            Terms use dates from the institution’s academic calendar.
          </p>

          {unlinkedInstitutions.length > 0 ? (
            <div className="mt-5">
              {!linkInstForm.open ? (
                <button
                  type="button"
                  onClick={() =>
                    setLinkInstForm({
                      open: true,
                      selectedId: unlinkedInstitutions[0]!.id,
                      submitting: false,
                      error: null,
                    })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Link existing institution
                </button>
              ) : (
                <form onSubmit={handleLinkInstitution} className="mt-3 flex flex-wrap items-end gap-3">
                  <label className="text-sm text-slate-700">
                    <span className="mb-1 block font-medium">Institution</span>
                    <select
                      id="link-institution-picker"
                      ref={focusOnMount}
                      value={linkInstForm.selectedId}
                      onChange={(event) =>
                        setLinkInstForm({ ...linkInstForm, selectedId: event.target.value })
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                      disabled={linkInstForm.submitting}
                    >
                      {unlinkedInstitutions.map((institution) => (
                        <option key={institution.id} value={institution.id}>
                          {displayInstitutionName(institution.name)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {linkInstForm.error ? <p className="text-sm text-rose-700">{linkInstForm.error}</p> : null}
                  <button
                    type="submit"
                    disabled={linkInstForm.submitting}
                    className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:bg-slate-400"
                  >
                    {linkInstForm.submitting ? "Linking..." : "Link"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLinkInstForm({ open: false })}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                </form>
              )}
              <p className="mt-4 text-xs text-slate-500">Or create a new institution:</p>
            </div>
          ) : null}

          {!institutionForm.open ? (
            <button
              type="button"
              onClick={() =>
                setInstitutionForm({ open: true, name: "", shortName: "", submitting: false, error: null })
              }
              className={`${unlinkedInstitutions.length > 0 ? "mt-2" : "mt-5"} rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white`}
            >
              Create institution
            </button>
          ) : (
            <form onSubmit={handleCreateInstitution} className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="text-sm text-slate-700">
                <span className="mb-1 block font-medium">Institution name</span>
                <input
                  id="new-institution-name"
                  ref={focusOnMount}
                  value={institutionForm.name}
                  onChange={(event) =>
                    setInstitutionForm({ ...institutionForm, name: event.target.value })
                  }
                  placeholder="University of California, Berkeley"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  required
                  disabled={institutionForm.submitting}
                />
              </label>
              <label className="text-sm text-slate-700">
                <span className="mb-1 block font-medium">Short name (optional)</span>
                <input
                  value={institutionForm.shortName}
                  onChange={(event) =>
                    setInstitutionForm({ ...institutionForm, shortName: event.target.value })
                  }
                  placeholder="UC Berkeley"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  disabled={institutionForm.submitting}
                />
              </label>
              {institutionForm.error ? (
                <p className="col-span-full text-sm text-rose-700">{institutionForm.error}</p>
              ) : null}
              <div className="col-span-full flex gap-3">
                <button
                  type="submit"
                  disabled={institutionForm.submitting}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:bg-slate-400"
                >
                  {institutionForm.submitting ? "Creating..." : "Create and link"}
                </button>
                <button
                  type="button"
                  onClick={() => setInstitutionForm({ open: false })}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      ) : null}

      {needsCalendar || calendarForm.open ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
          <p className="text-sm font-medium text-amber-800">Next step</p>
          <h2 className="text-lg font-semibold text-slate-900">Add an academic calendar</h2>
          <p className="mt-1 text-sm text-slate-600">Term dates come from the institution’s academic calendar.</p>

          {!calendarForm.open ? (
            <button
              type="button"
              onClick={() => openCalendarSetup()}
              className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              Create academic calendar
            </button>
          ) : (
            <form onSubmit={handleCreateCalendar} className="mt-4 grid gap-4 sm:grid-cols-2">
              {institutions.length > 1 ? (
                <label className="text-sm text-slate-700">
                  <span className="mb-1 block font-medium">Institution</span>
                  <select
                    value={calendarForm.institutionId}
                    onChange={(event) =>
                      setCalendarForm({ ...calendarForm, institutionId: event.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    disabled={calendarForm.submitting}
                  >
                    {institutions.map((institution) => (
                      <option key={institution.id} value={institution.id}>
                        {displayInstitutionName(institution.name)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="text-sm text-slate-700">
                <span className="mb-1 block font-medium">Calendar name</span>
                <input
                  id="new-calendar-name"
                  ref={focusOnMount}
                  value={calendarForm.name}
                  onChange={(event) => setCalendarForm({ ...calendarForm, name: event.target.value })}
                  placeholder="AY 2026–27"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  required
                  disabled={calendarForm.submitting}
                />
              </label>
              <label className="text-sm text-slate-700">
                <span className="mb-1 block font-medium">Academic year</span>
                <input
                  value={calendarForm.academicYear}
                  onChange={(event) =>
                    setCalendarForm({ ...calendarForm, academicYear: event.target.value })
                  }
                  placeholder="2026-27"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  required
                  disabled={calendarForm.submitting}
                />
              </label>
              <label className="text-sm text-slate-700">
                <span className="mb-1 block font-medium">Source URL (optional)</span>
                <input
                  type="url"
                  value={calendarForm.sourceUri}
                  onChange={(event) => setCalendarForm({ ...calendarForm, sourceUri: event.target.value })}
                  placeholder="https://registrar.example.edu/calendar"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                  disabled={calendarForm.submitting}
                />
              </label>
              {calendarForm.error ? (
                <p className="col-span-full text-sm text-rose-700">{calendarForm.error}</p>
              ) : null}
              <div className="col-span-full flex gap-3">
                <button
                  type="submit"
                  disabled={calendarForm.submitting}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:bg-slate-400"
                >
                  {calendarForm.submitting ? "Creating..." : "Create calendar"}
                </button>
                <button
                  type="button"
                  onClick={() => setCalendarForm({ open: false })}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      ) : null}

      <section aria-labelledby="course-terms-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="course-terms-heading" className="text-lg font-semibold text-slate-900">Terms</h2>
          {terms.length > 0 && !needsInstitution && !needsCalendar ? <button type="button"
            aria-expanded={showCreateTerm} onClick={() => setShowCreateTerm((current) => !current)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium">
            {showCreateTerm ? "Close term form" : "Create term"}
          </button> : null}
        </div>
        {terms.length > 0 ? <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[...activeTerms, ...plannedTerms, ...closedTerms].map((term) => (
            <article key={term.id} className="min-w-0 rounded-xl border border-slate-200 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <Link href={`/terms/${term.id}`} className="font-medium text-sky-800 underline">{term.name}</Link>
                <LifecycleBadge status={term.status} />
              </div>
              <p className="mt-1 text-sm text-slate-600">{term.code} · {term.startDate} – {term.endDate}</p>
              {term.status === "planned" ? <div className="mt-2"><ActionNotice action={{
                label: "Planned term: activate when delivery begins.", href: `/terms/${term.id}`,
              }} /></div> : null}
            </article>
          ))}
        </div> : <div className="mt-3">
          {needsInstitution ? <ActionNotice title="No terms yet." action={{
            label: "Link an institution first, then create the first term.", onClick: openInstitutionSetup,
          }} /> : needsCalendar ? <ActionNotice title="No terms yet." action={{
            label: "Create an academic calendar first, then create the first term.", onClick: () => openCalendarSetup(),
          }} /> : <ActionNotice title="Next step" action={{
            label: showCreateTerm ? "Close term form" : "Create first term",
            onClick: () => setShowCreateTerm((current) => !current), expanded: showCreateTerm,
          }} />}
        </div>}
        {showCreateTerm && !needsInstitution && !needsCalendar ? <div className="mt-3">
          <CreateTermPanel
            courseId={courseId}
            institutions={institutions}
            calendars={calendars}
            earlierTerms={terms}
            meetingTypes={meetingTypeOptions(activityTypes, activityTypeVersionsById, enabledTypeVersionIds)}
            focusOnOpen
            onTermCreated={() => { setShowCreateTerm(false); void loadWorkspace(); }}
            onResolveMissingInstitution={openInstitutionSetup}
            onResolveMissingCalendar={openCalendarSetup}
            onAddMeetingType={openActivityTypeForm}
          />
        </div> : null}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Learning modules</h2>
            <p className="mt-1 text-sm text-slate-600">
              Learning Modules group and sequence activities. Edit a module to update its content and activity membership.
            </p>
          </div>
          {!createLmState.open ? (
            <button
              type="button"
              onClick={openModuleForm}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              New module
            </button>
          ) : null}
        </div>

        {createLmState.open ? (
          <form onSubmit={handleCreateLm} className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">Stable code</span>
              <input
                id="new-module-code"
                ref={focusOnMount}
                value={createLmState.stableCode}
                onChange={(event) =>
                  setCreateLmState({ ...createLmState, stableCode: event.target.value })
                }
                placeholder="lm-intro-ds"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                required
                disabled={createLmState.submitting}
              />
              <p className="mt-1 text-xs text-slate-500">Lowercase slug used in exports and cross-references.</p>
            </label>
            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">Title</span>
              <input
                value={createLmState.title}
                onChange={(event) => setCreateLmState({ ...createLmState, title: event.target.value })}
                placeholder="Introduction to Data Science"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                required
                disabled={createLmState.submitting}
              />
            </label>
            <label className="col-span-full text-sm text-slate-700">
              <span className="mb-1 block font-medium">Description (optional)</span>
              <textarea
                value={createLmState.description}
                onChange={(event) =>
                  setCreateLmState({ ...createLmState, description: event.target.value })
                }
                rows={2}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                disabled={createLmState.submitting}
              />
            </label>
            <label className="col-span-full text-sm text-slate-700">
              <span className="mb-1 block font-medium">Learning objectives (one per line, optional)</span>
              <textarea
                value={createLmState.objectives}
                onChange={(event) =>
                  setCreateLmState({ ...createLmState, objectives: event.target.value })
                }
                rows={3}
                placeholder={"Understand the data science lifecycle\nApply Python for exploratory analysis"}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                disabled={createLmState.submitting}
              />
            </label>
            {createLmState.error ? (
              <p className="col-span-full text-sm text-rose-700">{createLmState.error}</p>
            ) : null}
            <div className="col-span-full flex gap-3">
              <button
                type="submit"
                disabled={createLmState.submitting}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:bg-slate-400"
              >
                {createLmState.submitting ? "Creating..." : "Create module"}
              </button>
              <button
                type="button"
                onClick={() => setCreateLmState({ open: false })}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}

        {learningModules.length === 0 && !createLmState.open ? (
          <div className="mt-4">
            <ActionNotice title="No learning modules yet." action={{
              label: "Create a module to organize learning activities", onClick: openModuleForm,
            }} />
          </div>
        ) : null}

        {learningModules.length > 0 ? (
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <p className="text-sm text-slate-600 sm:col-span-2">
              Each revision is a saved version of a Learning Module. Compare earlier versions in Revision History.
            </p>
            {learningModules.map((learningModule) => {
              const version = currentVersionsByLearningModuleId.get(learningModule.id);
              return (
                <div key={learningModule.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setEditingModuleId(learningModule.id)}
                    disabled={!version}
                    aria-expanded={editingModuleId === learningModule.id}
                    className="text-left text-sm font-medium text-sky-800 underline disabled:text-slate-500"
                  >
                    {version?.title ?? learningModule.stableCode}
                  </button>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {learningModule.stableCode}
                    {version ? ` · revision ${version.revision}` : " · no version yet"}
                  </p>
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      {editingModuleId && currentVersionsByLearningModuleId.get(editingModuleId) ? (
        <LearningModuleEditor
          key={`${editingModuleId}:${currentVersionsByLearningModuleId.get(editingModuleId)!.id}`}
          courseId={courseId}
          stableCode={learningModules.find((module) => module.id === editingModuleId)!.stableCode}
          version={currentVersionsByLearningModuleId.get(editingModuleId)!}
          onSave={handleSaveLearningModule}
          onPublish={handlePublishLearningModule}
          onCancel={() => setEditingModuleId(null)}
        />
      ) : null}

      <ActivityBoard
        initialActivityId={initialActivityId}
        effortSettingsRevision={effortSettingsRevision}
        courseId={courseId}
        learningModules={learningModules}
        currentVersionsByLearningModuleId={currentVersionsByLearningModuleId}
        topics={topics}
        currentVersionsByTopicId={currentVersionsByTopicId}
        onMove={handleMoveActivity}
      />

      <details id="topics" open={showTopicBrowser} onToggle={(event) => setShowTopicBrowser(event.currentTarget.open)} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <summary className="cursor-pointer text-base font-semibold text-slate-900">Browse topics</summary>
        <div className="mt-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Topics</h2>
              <p className="mt-1 text-sm text-slate-600">
                Topics connect to activities through introduced, practiced, or assessed actions. Open a Topic page to edit its content and prerequisites.
              </p>
            </div>
            {!createTopicState.open ? (
              <button
                type="button"
                onClick={openTopicForm}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                New topic
              </button>
            ) : null}
          </div>

          {createTopicState.open ? (
            <form onSubmit={handleCreateTopic} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="mb-4 text-base font-semibold text-slate-900">New topic</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm text-slate-700">
                  <span className="mb-1 block font-medium">Topic title</span>
                  <input
                    id="new-topic-title"
                    ref={focusOnMount}
                    value={createTopicState.title}
                    onChange={(event) => {
                      const nextTitle = event.target.value;
                      setCreateTopicState({
                        ...createTopicState,
                        title: nextTitle,
                        stableCode: createTopicState.codeOverridden
                          ? createTopicState.stableCode
                          : suggestTopicStableCode(nextTitle),
                      });
                    }}
                    placeholder="Pandas basics"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    required
                    disabled={createTopicState.submitting}
                  />
                </label>
                <label className="text-sm text-slate-700">
                  <span className="mb-1 block font-medium">Topic code</span>
                  <input
                    value={createTopicState.stableCode}
                    onChange={(event) =>
                      setCreateTopicState({
                        ...createTopicState,
                        stableCode: event.target.value,
                        codeOverridden:
                          event.target.value !== "" &&
                          event.target.value !== suggestTopicStableCode(createTopicState.title),
                      })
                    }
                    onKeyDown={(event) => {
                      if (
                        event.key === "Tab" &&
                        !event.shiftKey &&
                        !createTopicState.codeOverridden &&
                        suggestTopicStableCode(createTopicState.title) &&
                        createTopicState.stableCode !== suggestTopicStableCode(createTopicState.title)
                      ) {
                        setCreateTopicState({
                          ...createTopicState,
                          stableCode: suggestTopicStableCode(createTopicState.title),
                        });
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    disabled={createTopicState.submitting}
                    aria-describedby="new-topic-code-suggestion"
                  />
                </label>
                <p id="new-topic-code-suggestion" className="text-xs text-slate-500 sm:col-span-2">
                  Suggested from the title. Press Tab to accept it and continue.
                </p>
                <label className="text-sm text-slate-700">
                  <span className="mb-1 block font-medium">Category (optional)</span>
                  <input
                    value={createTopicState.category}
                    onChange={(event) =>
                      setCreateTopicState({ ...createTopicState, category: event.target.value })
                    }
                    placeholder="tools / concepts / skills"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    disabled={createTopicState.submitting}
                  />
                </label>
              </div>
              {createTopicState.error ? (
                <p className="mt-3 text-sm text-rose-700">{createTopicState.error}</p>
              ) : null}
              <div className="mt-4 flex gap-3">
                <button
                  type="submit"
                  disabled={createTopicState.submitting}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:bg-slate-400"
                >
                  {createTopicState.submitting ? "Creating..." : "Create topic"}
                </button>
                <button
                  type="button"
                  onClick={() => setCreateTopicState({ open: false })}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : null}

          <TopicBrowser courseId={courseId} topics={topics} currentVersionsByTopicId={currentVersionsByTopicId} onCreateTopic={openTopicForm} />
        </div>
      </details>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Activity types</h2>
          </div>
          {!createActivityTypeState.open ? (
            <button
              type="button"
              onClick={openActivityTypeForm}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              New activity type
            </button>
          ) : null}
        </div>

        {createActivityTypeState.open ? (
          <form onSubmit={handleCreateActivityType} className="mt-4 grid gap-4 sm:grid-cols-3">
            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">Activity type label</span>
              <input
                id="new-activity-type-label"
                ref={focusOnMount}
                value={createActivityTypeState.label}
                onChange={(event) =>
                  setCreateActivityTypeState({ ...createActivityTypeState, label: event.target.value })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                required
                disabled={createActivityTypeState.submitting}
              />
            </label>
            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">Activity category</span>
              <select
                value={createActivityTypeState.behaviorFamily}
                onChange={(event) =>
                  setCreateActivityTypeState({
                    ...createActivityTypeState,
                    behaviorFamily: event.target.value as "meeting" | "coursework" | "assessment",
                  })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                disabled={createActivityTypeState.submitting}
              >
                <option value="meeting">meeting</option>
                <option value="coursework">coursework</option>
                <option value="assessment">assessment</option>
              </select>
            </label>
            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">Description (optional)</span>
              <input
                value={createActivityTypeState.description}
                onChange={(event) =>
                  setCreateActivityTypeState({
                    ...createActivityTypeState,
                    description: event.target.value,
                  })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                disabled={createActivityTypeState.submitting}
              />
            </label>
            {createActivityTypeState.error ? (
              <p className="sm:col-span-3 text-sm text-rose-700">{createActivityTypeState.error}</p>
            ) : null}
            <div className="sm:col-span-3 flex gap-3">
              <button
                type="submit"
                disabled={createActivityTypeState.submitting}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:bg-slate-400"
              >
                {createActivityTypeState.submitting ? "Creating..." : "Create activity type"}
              </button>
              <button
                type="button"
                onClick={() => setCreateActivityTypeState({ open: false })}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}

        {activityTypes.length === 0 ? (
          <div className="mt-4">
            <ActionNotice title="No activity types yet." action={{
              label: "Create an activity type", onClick: openActivityTypeForm,
            }} />
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Label</th>
                  <th className="px-3 py-2 font-medium">Activity category</th>
                  <th className="px-3 py-2 font-medium">Version</th>
                </tr>
              </thead>
              <tbody>
                {activityTypes.map((activityType) => {
                  const versions = activityTypeVersionsById.get(activityType.id) ?? [];
                  const currentVersion =
                    versions.find((version) => version.id === activityType.currentVersionId) ??
                    versions[0] ??
                    null;

                  return (
                    <tr key={activityType.id} className="border-b border-slate-100">
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {currentVersion?.label ?? "Untitled"}
                      </td>
                      <td className="px-3 py-2 text-slate-700">{activityType.behaviorFamily}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {currentVersion ? `Version ${currentVersion.revision}` : "No version"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <RevisionHistoryPanel
        learningModules={learningModules}
        currentVersionsByLearningModuleId={currentVersionsByLearningModuleId}
        versionsByLearningModuleId={versionsByLearningModuleId}
        topicVersionsById={topicVersionsById}
        onRestoreVersion={handleRestoreVersion}
      />
    </div>
  );
}

function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}
