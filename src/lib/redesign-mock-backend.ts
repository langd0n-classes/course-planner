import { effectiveRevision } from "./term-revision-rules";
import { resolveMeetingZone, type ZonePattern } from "./meeting-zone";
import { effectiveWeekdayMap } from "./term-calendar";
import type { ActivityDto, ActivityVersionDto, CreateActivityRequest, UpsertActivityVersionRequest, CourseEffortSizeDto, CourseEffortPartKindDto, CourseEffortSizeRequest, CourseEffortPartKindRequest, TermActivityDto, TermActivityRevisionDto, TermActivityRevisionPreviewRequest, TermActivityRevisionApplyRequest } from "./redesign-contract";
import { effectiveEffort, validateEffort } from "./effort";
import {
  normalizeActivityEffort,
  activityEffortDraft,
  keepEffortOverride,
} from "./effort";
// Lane C (Phase B, issue #24) works against the frozen Phase A.1 contract
// (`redesign-contract.ts`) while Lane A fills in the real handlers behind
// CANONICAL_ROUTES (currently all 501 stubs — see redesign-stub.ts). This
// in-memory mock stands in for that backend: it implements the same
// request/response shapes the real routes will return, seeded with
// realistic-looking data so the workspace UI can be designed and exercised
// end-to-end now. When Lane A ships, `redesign-api-client.ts` swaps its
// implementation for real `fetch()` calls without changing call sites.
//
// Design principle #8 (mock is a feature, not a placeholder): this mock
// enforces the same invariants the real service will (immutable versions,
// service-owned delivered pointer, compound Term/Course scoping) so the UI
// built against it doesn't silently assume an easier world than production.

import type {
  AcademicCalendarDto,
  ArtifactDto,
  AssessmentDto,
  CalendarSlotDto,
  CloneTermApplyResponse,
  CloneTermPreviewResponse,
  CoverageDto,
  CoverageHealthDto,
  CourseDto,
  CourseInstitutionDto,
  CreateDeliveredRevisionRequest,
  CreateDeliveredRevisionResponse,
  Id,
  InstitutionDto,
  LearningModuleDto,
  LearningModuleVersionDto,
  PlannedDeliveredDiffResponse,
  PlannedDeliveredTopicChange,
  SessionDto,
  TermDto,
  TermLearningModuleDto,
  TermLifecycleTransition,
  TermStatus,
  TopicDto,
  TopicPrerequisiteDto,
  TopicVersionDto,
  UpsertLearningModuleVersionRequest,
  UpsertTopicVersionRequest,
} from "./redesign-contract";

// ---------------------------------------------------------------------------
// id + clock helpers
// ---------------------------------------------------------------------------

let idCounter = 0;
function nextId(prefix: string): Id {
  idCounter += 1;
  return `${prefix}_${idCounter.toString(36)}`;
}

function now(): string {
  return new Date().toISOString();
}

export class MockNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MockNotFoundError";
  }
}

export class MockConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MockConflictError";
  }
}

// ---------------------------------------------------------------------------
// In-memory store
// ---------------------------------------------------------------------------

type Store = {
  effortSizes: Map<Id, CourseEffortSizeDto>;
  effortKinds: Map<Id, CourseEffortPartKindDto>;
  activities: Map<Id, ActivityDto>;
  activityVersions: Map<Id, ActivityVersionDto>;
  activityActions: Map<
    Id,
    import("./redesign-contract").ActivityVersionTopicActionWithSiblingsDto[]
  >;
  activityScopes: Map<
    Id,
    import("./redesign-contract").ActivityVersionLearningModuleScopeDto[]
  >;
  termActivities: Map<Id, TermActivityDto>;
  termActivityRevisions: Map<Id, TermActivityRevisionDto>;
  institutions: Map<Id, InstitutionDto>;
  academicCalendars: Map<Id, AcademicCalendarDto>;
  courses: Map<Id, CourseDto>;
  courseInstitutions: CourseInstitutionDto[];
  learningModules: Map<Id, LearningModuleDto>;
  learningModuleVersions: Map<Id, LearningModuleVersionDto>;
  topics: Map<Id, TopicDto>;
  topicVersions: Map<Id, TopicVersionDto>;
  topicPrerequisites: TopicPrerequisiteDto[];
  terms: Map<Id, TermDto>;
  calendarSlots: Map<Id, CalendarSlotDto>;
  termLearningModules: Map<Id, TermLearningModuleDto>;
  sessions: Map<Id, SessionDto>;
  coverages: Map<Id, CoverageDto>;
  assessments: Map<Id, AssessmentDto>;
  artifacts: Map<Id, ArtifactDto>;
};

function emptyStore(): Store {
  return {
    activityActions: new Map(),
    activityScopes: new Map(),
    effortSizes: new Map(),
    effortKinds: new Map(),
    activities: new Map(),
    activityVersions: new Map(),
    termActivities: new Map(),
    termActivityRevisions: new Map(),
    institutions: new Map(),
    academicCalendars: new Map(),
    courses: new Map(),
    courseInstitutions: [],
    learningModules: new Map(),
    learningModuleVersions: new Map(),
    topics: new Map(),
    topicVersions: new Map(),
    topicPrerequisites: [],
    terms: new Map(),
    calendarSlots: new Map(),
    termLearningModules: new Map(),
    sessions: new Map(),
    coverages: new Map(),
    assessments: new Map(),
    artifacts: new Map(),
  };
}

export const INSTRUCTOR_ID: Id = "instr_demo";

let store = emptyStore();

export function resetMockBackend(): void {
  idCounter = 0;
  store = emptyStore();
  seed();
}

// ---------------------------------------------------------------------------
// Seed data — a realistic two-institution, two-course demo scenario
// ---------------------------------------------------------------------------

function seed(): void {
  const berkeley: InstitutionDto = {
    id: nextId("inst"),
    name: "UC Berkeley",
    shortName: "Berkeley",
    canonicalUri: "https://berkeley.edu",
    archivedAt: null,
  };
  const extension: InstitutionDto = {
    id: nextId("inst"),
    name: "Berkeley Extension",
    shortName: "Extension",
    canonicalUri: null,
    archivedAt: null,
  };
  store.institutions.set(berkeley.id, berkeley);
  store.institutions.set(extension.id, extension);

  const cal2026: AcademicCalendarDto = {
    id: nextId("cal"),
    institutionId: berkeley.id,
    name: "2026-27 Academic Calendar",
    academicYear: "2026-27",
    version: 1,
    sourceUri: null,
    publishedAt: now(),
    archivedAt: null,
  };
  const cal2025: AcademicCalendarDto = {
    id: nextId("cal"),
    institutionId: berkeley.id,
    name: "2025-26 Academic Calendar",
    academicYear: "2025-26",
    version: 1,
    sourceUri: null,
    publishedAt: now(),
    archivedAt: null,
  };
  store.academicCalendars.set(cal2026.id, cal2026);
  store.academicCalendars.set(cal2025.id, cal2025);

  // Course 1: Data 100-style course, fully built out.
  const ds100 = createCourseInternal({
    instructorId: INSTRUCTOR_ID,
    title: "Principles and Techniques of Data Science",
    number: "DATA 100",
    description: "Core data science methods course.",
    institutionIds: [berkeley.id],
  });

  const probLm = createLearningModuleInternal(ds100.id, "PROB", {
    title: "Probability Foundations",
    description: "Core probability concepts underpinning inference.",
    learningObjectives: ["Reason about random variables", "Apply expectation and variance"],
    topics: [],
    publish: true,
  });

  const t1 = createTopicInternal(ds100.id, "PROB1", {
    title: "Probability 1: Sample spaces & events",
    category: "Probability",
    description: "Foundational vocabulary.",
    publish: true,
  });
  const t2 = createTopicInternal(ds100.id, "PROB2", {
    title: "Probability 2: Random variables",
    category: "Probability",
    description: "Discrete and continuous random variables.",
    publish: true,
  });
  const t3 = createTopicInternal(ds100.id, "PROB3", {
    title: "Probability 3: Expectation & variance",
    category: "Probability",
    description: "Linearity of expectation, variance identities.",
    publish: true,
  });
  createTopicInternal(ds100.id, "SQL1", {
    title: "SQL 1: Selecting & filtering",
    category: "Data Wrangling",
    description: "Unassigned — not yet placed into a module.",
    publish: true,
  });

  replaceTopicPrerequisitesInternal(t2.topic.id, [t1.topic.id]);
  replaceTopicPrerequisitesInternal(t3.topic.id, [t2.topic.id]);

  // Attach PROB2/PROB3 into the module's current version's topic list.
  upsertLearningModuleVersionInternal(probLm.learningModule.id, {
    expectedCurrentVersionId: probLm.currentVersion.id,
    title: probLm.currentVersion.title,
    description: probLm.currentVersion.description,
    learningObjectives: probLm.currentVersion.learningObjectives,
    topics: [
      { topicVersionId: t2.currentVersion!.id, sequence: 1 },
      { topicVersionId: t3.currentVersion!.id, sequence: 2 },
    ],
    changeSummary: "Add Probability 2 and 3 to the module.",
    publish: true,
  });

  // An empty learning module (no topics yet) — Chunk 7 acceptance.
  createLearningModuleInternal(ds100.id, "WRANGLE", {
    title: "Data Wrangling",
    description: "Working module shell, topics not yet placed.",
    topics: [],
    publish: true,
  });

  // Spring term: active, planned + in-flight delivered divergence.
  const spring = createTermInternal({
    courseId: ds100.id,
    institutionId: berkeley.id,
    academicCalendarId: cal2026.id,
    code: "SP26",
    name: "Spring 2026",
    startDate: "2026-01-20",
    endDate: "2026-05-08",
    meetingPattern: { days: ["Tue", "Thu"] },
  });
  transitionTermInternal(spring.id, "activate", "planned");

  const probVersion = store.learningModuleVersions.get(
    store.learningModules.get(probLm.learningModule.id)!.currentVersionId!,
  )!;
  const tlm = adoptTermLearningModuleInternal(spring.id, {
    learningModuleId: probLm.learningModule.id,
    learningModuleVersionId: probVersion.id,
    sequence: 1,
    notes: "Planned as the opening unit.",
  });

  seedSession(spring.id, tlm.id, 1, "lecture", "L01", "Sample spaces & events", "2026-01-20");
  seedSession(spring.id, tlm.id, 2, "lecture", "L02", "Random variables", "2026-01-22");
  const gapDay = seedSession(spring.id, tlm.id, 3, "lecture", "L03", "Expectation & variance", null);
  void gapDay;

  addCalendarSlot(spring.id, "2026-01-20", "class_day");
  addCalendarSlot(spring.id, "2026-01-22", "class_day");
  addCalendarSlot(spring.id, "2026-01-27", "class_day");
  addCalendarSlot(spring.id, "2026-02-16", "holiday", "Presidents' Day");

  // Fall term (closed / historical) with a delivered divergence from plan.
  const fall = createTermInternal({
    courseId: ds100.id,
    institutionId: berkeley.id,
    academicCalendarId: cal2025.id,
    code: "FA25",
    name: "Fall 2025",
    startDate: "2025-08-25",
    endDate: "2025-12-12",
    meetingPattern: { days: ["Tue", "Thu"] },
  });
  transitionTermInternal(fall.id, "activate", "planned");
  const fallTlm = adoptTermLearningModuleInternal(fall.id, {
    learningModuleId: probLm.learningModule.id,
    learningModuleVersionId: probVersion.id,
    sequence: 1,
    notes: "Opening unit, as planned in summer prep.",
  });
  // Simulate an in-term amendment: split "Random variables" content, which
  // advances the delivered pointer to a new revision.
  createDeliveredRevisionInternal(fallTlm.id, {
    expectedDeliveredLearningModuleVersionId: null,
    title: probVersion.title,
    description: probVersion.description,
    learningObjectives: [...probVersion.learningObjectives, "Distinguish discrete vs. continuous RVs explicitly"],
    topics: probVersion.topics,
    changeSummary: "Added an explicit discrete-vs-continuous learning objective after students struggled in week 2.",
  });
  transitionTermInternal(fall.id, "close", "active");
  seedMockEffort(ds100.id, spring.id);

  // Course 2: a brand-new course with no learning modules or terms yet —
  // exercises the "course exists with nothing built out" empty state.
  createCourseInternal({
    instructorId: INSTRUCTOR_ID,
    title: "Intro to Statistical Computing",
    number: "1XX",
    numberIsPlaceholder: true,
    description: null,
    institutionIds: [extension.id],
  });
}

function seedSession(
  termId: Id,
  termLearningModuleId: Id | null,
  sequence: number,
  sessionType: "lecture" | "lab",
  code: string,
  title: string,
  date: string | null,
): SessionDto {
  const session: SessionDto = {
    id: nextId("sess"),
    termId,
    termLearningModuleId,
    calendarSlotId: null,
    sequence,
    sessionType,
    code,
    title,
    date,
    scheduleOverrideLabel: null,
    description: null,
    format: null,
    notes: null,
    status: "scheduled",
    instructionalMode: "standard",
    canceledAt: null,
    canceledReason: null,
    archivedAt: null,
  };
  store.sessions.set(session.id, session);
  return session;
}

function addCalendarSlot(
  termId: Id,
  date: string,
  slotType: CalendarSlotDto["slotType"],
  label: string | null = null,
): CalendarSlotDto {
  const slot: CalendarSlotDto = {
    id: nextId("slot"),
    termId,
    academicCalendarEventId: null,
    date,
    slotType,
    label,
    source: "baseline",
    instructionalCapacity: "normal",
    capacitySource: "baseline",
    capacityReason: null,
  };
  store.calendarSlots.set(slot.id, slot);
  return slot;
}

// ---------------------------------------------------------------------------
// Institutions / academic calendars
// ---------------------------------------------------------------------------

export function listInstitutions(): InstitutionDto[] {
  return [...store.institutions.values()].filter((i) => !i.archivedAt);
}

export function listAcademicCalendars(institutionId?: Id): AcademicCalendarDto[] {
  return [...store.academicCalendars.values()].filter(
    (c) => !c.archivedAt && (!institutionId || c.institutionId === institutionId),
  );
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

function createCourseInternal(input: {
  instructorId: Id;
  title: string;
  titleIsPlaceholder?: boolean;
  number: string;
  numberIsPlaceholder?: boolean;
  description?: string | null;
  institutionIds?: Id[];
}): CourseDto {
  const course: CourseDto = {
    id: nextId("course"),
    instructorId: input.instructorId,
    shortId: nextId("c").toUpperCase(),
    title: input.title,
    titleIsPlaceholder: input.titleIsPlaceholder ?? false,
    number: input.number,
    numberIsPlaceholder: input.numberIsPlaceholder ?? false,
    description: input.description ?? null,
    archivedAt: null,
  };
  store.courses.set(course.id, course);
  for (const institutionId of input.institutionIds ?? []) {
    store.courseInstitutions.push({ courseId: course.id, institutionId });
  }
  return course;
}

export function listCourses(): CourseDto[] {
  return [...store.courses.values()].filter((c) => !c.archivedAt);
}

export function getCourse(id: Id): CourseDto {
  const course = store.courses.get(id);
  if (!course) throw new MockNotFoundError(`Course ${id} not found`);
  return course;
}

export function createCourse(input: {
  instructorId: Id;
  title: string;
  titleIsPlaceholder?: boolean;
  number: string;
  numberIsPlaceholder?: boolean;
  description?: string | null;
  institutionIds?: Id[];
}): CourseDto {
  return createCourseInternal(input);
}

export function updateCourse(
  id: Id,
  patch: Partial<Pick<CourseDto, "title" | "titleIsPlaceholder" | "number" | "numberIsPlaceholder" | "description" | "archivedAt">>,
): CourseDto {
  const course = getCourse(id);
  const updated = { ...course, ...patch };
  store.courses.set(id, updated);
  return updated;
}

export function listCourseInstitutions(courseId: Id): InstitutionDto[] {
  const ids = store.courseInstitutions.filter((ci) => ci.courseId === courseId).map((ci) => ci.institutionId);
  return ids.map((id) => store.institutions.get(id)!).filter(Boolean);
}

export function replaceCourseInstitutions(courseId: Id, institutionIds: Id[]): CourseInstitutionDto[] {
  store.courseInstitutions = store.courseInstitutions.filter((ci) => ci.courseId !== courseId);
  const rows = institutionIds.map((institutionId) => ({ courseId, institutionId }));
  store.courseInstitutions.push(...rows);
  return rows;
}

// ---------------------------------------------------------------------------
// Learning modules + versions
// ---------------------------------------------------------------------------

function createLearningModuleInternal(
  courseId: Id,
  stableCode: string,
  version: UpsertLearningModuleVersionRequest,
): { learningModule: LearningModuleDto; currentVersion: LearningModuleVersionDto } {
  const learningModule: LearningModuleDto = {
    id: nextId("lm"),
    courseId,
    stableCode,
    currentVersionId: null,
    archivedAt: null,
  };
  store.learningModules.set(learningModule.id, learningModule);
  const currentVersion = createLearningModuleVersionInternal(learningModule.id, version);
  if (version.publish) {
    learningModule.currentVersionId = currentVersion.id;
  }
  return { learningModule, currentVersion };
}

function createLearningModuleVersionInternal(
  learningModuleId: Id,
  version: UpsertLearningModuleVersionRequest,
): LearningModuleVersionDto {
  const priorVersions = [...store.learningModuleVersions.values()].filter(
    (v) => v.learningModuleId === learningModuleId,
  );
  const revision = priorVersions.length + 1;
  const dto: LearningModuleVersionDto = {
    id: nextId("lmv"),
    learningModuleId,
    revision,
    title: version.title,
    description: version.description ?? null,
    studentDescription: version.studentDescription ?? null,
    learningObjectives: version.learningObjectives ?? [],
    notes: version.notes ?? null,
    defaultSequence: version.defaultSequence ?? null,
    changeSummary: version.changeSummary ?? null,
    publishedAt: version.publish ? now() : null,
    topics: version.topics ?? [],
  };
  store.learningModuleVersions.set(dto.id, dto);
  return dto;
}

function upsertLearningModuleVersionInternal(
  learningModuleId: Id,
  version: UpsertLearningModuleVersionRequest,
): LearningModuleVersionDto {
  const learningModule = store.learningModules.get(learningModuleId);
  if (!learningModule) throw new MockNotFoundError(`LearningModule ${learningModuleId} not found`);
  if (version.expectedCurrentVersionId !== undefined && version.expectedCurrentVersionId !== learningModule.currentVersionId) {
    throw new MockConflictError(
      "Learning module was updated by someone else — refresh before saving (optimistic concurrency check failed).",
    );
  }
  const newVersion = createLearningModuleVersionInternal(learningModuleId, version);
  if (version.publish) {
    learningModule.currentVersionId = newVersion.id;
    store.learningModules.set(learningModuleId, learningModule);
  }
  return newVersion;
}

export function listLearningModules(courseId: Id): LearningModuleDto[] {
  return [...store.learningModules.values()].filter((lm) => lm.courseId === courseId && !lm.archivedAt);
}

export function getLearningModule(id: Id): { learningModule: LearningModuleDto; currentVersion: LearningModuleVersionDto | null } {
  const learningModule = store.learningModules.get(id);
  if (!learningModule) throw new MockNotFoundError(`LearningModule ${id} not found`);
  const currentVersion = learningModule.currentVersionId
    ? (store.learningModuleVersions.get(learningModule.currentVersionId) ?? null)
    : null;
  return { learningModule, currentVersion };
}

export function listLearningModuleVersions(learningModuleId: Id): LearningModuleVersionDto[] {
  return [...store.learningModuleVersions.values()]
    .filter((v) => v.learningModuleId === learningModuleId)
    .sort((a, b) => a.revision - b.revision);
}

export function createLearningModule(
  courseId: Id,
  stableCode: string,
  version: UpsertLearningModuleVersionRequest,
): { learningModule: LearningModuleDto; currentVersion: LearningModuleVersionDto } {
  return createLearningModuleInternal(courseId, stableCode, version);
}

export function createLearningModuleVersion(
  learningModuleId: Id,
  version: UpsertLearningModuleVersionRequest,
): LearningModuleVersionDto {
  return upsertLearningModuleVersionInternal(learningModuleId, version);
}

/** Restore-as-new-revision: copy an older version's content into a fresh, published revision. */
export function restoreLearningModuleVersion(learningModuleId: Id, versionId: Id, changeSummary?: string): LearningModuleVersionDto {
  const source = store.learningModuleVersions.get(versionId);
  if (!source || source.learningModuleId !== learningModuleId) {
    throw new MockNotFoundError(`Version ${versionId} not found on module ${learningModuleId}`);
  }
  return upsertLearningModuleVersionInternal(learningModuleId, {
    title: source.title,
    description: source.description,
    studentDescription: source.studentDescription,
    learningObjectives: source.learningObjectives,
    notes: source.notes,
    defaultSequence: source.defaultSequence,
    topics: source.topics,
    changeSummary: changeSummary ?? `Restored from revision ${source.revision}.`,
    publish: true,
  });
}

// ---------------------------------------------------------------------------
// Topics + versions + prerequisites
// ---------------------------------------------------------------------------

function createTopicInternal(
  courseId: Id,
  stableCode: string,
  version: UpsertTopicVersionRequest,
): { topic: TopicDto; currentVersion: TopicVersionDto | null } {
  const topic: TopicDto = {
    id: nextId("topic"),
    courseId,
    stableCode,
    currentVersionId: null,
    archivedAt: null,
  };
  store.topics.set(topic.id, topic);
  const currentVersion = createTopicVersionInternal(topic.id, version);
  if (version.publish) topic.currentVersionId = currentVersion.id;
  return { topic, currentVersion: version.publish ? currentVersion : null };
}

function createTopicVersionInternal(topicId: Id, version: UpsertTopicVersionRequest): TopicVersionDto {
  const priorVersions = [...store.topicVersions.values()].filter((v) => v.topicId === topicId);
  const dto: TopicVersionDto = {
    id: nextId("tv"),
    topicId,
    revision: priorVersions.length + 1,
    title: version.title,
    category: version.category ?? null,
    description: version.description ?? null,
    changeSummary: version.changeSummary ?? null,
    publishedAt: version.publish ? now() : null,
  };
  store.topicVersions.set(dto.id, dto);
  return dto;
}

export function listTopics(courseId: Id): TopicDto[] {
  return [...store.topics.values()].filter((t) => t.courseId === courseId && !t.archivedAt);
}

export function getTopic(id: Id): { topic: TopicDto; currentVersion: TopicVersionDto | null } {
  const topic = store.topics.get(id);
  if (!topic) throw new MockNotFoundError(`Topic ${id} not found`);
  const currentVersion = topic.currentVersionId ? (store.topicVersions.get(topic.currentVersionId) ?? null) : null;
  return { topic, currentVersion };
}

export function getTopicVersion(id: Id): TopicVersionDto {
  const version = store.topicVersions.get(id);
  if (!version) throw new MockNotFoundError(`TopicVersion ${id} not found`);
  return version;
}

export function listTopicVersions(topicId: Id): TopicVersionDto[] {
  return [...store.topicVersions.values()].filter((v) => v.topicId === topicId).sort((a, b) => a.revision - b.revision);
}

export function createTopic(
  courseId: Id,
  stableCode: string,
  version: UpsertTopicVersionRequest,
): { topic: TopicDto; currentVersion: TopicVersionDto | null } {
  return createTopicInternal(courseId, stableCode, version);
}

export function createTopicVersion(topicId: Id, version: UpsertTopicVersionRequest): TopicVersionDto {
  const topic = store.topics.get(topicId);
  if (!topic) throw new MockNotFoundError(`Topic ${topicId} not found`);
  const newVersion = createTopicVersionInternal(topicId, version);
  if (version.publish) {
    topic.currentVersionId = newVersion.id;
    store.topics.set(topicId, topic);
  }
  return newVersion;
}

export function listTopicPrerequisites(courseId: Id): TopicPrerequisiteDto[] {
  const topicIds = new Set(listTopics(courseId).map((t) => t.id));
  return store.topicPrerequisites.filter((p) => topicIds.has(p.topicId));
}

function replaceTopicPrerequisitesInternal(topicId: Id, prerequisiteTopicIds: Id[]): TopicPrerequisiteDto[] {
  store.topicPrerequisites = store.topicPrerequisites.filter((p) => p.topicId !== topicId);
  const rows = prerequisiteTopicIds.map((prerequisiteTopicId) => ({ topicId, prerequisiteTopicId }));
  store.topicPrerequisites.push(...rows);
  return rows;
}

export function replaceTopicPrerequisites(topicId: Id, prerequisiteTopicIds: Id[]): TopicPrerequisiteDto[] {
  if (prerequisiteTopicIds.includes(topicId)) {
    throw new MockConflictError("A topic cannot be its own prerequisite.");
  }
  if (wouldCreateCycle(topicId, prerequisiteTopicIds)) {
    throw new MockConflictError("That prerequisite would create a cycle in the topic progression.");
  }
  return replaceTopicPrerequisitesInternal(topicId, prerequisiteTopicIds);
}

function wouldCreateCycle(topicId: Id, newPrereqs: Id[]): boolean {
  const adjacency = new Map<Id, Id[]>();
  for (const p of store.topicPrerequisites) {
    if (p.topicId === topicId) continue;
    adjacency.set(p.topicId, [...(adjacency.get(p.topicId) ?? []), p.prerequisiteTopicId]);
  }
  adjacency.set(topicId, newPrereqs);

  const visited = new Set<Id>();
  const stack = new Set<Id>();
  function visit(node: Id): boolean {
    if (stack.has(node)) return true;
    if (visited.has(node)) return false;
    visited.add(node);
    stack.add(node);
    for (const next of adjacency.get(node) ?? []) {
      if (visit(next)) return true;
    }
    stack.delete(node);
    return false;
  }
  return visit(topicId);
}

// ---------------------------------------------------------------------------
// Terms
// ---------------------------------------------------------------------------

function createTermInternal(input: {
  courseId: Id;
  institutionId: Id;
  academicCalendarId: Id;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  meetingPattern?: unknown;
}): TermDto {
  const term: TermDto = {
    id: nextId("term"),
    courseId: input.courseId,
    institutionId: input.institutionId,
    academicCalendarId: input.academicCalendarId,
    code: input.code,
    name: input.name,
    startDate: input.startDate,
    endDate: input.endDate,
    meetingPattern: input.meetingPattern ?? null,
    status: "planned",
    closedAt: null,
    clonedFromId: null,
    archivedAt: null,
  };
  store.terms.set(term.id, term);
  return term;
}

export function listTerms(courseId?: Id): TermDto[] {
  return [...store.terms.values()].filter((t) => !t.archivedAt && (!courseId || t.courseId === courseId));
}

export function getTerm(id: Id): TermDto {
  const term = store.terms.get(id);
  if (!term) throw new MockNotFoundError(`Term ${id} not found`);
  return term;
}

export function createTerm(input: {
  courseId: Id;
  institutionId: Id;
  academicCalendarId: Id;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  meetingPattern?: unknown;
}): TermDto {
  return createTermInternal(input);
}

export function updateTerm(
  id: Id,
  patch: Partial<Pick<TermDto, "code" | "name" | "startDate" | "endDate" | "meetingPattern" | "academicCalendarId">>,
): TermDto {
  const term = getTerm(id);
  if (term.status === "closed") {
    throw new MockConflictError("Term is closed and read-only. Reopen it before editing.");
  }
  const updated = { ...term, ...patch };
  store.terms.set(id, updated);
  return updated;
}

const TERM_TRANSITIONS: Record<TermStatus, Partial<Record<TermLifecycleTransition, TermStatus>>> = {
  planned: { activate: "active" },
  active: { close: "closed" },
  closed: { reopen: "active" },
};

function transitionTermInternal(
  id: Id,
  transition: TermLifecycleTransition,
  expectedStatus: TermStatus,
): TermDto {
  const term = getTerm(id);
  if (term.status !== expectedStatus) {
    throw new MockConflictError(
      `Term status changed since you loaded it (now "${term.status}").`,
    );
  }
  const nextStatus = TERM_TRANSITIONS[term.status]?.[transition];
  if (!nextStatus) {
    throw new MockConflictError(
      `Cannot ${transition} a term in status "${term.status}".`,
    );
  }
  const updated: TermDto = {
    ...term,
    status: nextStatus,
    closedAt: nextStatus === "closed" ? now() : nextStatus === "active" ? null : term.closedAt,
  };
  store.terms.set(id, updated);
  return updated;
}

export function transitionTerm(id: Id, transition: TermLifecycleTransition, expectedStatus: TermStatus): TermDto {
  return transitionTermInternal(id, transition, expectedStatus);
}

export function previewCloneTerm(
  sourceTermId: Id,
): CloneTermPreviewResponse {
  const source = getTerm(sourceTermId);
  const learningModuleCount = listTermLearningModules(sourceTermId).length;
  const sessionCount = listTermSessions(sourceTermId).length;
  const assessmentCount = listTermAssessments(sourceTermId).length;
  const calendarSlotCount = listCalendarSlots(sourceTermId).length;
  const unresolvedDates = listTermSessions(sourceTermId)
    .filter((s) => s.date !== null)
    .map((s) => ({ sourceDate: s.date as string, sourceSessionId: s.id, reason: "No matching class day in the target calendar yet — dates will need to be re-picked." }));
  return {
    kind: "preview",
    sourceTermId: source.id,
    learningModuleCount,
    sessionCount,
    assessmentCount,
    calendarSlotCount,
    unresolvedDates,
    warnings: sessionCount === 0 ? ["Source term has no sessions yet — clone will only bring over learning module adoption."] : [],
    learningModuleChoices: [],
  };
}

export function applyCloneTerm(
  sourceTermId: Id,
  input: {
    code: string;
    name: string;
    startDate: string;
    endDate: string;
    institutionId: Id;
    academicCalendarId: Id;
    meetingPattern?: unknown;
  },
): CloneTermApplyResponse {
  const source = getTerm(sourceTermId);
  const term = createTermInternal({ ...input, courseId: source.courseId });
  term.clonedFromId = source.id;
  store.terms.set(term.id, term);
  for (const tlm of listTermLearningModules(sourceTermId)) {
    adoptTermLearningModuleInternal(term.id, {
      learningModuleId: tlm.learningModuleId,
      learningModuleVersionId: tlm.learningModuleVersionId,
      sequence: tlm.sequence,
      notes: tlm.notes,
    });
  }
  return { kind: "applied", term };
}

// ---------------------------------------------------------------------------
// Calendar slots
// ---------------------------------------------------------------------------

export function listCalendarSlots(termId: Id): CalendarSlotDto[] {
  return [...store.calendarSlots.values()]
    .filter((s) => s.termId === termId)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function updateCalendarSlotCapacity(
  id: Id,
  patch: Pick<CalendarSlotDto, "instructionalCapacity" | "capacitySource" | "capacityReason">,
): CalendarSlotDto {
  const slot = store.calendarSlots.get(id);
  if (!slot) throw new MockNotFoundError(`CalendarSlot ${id} not found`);
  const updated = { ...slot, ...patch };
  store.calendarSlots.set(id, updated);
  return updated;
}

// ---------------------------------------------------------------------------
// Term learning modules (planned + delivered)
// ---------------------------------------------------------------------------

function adoptTermLearningModuleInternal(
  termId: Id,
  input: { learningModuleId: Id; learningModuleVersionId: Id; sequence: number; notes?: string | null },
): TermLearningModuleDto {
  const term = getTerm(termId);
  const dto: TermLearningModuleDto = {
    id: nextId("tlm"),
    termId,
    courseId: term.courseId,
    learningModuleId: input.learningModuleId,
    learningModuleVersionId: input.learningModuleVersionId,
    deliveredLearningModuleVersionId: null,
    sequence: input.sequence,
    notes: input.notes ?? null,
  };
  store.termLearningModules.set(dto.id, dto);
  return dto;
}

export function adoptTermLearningModule(
  termId: Id,
  input: { learningModuleId: Id; learningModuleVersionId: Id; sequence: number; notes?: string | null },
): TermLearningModuleDto {
  const term = getTerm(termId);
  if (term.status === "closed") throw new MockConflictError("Term is closed and read-only.");
  return adoptTermLearningModuleInternal(termId, input);
}

export function listTermLearningModules(termId: Id): TermLearningModuleDto[] {
  return [...store.termLearningModules.values()].filter((t) => t.termId === termId).sort((a, b) => a.sequence - b.sequence);
}

export function getTermLearningModule(id: Id): TermLearningModuleDto {
  const tlm = store.termLearningModules.get(id);
  if (!tlm) throw new MockNotFoundError(`TermLearningModule ${id} not found`);
  return tlm;
}

export function updateTermLearningModule(id: Id, patch: { sequence?: number; notes?: string | null }): TermLearningModuleDto {
  const tlm = getTermLearningModule(id);
  const term = getTerm(tlm.termId);
  if (term.status === "closed") throw new MockConflictError("Term is closed and read-only.");
  const updated = { ...tlm, ...patch };
  store.termLearningModules.set(id, updated);
  return updated;
}

/** The delivered pointer only moves through this service-owned command (v2.2 §10.5). */
function createDeliveredRevisionInternal(
  termLearningModuleId: Id,
  request: CreateDeliveredRevisionRequest,
): CreateDeliveredRevisionResponse {
  const tlm = getTermLearningModule(termLearningModuleId);
  if (request.expectedDeliveredLearningModuleVersionId !== tlm.deliveredLearningModuleVersionId) {
    throw new MockConflictError(
      "The delivered version changed since you loaded it — refresh before editing again.",
    );
  }
  const deliveredVersion = createLearningModuleVersionInternal(tlm.learningModuleId, {
    title: request.title,
    description: request.description,
    studentDescription: request.studentDescription,
    learningObjectives: request.learningObjectives,
    notes: request.notes,
    defaultSequence: request.defaultSequence,
    changeSummary: request.changeSummary,
    topics: request.topics,
    publish: true,
  });
  const updated: TermLearningModuleDto = { ...tlm, deliveredLearningModuleVersionId: deliveredVersion.id };
  store.termLearningModules.set(tlm.id, updated);
  return { termLearningModule: updated, deliveredVersion };
}

export function createDeliveredRevision(
  termLearningModuleId: Id,
  request: CreateDeliveredRevisionRequest,
): CreateDeliveredRevisionResponse {
  const tlm = getTermLearningModule(termLearningModuleId);
  const term = getTerm(tlm.termId);
  if (term.status !== "active") {
    throw new MockConflictError("Only an active term's delivered curriculum can be amended.");
  }
  return createDeliveredRevisionInternal(termLearningModuleId, request);
}

export function getPlannedDeliveredDiff(
  termLearningModuleId: Id,
): PlannedDeliveredDiffResponse {
  const tlm = getTermLearningModule(termLearningModuleId);
  const planned = store.learningModuleVersions.get(tlm.learningModuleVersionId);
  const delivered = tlm.deliveredLearningModuleVersionId
    ? store.learningModuleVersions.get(tlm.deliveredLearningModuleVersionId)
    : null;
  if (!planned)
    throw new MockNotFoundError(
      `Planned version missing for ${termLearningModuleId}`,
    );

  const topicChanges: PlannedDeliveredTopicChange[] = [];
  if (delivered) {
    const plannedByTopicVersion = new Map(planned.topics.map((t) => [t.topicVersionId, t]));
    const deliveredByTopicVersion = new Map(delivered.topics.map((t) => [t.topicVersionId, t]));
    const allTopicVersionIds = new Set([...plannedByTopicVersion.keys(), ...deliveredByTopicVersion.keys()]);
    for (const topicVersionId of allTopicVersionIds) {
      const topicVersion = store.topicVersions.get(topicVersionId);
      const topicId = topicVersion?.topicId ?? topicVersionId;
      const inPlanned = plannedByTopicVersion.get(topicVersionId);
      const inDelivered = deliveredByTopicVersion.get(topicVersionId);
      if (inPlanned && !inDelivered) {
        topicChanges.push({
          topicId,
          kind: "removed",
          plannedTopicVersionId: topicVersionId,
          deliveredTopicVersionId: null,
          plannedSequence: inPlanned.sequence,
          deliveredSequence: null,
        });
      } else if (!inPlanned && inDelivered) {
        topicChanges.push({
          topicId,
          kind: "added",
          plannedTopicVersionId: null,
          deliveredTopicVersionId: topicVersionId,
          plannedSequence: null,
          deliveredSequence: inDelivered.sequence,
        });
      } else if (inPlanned && inDelivered && inPlanned.sequence !== inDelivered.sequence) {
        topicChanges.push({
          topicId,
          kind: "reordered",
          plannedTopicVersionId: topicVersionId,
          deliveredTopicVersionId: topicVersionId,
          plannedSequence: inPlanned.sequence,
          deliveredSequence: inDelivered.sequence,
        });
      }
    }
    if (planned.learningObjectives.join("|") !== delivered.learningObjectives.join("|")) {
      topicChanges.push({
        topicId: "__module_objectives__",
        kind: "changed",
        plannedTopicVersionId: null,
        deliveredTopicVersionId: null,
        plannedSequence: null,
        deliveredSequence: null,
      });
    }
  }

  return {
    termLearningModuleId,
    plannedLearningModuleVersionId: planned.id,
    deliveredLearningModuleVersionId: tlm.deliveredLearningModuleVersionId,
    topicChanges,
  };
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export function listTermSessions(termId: Id): SessionDto[] {
  return [...store.sessions.values()].filter((s) => s.termId === termId).sort((a, b) => a.sequence - b.sequence);
}

export function getSession(id: Id): SessionDto {
  const session = store.sessions.get(id);
  if (!session) throw new MockNotFoundError(`Session ${id} not found`);
  return session;
}

// ---------------------------------------------------------------------------
// Coverage health (lightweight, for gap visibility per design principle #4)
// ---------------------------------------------------------------------------

export function computeCoverageHealth(termId: Id): CoverageHealthDto {
  const tlms = listTermLearningModules(termId);
  const topicVersionIds = new Set<Id>();
  for (const tlm of tlms) {
    const version = store.learningModuleVersions.get(tlm.deliveredLearningModuleVersionId ?? tlm.learningModuleVersionId);
    for (const t of version?.topics ?? []) topicVersionIds.add(t.topicVersionId);
  }
  const sessionIds = new Set(listTermSessions(termId).map((s) => s.id));
  const coverageByTopic = new Map<Id, Set<string>>();
  for (const coverage of store.coverages.values()) {
    if (!sessionIds.has(coverage.sessionId)) continue;
    const set = coverageByTopic.get(coverage.topicVersionId) ?? new Set();
    set.add(coverage.level);
    coverageByTopic.set(coverage.topicVersionId, set);
  }
  let fullyCovered = 0;
  let partiallyCovered = 0;
  let uncovered = 0;
  for (const topicVersionId of topicVersionIds) {
    const levels = coverageByTopic.get(topicVersionId);
    if (!levels || levels.size === 0) uncovered += 1;
    else if (levels.size === 3) fullyCovered += 1;
    else partiallyCovered += 1;
  }
  return { totalTopics: topicVersionIds.size, fullyCovered, partiallyCovered, uncovered };
}

// ---------------------------------------------------------------------------
// Assessments / artifacts (read paths only — enough for term overview)
// ---------------------------------------------------------------------------

export function listTermAssessments(termId: Id): AssessmentDto[] {
  return [...store.assessments.values()].filter((a) => a.termId === termId);
}

export function listArtifactsForTopicVersion(topicVersionId: Id): ArtifactDto[] {
  return [...store.artifacts.values()].filter((a) => a.topicVersionId === topicVersionId);
}

function seedMockEffort(courseId: Id, termId: Id) {
  for (const input of [{ label: "Small", minMinutes: 30, maxMinutes: 45 }, { label: "Medium", minMinutes: 60, maxMinutes: 120 }, { label: "Large", minMinutes: 180, maxMinutes: 300 }]) createCourseEffortSize(courseId, input);
  const reading = createCourseEffortPartKind(courseId, { label: "Reading" });
  const practice = createCourseEffortPartKind(courseId, { label: "Practice" });
  for (const family of ["coursework", "assessment"] as const) {
    const activityId = nextId("activity"), versionId = nextId("activity_version"), termActivityId = nextId("term_activity"), revisionId = nextId("term_revision");
    const range = family === "coursework" ? { effortMinMinutes: 60, effortMaxMinutes: 120 } : { effortMinMinutes: 30, effortMaxMinutes: 45 };
    const detail = family === "coursework" ? { behaviorFamily: family, ...range, submissionPolicy: null, releasePolicy: null, authoringNotes: null } : { behaviorFamily: family, ...range, modality: null, authoringNotes: null };
    const version: ActivityVersionDto = {
      id: versionId,
      activityId,
      revision: 1,
      title:
        family === "coursework" ? "Independent practice" : "Knowledge check",
      summary: null,
      activityTypeVersionId: `demo-${family}`,
      changeSummary: null,
      publishedAt: now(),
      detail,
      milestoneTemplates: [], effortParts: family === "coursework" ? [ { sequence: 0, label: reading.label, partKindId: reading.id, minMinutes: 15, maxMinutes: 30 }, { sequence: 1, label: practice.label, partKindId: practice.id, minMinutes: 45, maxMinutes: 90 } ] : [],
    };
    store.activities.set(activityId, {
      id: activityId,
      courseId,
      stableCode: `demo-${family}`,
      currentVersionId: versionId,
      archivedAt: null,
    });
    store.activityVersions.set(versionId, version);
    store.termActivities.set(termActivityId, { id: termActivityId, termId, courseId, activityId, plannedActivityVersionId: versionId, activityTypeVersionId: version.activityTypeVersionId, adoptedLabel: version.title, termLearningModuleId: null, ordinal: null, meetingSeriesId: null, seriesNumber: null, lifecycleState: null, plannedRevisionId: revisionId, deliveredRevisionId: null, archivedAt: null });
    store.termActivityRevisions.set(revisionId, { id: revisionId, termActivityId, revision: 1, baseActivityVersionId: versionId, baseEffort: range, effectiveEffort: effectiveEffort(range, null), title: version.title, summary: null, changeReason: null, createdByInstructorId: INSTRUCTOR_ID, createdAt: now(), detail: family === "coursework" ? { behaviorFamily: family, lifecycleState: null, deliveryNotes: null, effortMinMinutes: null, effortMaxMinutes: null } : { behaviorFamily: family, modality: null, lifecycleState: null, deliveryNotes: null, effortMinMinutes: null, effortMaxMinutes: null }, topicActions: [], milestones: [] });
  }
}

function effortLabel(value: string) { const label = value.trim(); if (!label) throw new Error("A label is required"); return label; }
export function listCourseEffortSizes(courseId: Id) { getCourse(courseId); return [...store.effortSizes.values()].filter((row) => row.courseId === courseId && row.scale === "student").sort((a, b) => a.sequence - b.sequence); }
export function listCourseEffortPartKinds(courseId: Id) { getCourse(courseId); return [...store.effortKinds.values()].filter((row) => row.courseId === courseId).sort((a, b) => a.sequence - b.sequence); }
export function createCourseEffortSize(courseId: Id, input: CourseEffortSizeRequest) {
  const rows = listCourseEffortSizes(courseId); const label = effortLabel(input.label); validateEffort(input.minMinutes, input.maxMinutes);
  if (rows.some((row) => row.label === label)) throw new Error("Label already exists in this Course");
  const row: CourseEffortSizeDto = { ...input, label, id: nextId("size"), courseId, scale: "student", sequence: Math.max(-1, ...rows.map((row) => row.sequence)) + 1, createdAt: now(), updatedAt: now() };
  store.effortSizes.set(row.id, row); return structuredClone(row);
}
export function createCourseEffortPartKind(courseId: Id, input: CourseEffortPartKindRequest) {
  const rows = listCourseEffortPartKinds(courseId); const label = effortLabel(input.label);
  if (rows.some((row) => row.label === label)) throw new Error("Label already exists in this Course");
  const row = { label, id: nextId("part_kind"), courseId, sequence: Math.max(-1, ...rows.map((row) => row.sequence)) + 1, createdAt: now() };
  store.effortKinds.set(row.id, row); return structuredClone(row);
}
export function updateCourseEffortSize(courseId: Id, id: Id, input: CourseEffortSizeRequest) {
  const rows = listCourseEffortSizes(courseId); const current = rows.find((row) => row.id === id); if (!current) throw new MockNotFoundError("Effort entry not found");
  const label = effortLabel(input.label); validateEffort(input.minMinutes, input.maxMinutes);
  if (rows.some((row) => row.id !== id && row.label === label)) throw new Error("Label already exists in this Course");
  const row = { ...current, ...input, label, updatedAt: now() }; store.effortSizes.set(id, row); return structuredClone(row);
}
export function updateCourseEffortPartKind(courseId: Id, id: Id, input: CourseEffortPartKindRequest) {
  const rows = listCourseEffortPartKinds(courseId); const current = rows.find((row) => row.id === id); if (!current) throw new MockNotFoundError("Effort entry not found");
  const label = effortLabel(input.label); if (rows.some((row) => row.id !== id && row.label === label)) throw new Error("Label already exists in this Course");
  const row = { ...current, label }; store.effortKinds.set(id, row); return structuredClone(row);
}
export function deleteCourseEffortSize(courseId: Id, id: Id) { if (!listCourseEffortSizes(courseId).some((row) => row.id === id)) throw new MockNotFoundError("Effort entry not found"); store.effortSizes.delete(id); }
export function deleteCourseEffortPartKind(courseId: Id, id: Id) {
  if (!listCourseEffortPartKinds(courseId).some((row) => row.id === id)) throw new MockNotFoundError("Effort entry not found"); store.effortKinds.delete(id);
  for (const version of store.activityVersions.values()) for (const part of version.effortParts ?? []) if (part.partKindId === id) part.partKindId = null;
}
function assertEffortOrder(rows: { id: Id }[], ids: Id[]) { if (ids.length !== rows.length || new Set(ids).size !== ids.length || rows.some((row) => !ids.includes(row.id))) throw new Error("Reorder must include every entry exactly once"); }
export function reorderCourseEffortSizes(courseId: Id, ids: Id[]) { const rows = listCourseEffortSizes(courseId); assertEffortOrder(rows, ids); for (const row of rows) store.effortSizes.set(row.id, { ...row, sequence: ids.indexOf(row.id) }); return listCourseEffortSizes(courseId); }
export function reorderCourseEffortPartKinds(courseId: Id, ids: Id[]) { const rows = listCourseEffortPartKinds(courseId); assertEffortOrder(rows, ids); for (const row of rows) store.effortKinds.set(row.id, { ...row, sequence: ids.indexOf(row.id) }); return listCourseEffortPartKinds(courseId); }
export function listCourseActivities(courseId: Id) { getCourse(courseId); return [...store.activities.values()].filter((row) => row.courseId === courseId && !row.archivedAt).map((row) => structuredClone(row)); }
export function getCourseActivityBoard(courseId: Id) {
  const activities = listCourseActivities(courseId).map(({ id }) => {
    const detail = getActivity(id);
    return {
      ...detail,
      topicActions: detail.currentVersion ? listActivityTopicActions(detail.currentVersion.id) : [],
      learningModuleScopes: detail.currentVersion ? listActivityLmScope(detail.currentVersion.id) : [],
    };
  });
  return {
    activities,
    effortSizes: listCourseEffortSizes(courseId),
    topicIdsByVersionId: Object.fromEntries(
      [...store.topicVersions.values()].map((version) => [version.id, version.topicId]),
    ),
    activityIdsByVersionId: Object.fromEntries(
      [...store.activityVersions.values()]
        .filter((version) => activities.some(({ activity }) => activity.id === version.activityId))
        .map((version) => [version.id, version.activityId]),
    ),
  };
}
export function getActivity(id: Id) { const activity = store.activities.get(id); if (!activity) throw new MockNotFoundError("Activity not found"); return { activity: structuredClone(activity), currentVersion: activity.currentVersionId ? getActivityVersion(activity.currentVersionId) : null }; }
export function getActivityVersion(id: Id) { const version = store.activityVersions.get(id); if (!version) throw new MockNotFoundError("Activity version not found"); return structuredClone(version); }
export function listActivityTopicActions(id: Id) {
  getActivityVersion(id);
  return structuredClone(store.activityActions.get(id) ?? []);
}
export function listActivityLmScope(id: Id) {
  getActivityVersion(id);
  return structuredClone(store.activityScopes.get(id) ?? []);
}
export function listActivityVersions(id: Id) { getActivity(id); return [...store.activityVersions.values()].filter((v) => v.activityId === id).map((v) => structuredClone(v)); }
async function mockActivityVersion(
  activity: ActivityDto,
  input: UpsertActivityVersionRequest,
) {
  const prior = activity.currentVersionId ? getActivityVersion(activity.currentVersionId) : null;
  const draft = activityEffortDraft(
    input.detail,
    input.effortParts,
    prior ? { detail: prior.detail, parts: prior.effortParts } : undefined,
  );
  const effort = normalizeActivityEffort(draft.detail, draft.parts);
  if (effort.detail.behaviorFamily === "coursework")
    Object.assign(effort.detail, {
      submissionPolicy:
        input.detail.behaviorFamily === "coursework"
          ? (input.detail.submissionPolicy ?? null)
          : null,
      releasePolicy:
        input.detail.behaviorFamily === "coursework"
          ? (input.detail.releasePolicy ?? null)
          : null,
      authoringNotes: input.detail.authoringNotes ?? null,
    });
  if (effort.detail.behaviorFamily === "assessment")
    Object.assign(effort.detail, {
      modality:
        input.detail.behaviorFamily === "assessment"
          ? (input.detail.modality ?? null)
          : null,
      authoringNotes: input.detail.authoringNotes ?? null,
    });
  for (const action of input.topicActions ?? []) {
    const topic = getTopicVersion(action.topicVersionId);
    if (getTopic(topic.topicId).topic.courseId !== activity.courseId)
      throw new Error("Activity Topic action must belong to the same Course");
  }
  for (const scope of input.learningModuleScopes ?? [])
    if (
      getLearningModule(scope.learningModuleId).learningModule.courseId !==
      activity.courseId
    )
      throw new Error(
        "Activity Learning Module scope must belong to the same Course",
      );
  for (const part of effort.parts)
    if (
      part.partKindId &&
      !listCourseEffortPartKinds(activity.courseId).some(
        (kind) => kind.id === part.partKindId,
      )
    )
      throw new Error("Part kind not found in this Course");
  const version: ActivityVersionDto = {
    id: nextId("activity_version"),
    activityId: activity.id,
    revision: (prior?.revision ?? 0) + 1,
    title: input.title,
    summary: input.summary ?? null,
    activityTypeVersionId: input.activityTypeVersionId,
    changeSummary: input.changeSummary ?? null,
    publishedAt: input.publish ? now() : null,
    detail: effort.detail as ActivityVersionDto["detail"],
    effortParts: effort.parts,
    milestoneTemplates: (input.milestoneTemplates ?? []).map((m) => ({ ...m, id: nextId("template"), activityVersionId: "", linkedActivityId: m.linkedActivityId ?? null, relativeDays: m.relativeDays ?? null, defaultTime: m.defaultTime ?? null, timeZone: m.timeZone ?? null, notes: m.notes ?? null, provenance: m.provenance ?? null })),
  };
  for (const template of version.milestoneTemplates) template.activityVersionId = version.id;
  store.activityActions.set(
    version.id,
    (input.topicActions ?? []).map((action) => ({
      ...action,
      id: nextId("action"),
      activityVersionId: version.id,
      notes: action.notes ?? null,
      provenance: action.provenance ?? null,
      siblings: [],
    })),
  );
  store.activityScopes.set(
    version.id,
    (input.learningModuleScopes ?? []).map((scope) => ({
      ...scope,
      id: nextId("scope"),
      activityVersionId: version.id,
      emphasis: scope.emphasis ?? null,
      notes: scope.notes ?? null,
    })),
  );
  store.activityVersions.set(version.id, structuredClone(version)); store.activities.set(activity.id, { ...activity, currentVersionId: version.id });
  return structuredClone(version);
}
export async function createCourseActivity(courseId: Id, input: Omit<CreateActivityRequest, "createdByInstructorId">) {
  getCourse(courseId); const activity: ActivityDto = { id: nextId("activity"), courseId, stableCode: input.stableCode, currentVersionId: null, archivedAt: null };
  const currentVersion = await mockActivityVersion(activity, input.version); return { activity: getActivity(activity.id).activity, currentVersion };
}
export async function createActivityVersion(id: Id, input: UpsertActivityVersionRequest) {
  const { activity } = getActivity(id); if (input.expectedCurrentVersionId && input.expectedCurrentVersionId !== activity.currentVersionId) throw new MockConflictError("Activity changed"); return mockActivityVersion(activity, input);
}
export function publishActivityVersion(id: Id) { const version = getActivityVersion(id); const saved = { ...version, publishedAt: version.publishedAt ?? now() }; store.activityVersions.set(id, saved); return structuredClone(saved); }
export function listTermActivitiesWithRevisions(termId: Id) {
  getTerm(termId); const termActivities = [...store.termActivities.values()].filter((a) => a.termId === termId);
  return structuredClone({ termActivities, revisionsByTermActivityId: Object.fromEntries(termActivities.map((a) => [a.id, { planned: a.plannedRevisionId ? store.termActivityRevisions.get(a.plannedRevisionId) ?? null : null, delivered: a.deliveredRevisionId ? store.termActivityRevisions.get(a.deliveredRevisionId) ?? null : null }])) });
}
export function previewTermActivityRevision(
  id: Id,
  input: TermActivityRevisionPreviewRequest,
) {
  const activity = store.termActivities.get(id);
  if (!activity) throw new MockNotFoundError("Term Activity not found");
  const base = getActivityVersion(activity.plannedActivityVersionId);
  const baseEffort = base.detail.behaviorFamily === "meeting" ? null : base.detail;
  const currentId =
    input.advancePointer === "planned"
      ? activity.plannedRevisionId
      : effectiveRevision({ delivered: activity.deliveredRevisionId, planned: activity.plannedRevisionId });
  const current = currentId ? store.termActivityRevisions.get(currentId) : null;
  let detail = keepEffortOverride(
    input.detail,
    current?.detail.behaviorFamily === "meeting" ? null : current?.detail,
  );
  if (detail.behaviorFamily === "meeting" && detail.startsAt &&
      (current?.detail.behaviorFamily !== "meeting" || detail.startsAt !== current.detail.startsAt)) {
    const patterns = getTerm(activity.termId).meetingPatterns ?? [];
    const typeKeys = new Map(patterns.map((pattern) => [pattern.activityTypeVersionId, pattern.activityTypeId ?? `version:${pattern.activityTypeVersionId}`]));
    const zonePatterns: ZonePattern[] = patterns.map((pattern) => ({
      id: pattern.id,
      typeKey: typeKeys.get(pattern.activityTypeVersionId)!,
      daysOfWeek: pattern.daysOfWeek,
      startsOn: pattern.startsOn,
      endsOn: pattern.endsOn,
      timeZone: pattern.timeZone,
    }));
    const chosenSlotId = detail.behaviorFamily === "meeting" ? detail.calendarSlotId : null;
    const chosenSlotDate = chosenSlotId ? (listCalendarSlots(activity.termId).find(slot => slot.id === chosenSlotId)?.date.slice(0, 10) ?? null) : null;
    const date = resolveMeetingZone({
      typeKey: typeKeys.get(activity.activityTypeVersionId) ?? `version:${activity.activityTypeVersionId}`,
      patterns: zonePatterns,
      termTimeZone: patterns[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      startsAt: detail.startsAt,
      effectiveWeekdays: effectiveWeekdayMap(listCalendarSlots(activity.termId)),
      preferDate: chosenSlotDate,
    }).date;
    detail = { ...detail, calendarSlotId: listCalendarSlots(activity.termId).find(slot => slot.date.slice(0, 10) === date)?.id ?? null };
  }
  const effective =
    detail.behaviorFamily === "meeting"
      ? null
      : effectiveEffort(baseEffort, detail);
  const pointer = input.advancePointer === "planned" ? activity.plannedRevisionId : activity.deliveredRevisionId;
  const topicActions = input.topicActions ?? current?.topicActions ?? [];
  const milestones = input.milestones ?? current?.milestones ?? [];
  if (detail.behaviorFamily !== base.detail.behaviorFamily) throw new Error("Revision detail family must match the Activity family");
  for (const milestone of milestones) {
    const inherited = input.milestones === undefined;
    if (milestone.linkedTermActivityId === id && !inherited) throw new Error("A milestone cannot link to its own Term Activity");
    if (milestone.anchorPolicy === "follow_activity") {
      const linked = milestone.linkedTermActivityId ? store.termActivities.get(milestone.linkedTermActivityId) : null;
      if (!linked || linked.termId !== activity.termId) throw new Error("A milestone that follows an Activity needs a linked Term Activity in the same Term");
    }
    if ((milestone.anchorPolicy === "fixed_instant" || milestone.anchorPolicy === "standalone") && !milestone.occursAt) throw new Error("A fixed or standalone milestone needs a date");
    if (milestone.sourceTemplateId && !base.milestoneTemplates.some(template => template.id === milestone.sourceTemplateId)) throw new Error("The milestone template must belong to the base Activity version");
  }
  const revision: TermActivityRevisionDto = {
    id: nextId("term_revision"),
    termActivityId: id, revision: Math.max(0, ...[...store.termActivityRevisions.values()].filter((r) => r.termActivityId === id).map(r => r.revision)) + 1,
    baseActivityVersionId: base.id,
    baseEffort,
    effectiveEffort: effective,
    title: input.title,
    summary: input.summary ?? null,
    changeReason: input.changeReason ?? null,
    createdByInstructorId: INSTRUCTOR_ID,
    createdAt: now(),
    detail: structuredClone(detail), topicActions: topicActions.map((action) => ({ ...action, id: nextId("action"), termActivityRevisionId: "", notes: action.notes ?? null, provenance: action.provenance ?? null })), milestones: milestones.map((milestone) => ({ ...milestone, id: nextId("milestone"), termActivityRevisionId: "", sourceTemplateId: milestone.sourceTemplateId ?? null, linkedTermActivityId: milestone.linkedTermActivityId ?? null, occursAt: milestone.occursAt ?? null, timeZone: milestone.timeZone ?? null, notes: milestone.notes ?? null, provenance: milestone.provenance ?? null })),
  };
  for (const row of [...revision.topicActions, ...revision.milestones]) row.termActivityRevisionId = revision.id;
  return { kind: "preview" as const, previewToken: JSON.stringify({ id, pointer, input: { ...input, detail, topicActions, milestones, advancePointer: undefined } }), expectedCurrentRevisionId: pointer, proposedRevision: revision, impact: { issues: [], topicActionDuplicates: [], calendarConflicts: [] } };
}
export function applyTermActivityRevision(id: Id, input: TermActivityRevisionApplyRequest) {
  const { previewToken, expectedCurrentRevisionId, ...draft } = input;
  const preview = previewTermActivityRevision(id, draft);
  if (preview.previewToken !== previewToken || preview.expectedCurrentRevisionId !== expectedCurrentRevisionId) throw new MockConflictError("Term Activity preview is stale");
  const activity = store.termActivities.get(id)!;
  const term = getTerm(activity.termId); if (term.status === "closed" || (input.advancePointer === "delivered" && term.status !== "active")) throw new Error("Term is not writable");
  store.termActivityRevisions.set(preview.proposedRevision.id, preview.proposedRevision);
  const updated = { ...activity, [input.advancePointer === "planned" ? "plannedRevisionId" : "deliveredRevisionId"]: preview.proposedRevision.id };
  if (input.advancePointer === "delivered" || !activity.deliveredRevisionId) {
    updated.lifecycleState = input.detail.behaviorFamily === "meeting" ? input.detail.status ?? null : input.detail.lifecycleState ?? null;
  }
  store.termActivities.set(id, updated); return { kind: "applied" as const, termActivity: structuredClone(updated), revision: structuredClone(preview.proposedRevision) };
}

// Initialize on module load so pages/tests get a populated store immediately.
resetMockBackend();
