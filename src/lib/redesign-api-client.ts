import type { CourseEffortSizeDto, CourseEffortPartKindDto, CourseEffortSizeRequest, CourseEffortPartKindRequest } from "./redesign-contract";
// Typed client for the workspace UI. Every method calls a canonical API route
// so call sites in pages/components stay stable when routes are extended.
//
// Do not import `src/lib/api-client.ts` from new redesign UI code: it is the
// legacy Module/Skill-era client, kept only so the branch compiles.
//
// Mock injection: pass a mock implementation via `setMockBackend()` in tests
// or Storybook fixtures. Production always uses real HTTP.

import type {
  MilestoneDatingPreviewRequest,
  MilestoneDatingPreviewResponse,
  MilestoneDatingApplyRequest,
  MilestoneDatingApplyResponse,
  MeetingPlacementPreviewRequest,
  MeetingPlacementPreviewResponse,
  MeetingPlacementApplyRequest,
  MeetingPlacementApplyResponse,
  AcademicCalendarDto,
  AcademicCalendarVersionDto,
  ActivityDto,
  ActivityTopicScopeDto,
  ActivityTypeDto,
  ActivityTypeVersionDto,
  ActivityVersionDto,
  ActivityVersionLearningModuleScopeDto,
  ActivityVersionTopicActionWithSiblingsDto,
  ArtifactDto,
  AssessmentDto,
  CalendarSlotDto,
  CalendarSlotTeachingDaySwapDto,
  CloneTermApplyResponse,
  CloneTermPreviewResponse,
  CourseActivityBoardResponse,
  CourseActivityTypeVersionDto,
  CourseDto,
  UpdateCourseRequest,
  UpdateCourseResponse,
  CoverageHealthDto,
  CreateAcademicCalendarRequest,
  CreateAcademicCalendarVersionRequest,
  CreateAcademicCalendarVersionResponse,
  CreateActivityRequest,
  CreateActivityResponse,
  CreateActivityTypeRequest,
  CreateActivityTypeResponse,
  CreateActivityTypeVersionResponse,
  CreateActivityVersionResponse,
  CreateDeliveredRevisionRequest,
  CreateDeliveredRevisionResponse,
  CreateInstitutionRequest,
  CreateTermApplyResponse,
  CreateTermPreviewResponse,
  GetActivityResponse,
  GetActivityTypeResponse,
  GetActivityVersionResponse,
  Id,
  InstructorDto,
  InstitutionDto,
  LearningModuleDto,
  LearningModuleVersionDto,
  ListActivitiesResponse,
  ListActivityTypeVersionsResponse,
  ListActivityTypesResponse,
  ListActivityVersionsResponse,
  ListArtifactsResponse,
  LoadDemoCourseResponse,
  InstructorOverviewResponse,
  ListCourseActivityTypeVersionsResponse,
  ListTermCalendarExceptionsResponse,
  ListAcademicCalendarVersionsResponse,
  ListTermsResponse,
  PlannedDeliveredDiffResponse,
  PublishActivityVersionResponse,
  PublishLearningModuleVersionResponse,
  ReplaceCourseActivityTypeVersionsRequest,
  ReplaceCourseActivityTypeVersionsResponse,
  ReplaceCourseInstitutionsResponse,
  SessionDto,
  TermDto,
  TermActivityDto,
  TermActivityRevisionApplyRequest,
  TermActivityRevisionApplyResponse,
  TermActivityRevisionPreviewRequest,
  TermActivityRevisionPreviewResponse,
  TermAdoptionApplyRequest,
  TermAdoptionApplyResponse,
  TermAdoptionPreviewRequest,
  TermAdoptionPreviewResponse,
  TermCalendarApplyResponse,
  TermCalendarExceptionDto,
  TermCalendarExceptionApplyRequest,
  TermCalendarExceptionApplyResponse,
  TermCalendarExceptionPreviewRequest,
  TermCalendarExceptionPreviewResponse,
  TermCalendarPreviewResponse,
  TermLearningModuleDto,
  TermLifecycleTransition,
  TermStatus,
  TopicDto,
  TopicPrerequisiteDto,
  TopicVersionDto,
  UpdateTermCalendarExceptionRequest,
  UpdateActivityRequest,
  UpdateActivityResponse,
  UpsertActivityTypeVersionRequest,
  UpsertActivityVersionRequest,
  UpsertLearningModuleVersionRequest,
  UpsertTopicVersionRequest,
  UpdateActivityTypeRequest,
  UpdateActivityTypeResponse,
  MeetingPatternDto,
  InstitutionTermDto,
  ListInstitutionTermsResponse,
  FindOrCreateInstitutionTermRequest,
  FindOrCreateInstitutionTermResponse,
  CreateInstitutionTermOfferingRequest,
} from "./redesign-contract";


// Saved dates plus a role pattern (existing callers), or a named institution
// term plus meeting patterns.
export type TermCreationInput =
  | {
      courseId: Id;
      institutionId: Id;
      academicCalendarId: Id;
      code: string;
      name: string;
      startDate: string;
      endDate: string;
      meetingPattern: MeetingPatternDto;
    }
  | Omit<CreateInstitutionTermOfferingRequest, "mode">;

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "include" });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (body as { error?: string }).error ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const responseBody = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (responseBody as { error?: string }).error ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

async function patch<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const responseBody = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (responseBody as { error?: string }).error ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

async function del(path: string): Promise<void> {
  const res = await fetch(path, {
    method: "DELETE",
    credentials: "include",
  });
  if (!res.ok) {
    const responseBody = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (responseBody as { error?: string }).error ?? res.statusText);
  }
}

async function put<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const responseBody = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (responseBody as { error?: string }).error ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Mock injection for tests / Storybook
// ---------------------------------------------------------------------------

export type RedesignApiMock = Partial<typeof redesignApi>;

let activeMock: RedesignApiMock | null = null;

export function setMockBackend(mock: RedesignApiMock | null) {
  activeMock = mock;
}

// ---------------------------------------------------------------------------
// Real API client
// ---------------------------------------------------------------------------

const _api = {

  listCourseEffortSizes: (courseId: Id): Promise<CourseEffortSizeDto[]> => get<{ entries: CourseEffortSizeDto[] }>(`/api/courses/${courseId}/effort-sizes`).then((d) => d.entries),
  createCourseEffortSize: (courseId: Id, input: CourseEffortSizeRequest): Promise<CourseEffortSizeDto> => post<{ entry: CourseEffortSizeDto }>(`/api/courses/${courseId}/effort-sizes`, input).then((d) => d.entry),
  updateCourseEffortSize: (courseId: Id, id: Id, input: CourseEffortSizeRequest): Promise<CourseEffortSizeDto> => patch<{ entry: CourseEffortSizeDto }>(`/api/courses/${courseId}/effort-sizes/${id}`, input).then((d) => d.entry),
  deleteCourseEffortSize: (courseId: Id, id: Id): Promise<void> => del(`/api/courses/${courseId}/effort-sizes/${id}`),
  reorderCourseEffortSizes: (courseId: Id, ids: Id[]): Promise<CourseEffortSizeDto[]> => put<{ entries: CourseEffortSizeDto[] }>(`/api/courses/${courseId}/effort-sizes`, { ids }).then((d) => d.entries),

  listCourseEffortPartKinds: (courseId: Id): Promise<CourseEffortPartKindDto[]> => get<{ entries: CourseEffortPartKindDto[] }>(`/api/courses/${courseId}/effort-part-kinds`).then((d) => d.entries),
  createCourseEffortPartKind: (courseId: Id, input: CourseEffortPartKindRequest): Promise<CourseEffortPartKindDto> => post<{ entry: CourseEffortPartKindDto }>(`/api/courses/${courseId}/effort-part-kinds`, input).then((d) => d.entry),
  updateCourseEffortPartKind: (courseId: Id, id: Id, input: CourseEffortPartKindRequest): Promise<CourseEffortPartKindDto> => patch<{ entry: CourseEffortPartKindDto }>(`/api/courses/${courseId}/effort-part-kinds/${id}`, input).then((d) => d.entry),
  deleteCourseEffortPartKind: (courseId: Id, id: Id): Promise<void> => del(`/api/courses/${courseId}/effort-part-kinds/${id}`),
  reorderCourseEffortPartKinds: (courseId: Id, ids: Id[]): Promise<CourseEffortPartKindDto[]> => put<{ entries: CourseEffortPartKindDto[] }>(`/api/courses/${courseId}/effort-part-kinds`, { ids }).then((d) => d.entries),

  // Authenticated instructor --------------------------------------------------
  getInstructorOverview: (timeZone: string): Promise<InstructorOverviewResponse> =>
    get<InstructorOverviewResponse>(`/api/instructors/me/overview?${new URLSearchParams({ timeZone })}`),

  getCurrentInstructor: (): Promise<InstructorDto> =>
    get<{ instructor: InstructorDto }>("/api/instructors/me").then((d) => d.instructor),

  // Activity Types ----------------------------------------------------------
  listActivityTypes: (): Promise<ActivityTypeDto[]> =>
    get<ListActivityTypesResponse>("/api/instructors/me/activity-types").then(
      (d) => d.activityTypes,
    ),

  createActivityType: async (
    input: Omit<CreateActivityTypeRequest, "createdByInstructorId">,
  ): Promise<CreateActivityTypeResponse> => {
    const instructor = await _api.getCurrentInstructor();
    return post<CreateActivityTypeResponse>("/api/instructors/me/activity-types", {
      ...input,
      createdByInstructorId: instructor.id,
    });
  },

  getActivityType: (id: Id): Promise<GetActivityTypeResponse> =>
    get<GetActivityTypeResponse>(`/api/activity-types/${id}`),

  updateActivityType: (id: Id, input: UpdateActivityTypeRequest): Promise<UpdateActivityTypeResponse> =>
    patch<UpdateActivityTypeResponse>(`/api/activity-types/${id}`, input),

  listActivityTypeVersions: (activityTypeId: Id): Promise<ActivityTypeVersionDto[]> =>
    get<ListActivityTypeVersionsResponse>(`/api/activity-types/${activityTypeId}/versions`).then(
      (d) => d.versions,
    ),

  createActivityTypeVersion: (
    activityTypeId: Id,
    input: UpsertActivityTypeVersionRequest,
  ): Promise<ActivityTypeVersionDto> =>
    post<CreateActivityTypeVersionResponse>(`/api/activity-types/${activityTypeId}/versions`, input).then(
      (d) => d.version,
    ),

  listCourseActivityTypeVersions: (courseId: Id): Promise<CourseActivityTypeVersionDto[]> =>
    get<ListCourseActivityTypeVersionsResponse>(`/api/courses/${courseId}/activity-types`).then(
      (d) => d.activityTypeVersions,
    ),

  replaceCourseActivityTypeVersions: (
    courseId: Id,
    input: ReplaceCourseActivityTypeVersionsRequest,
  ): Promise<CourseActivityTypeVersionDto[]> =>
    put<ReplaceCourseActivityTypeVersionsResponse>(`/api/courses/${courseId}/activity-types`, input).then(
      (d) => d.activityTypeVersions,
    ),

  // Course Activities -------------------------------------------------------
  getCourseActivityBoard: (courseId: Id): Promise<CourseActivityBoardResponse> =>
    get<CourseActivityBoardResponse>(`/api/courses/${courseId}/activity-board`),

  listCourseActivities: (courseId: Id): Promise<ActivityDto[]> =>
    get<ListActivitiesResponse>(`/api/courses/${courseId}/activities`).then(
      (d) => d.activities,
    ),

  createCourseActivity: async (
    courseId: Id,
    input: Omit<CreateActivityRequest, "createdByInstructorId">,
  ): Promise<CreateActivityResponse> => {
    const instructor = await _api.getCurrentInstructor();
    return post<CreateActivityResponse>(`/api/courses/${courseId}/activities`, {
      ...input,
      createdByInstructorId: instructor.id,
    });
  },

  getActivity: (id: Id): Promise<GetActivityResponse> =>
    get<GetActivityResponse>(`/api/activities/${id}`),

  updateActivity: (id: Id, input: UpdateActivityRequest): Promise<UpdateActivityResponse> =>
    patch<UpdateActivityResponse>(`/api/activities/${id}`, input),

  listActivityVersions: (activityId: Id): Promise<ActivityVersionDto[]> =>
    get<ListActivityVersionsResponse>(`/api/activities/${activityId}/versions`).then(
      (d) => d.versions,
    ),

  createActivityVersion: (
    activityId: Id,
    input: UpsertActivityVersionRequest,
  ): Promise<ActivityVersionDto> =>
    post<CreateActivityVersionResponse>(`/api/activities/${activityId}/versions`, input).then(
      (d) => d.version,
    ),

  getActivityVersion: (id: Id): Promise<ActivityVersionDto> =>
    get<GetActivityVersionResponse>(`/api/activity-versions/${id}`).then((d) => d.version),

  publishActivityVersion: (id: Id): Promise<ActivityVersionDto> =>
    post<PublishActivityVersionResponse>(`/api/activity-versions/${id}/publish`).then(
      (d) => d.version,
    ),

  // Activity Learning Module scope --------------------------------------------
  listActivityLmScope: (activityVersionId: Id): Promise<ActivityVersionLearningModuleScopeDto[]> =>
    get<{ scopes: ActivityVersionLearningModuleScopeDto[] }>(
      `/api/activity-versions/${activityVersionId}/lm-scope`,
    ).then((d) => d.scopes),

  replaceActivityLmScope: (
    activityVersionId: Id,
    scopes: Array<{ learningModuleId: Id; emphasis?: string | null; notes?: string | null }>,
  ): Promise<ActivityVersionLearningModuleScopeDto[]> =>
    put<{ scopes: ActivityVersionLearningModuleScopeDto[] }>(
      `/api/activity-versions/${activityVersionId}/lm-scope`,
      { scopes },
    ).then((d) => d.scopes),

  // Activity Topic actions -----------------------------------------------------
  listActivityTopicActions: (activityVersionId: Id): Promise<ActivityVersionTopicActionWithSiblingsDto[]> =>
    get<{ topicActions: ActivityVersionTopicActionWithSiblingsDto[] }>(
      `/api/activity-versions/${activityVersionId}/topic-actions`,
    ).then((d) => d.topicActions),

  replaceActivityTopicActions: (
    activityVersionId: Id,
    actions: Array<{
      topicVersionId: Id;
      action: "introduced" | "practiced" | "assessed";
      notes?: string | null;
      provenance?: unknown;
    }>,
  ): Promise<ActivityVersionTopicActionWithSiblingsDto[]> =>
    put<{ topicActions: ActivityVersionTopicActionWithSiblingsDto[] }>(
      `/api/activity-versions/${activityVersionId}/topic-actions`,
      { actions },
    ).then((d) => d.topicActions),

  // Activity Topic scope --------------------------------------------------------
  listActivityTopicScope: (activityId: Id): Promise<ActivityTopicScopeDto[]> =>
    get<{ scopes: ActivityTopicScopeDto[] }>(`/api/activities/${activityId}/topic-scope`).then(
      (d) => d.scopes,
    ),

  replaceActivityTopicScope: (
    activityId: Id,
    scopes: Array<{ topicId: Id; notes?: string | null; provenance?: unknown }>,
  ): Promise<ActivityTopicScopeDto[]> =>
    put<{ scopes: ActivityTopicScopeDto[] }>(`/api/activities/${activityId}/topic-scope`, {
      scopes,
    }).then((d) => d.scopes),

  // Institutions / academic calendars -----------------------------------------
  listInstitutions: (): Promise<InstitutionDto[]> =>
    get<{ institutions: InstitutionDto[] }>("/api/institutions").then((d) => d.institutions),

  createInstitution: (input: CreateInstitutionRequest): Promise<InstitutionDto> =>
    post<{ institution: InstitutionDto }>("/api/institutions", input).then((d) => d.institution),

  listAcademicCalendars: (institutionId?: Id): Promise<AcademicCalendarDto[]> => {
    const qs = institutionId ? `?institutionId=${encodeURIComponent(institutionId)}` : "";
    return get<{ academicCalendars: AcademicCalendarDto[] }>(`/api/academic-calendars${qs}`).then(
      (d) => d.academicCalendars,
    );
  },

  createAcademicCalendar: (input: CreateAcademicCalendarRequest): Promise<AcademicCalendarDto> =>
    post<{ academicCalendar: AcademicCalendarDto }>("/api/academic-calendars", input).then(
      (d) => d.academicCalendar,
    ),

  listAcademicCalendarVersions: (academicCalendarId: Id): Promise<AcademicCalendarVersionDto[]> =>
    get<ListAcademicCalendarVersionsResponse>(`/api/academic-calendars/${academicCalendarId}/versions`).then(
      (d) => d.versions,
    ),

  createAcademicCalendarVersion: (
    academicCalendarId: Id,
    input: CreateAcademicCalendarVersionRequest,
  ): Promise<CreateAcademicCalendarVersionResponse> =>
    post<CreateAcademicCalendarVersionResponse>(
      `/api/academic-calendars/${academicCalendarId}/versions`,
      input,
    ),

  listInstitutionTerms: (academicCalendarId: Id): Promise<InstitutionTermDto[]> =>
    get<ListInstitutionTermsResponse>(`/api/academic-calendars/${academicCalendarId}/terms`).then(
      (d) => d.terms,
    ),

  findOrCreateInstitutionTerm: (
    academicCalendarId: Id,
    input: FindOrCreateInstitutionTermRequest,
  ): Promise<FindOrCreateInstitutionTermResponse> =>
    post<FindOrCreateInstitutionTermResponse>(`/api/academic-calendars/${academicCalendarId}/terms`, input),

  getAcademicCalendarVersion: (versionId: Id): Promise<CreateAcademicCalendarVersionResponse> =>
    get<CreateAcademicCalendarVersionResponse>(`/api/academic-calendar-versions/${versionId}`),

  // Courses -------------------------------------------------------------------
  listCourses: (): Promise<CourseDto[]> =>
    get<{ courses: CourseDto[] }>("/api/courses").then((d) => d.courses),

  loadDemoCourse: (): Promise<LoadDemoCourseResponse> =>
    post<LoadDemoCourseResponse>("/api/instructors/me/demo-course"),

  updateCourse: (id: Id, input: UpdateCourseRequest): Promise<CourseDto> =>
    patch<UpdateCourseResponse>(`/api/courses/${id}`, input).then((d) => d.course),

  getCourse: (id: Id): Promise<CourseDto> =>
    get<{ course: CourseDto }>(`/api/courses/${id}`).then((d) => d.course),

  createCourse: async (input: {
    title: string;
    titleIsPlaceholder?: boolean;
    number: string;
    numberIsPlaceholder?: boolean;
    description?: string | null;
    institutionIds?: Id[];
  }): Promise<CourseDto> => {
    const instructor = await _api.getCurrentInstructor();
    return post<{ course: CourseDto }>("/api/courses", {
      ...input,
      instructorId: instructor.id,
    }).then((d) => d.course);
  },

  listCourseInstitutions: (courseId: Id): Promise<InstitutionDto[]> =>
    get<{ institutions: InstitutionDto[] }>(`/api/courses/${courseId}/institutions`).then(
      (d) => d.institutions,
    ),

  replaceCourseInstitutions: (courseId: Id, institutionIds: Id[]): Promise<ReplaceCourseInstitutionsResponse> =>
    put<ReplaceCourseInstitutionsResponse>(`/api/courses/${courseId}/institutions`, { institutionIds }),

  runExemplarImport: (
    courseId: Id,
    input: { mode: "stage" | "preview" | "apply"; snapshot?: unknown },
  ): Promise<unknown> =>
    post<unknown>(`/api/courses/${courseId}/exemplar-import`, input),

  // Learning modules ----------------------------------------------------------
  listLearningModules: (courseId: Id): Promise<LearningModuleDto[]> =>
    get<{ learningModules: LearningModuleDto[] }>(`/api/courses/${courseId}/learning-modules`).then(
      (d) => d.learningModules,
    ),

  getLearningModule: (
    id: Id,
  ): Promise<{ learningModule: LearningModuleDto; currentVersion: LearningModuleVersionDto | null }> =>
    get<{ learningModule: LearningModuleDto; currentVersion: LearningModuleVersionDto | null }>(
      `/api/learning-modules/${id}`,
    ),

  listLearningModuleVersions: (learningModuleId: Id): Promise<LearningModuleVersionDto[]> =>
    get<{ versions: LearningModuleVersionDto[] }>(
      `/api/learning-modules/${learningModuleId}/versions`,
    ).then((d) => d.versions),

  createLearningModule: async (
    courseId: Id,
    stableCode: string,
    version: UpsertLearningModuleVersionRequest,
  ): Promise<{ learningModule: LearningModuleDto; currentVersion: LearningModuleVersionDto }> => {
    const instructor = await _api.getCurrentInstructor();
    return post<{ learningModule: LearningModuleDto; currentVersion: LearningModuleVersionDto }>(
      `/api/courses/${courseId}/learning-modules`,
      { stableCode, createdByInstructorId: instructor.id, version },
    );
  },

  createLearningModuleVersion: (
    learningModuleId: Id,
    version: UpsertLearningModuleVersionRequest,
  ): Promise<LearningModuleVersionDto> =>
    post<{ version: LearningModuleVersionDto }>(
      `/api/learning-modules/${learningModuleId}/versions`,
      version,
    ).then((d) => d.version),

  publishLearningModuleVersion: (versionId: Id): Promise<LearningModuleVersionDto> =>
    post<PublishLearningModuleVersionResponse>(
      `/api/learning-module-versions/${versionId}/publish`,
    ).then((d) => d.version),

  restoreLearningModuleVersion: async (
    learningModuleId: Id,
    versionId: Id,
    changeSummary?: string,
  ): Promise<LearningModuleVersionDto> => {
    const versions = await _api.listLearningModuleVersions(learningModuleId);
    const source = versions.find((v) => v.id === versionId);
    if (!source) throw new Error(`Version ${versionId} not found`);
    return _api.createLearningModuleVersion(learningModuleId, {
      title: source.title,
      description: source.description,
      studentDescription: source.studentDescription,
      learningObjectives: source.learningObjectives,
      notes: source.notes,
      defaultSequence: source.defaultSequence,
      changeSummary: changeSummary ?? `Restored from revision ${source.revision}`,
      topics: source.topics,
      activities: source.activities,
    });
  },

  // Topics -------------------------------------------------------------------
  listTopics: (courseId: Id): Promise<TopicDto[]> =>
    get<{ topics: TopicDto[] }>(`/api/courses/${courseId}/topics`).then((d) => d.topics),

  getTopic: (id: Id): Promise<{ topic: TopicDto; currentVersion: TopicVersionDto | null }> =>
    get<{ topic: TopicDto; currentVersion: TopicVersionDto | null }>(`/api/topics/${id}`),

  getTopicVersion: (id: Id): Promise<TopicVersionDto> =>
    get<{ version: TopicVersionDto }>(`/api/topic-versions/${id}`).then((d) => d.version),

  listTopicVersions: (topicId: Id): Promise<TopicVersionDto[]> =>
    get<{ versions: TopicVersionDto[] }>(`/api/topics/${topicId}/versions`).then((d) => d.versions),

  createTopic: async (
    courseId: Id,
    stableCode: string,
    version: UpsertTopicVersionRequest,
  ): Promise<{ topic: TopicDto; currentVersion: TopicVersionDto | null }> => {
    const instructor = await _api.getCurrentInstructor();
    return post<{ topic: TopicDto; currentVersion: TopicVersionDto }>(
      `/api/courses/${courseId}/topics`,
      { stableCode, createdByInstructorId: instructor.id, version },
    );
  },

  // Identity fields only — Topic placement flows through ActivityVersionTopicAction,
  // never a direct learningModuleId write (ADR-0002). The body is allowlisted so
  // stray fields cannot reach PATCH /api/topics/:id even past the type layer.
  updateTopic: (
    topicId: Id,
    input: { stableCode?: string; archivedAt?: string | null },
  ): Promise<{ topic: TopicDto; currentVersion: TopicVersionDto | null }> => {
    const body: { stableCode?: string; archivedAt?: string | null } = {};
    if (input.stableCode !== undefined) body.stableCode = input.stableCode;
    if (input.archivedAt !== undefined) body.archivedAt = input.archivedAt;
    return patch<{ topic: TopicDto; currentVersion: TopicVersionDto | null }>(
      `/api/topics/${topicId}`,
      body,
    );
  },

  createTopicVersion: (
    topicId: Id,
    version: UpsertTopicVersionRequest,
  ): Promise<TopicVersionDto> =>
    post<{ version: TopicVersionDto }>(`/api/topics/${topicId}/versions`, version).then((d) => d.version),

  listTopicPrerequisites: (courseId: Id): Promise<TopicPrerequisiteDto[]> =>
    get<{ prerequisites: TopicPrerequisiteDto[] }>(
      `/api/courses/${courseId}/topic-prerequisites`,
    ).then((d) => d.prerequisites),

  replaceTopicPrerequisites: (topicId: Id, prerequisiteTopicIds: Id[]): Promise<TopicPrerequisiteDto[]> =>
    put<{ prerequisites: TopicPrerequisiteDto[] }>(`/api/topics/${topicId}/prerequisites`, {
      prerequisiteTopicIds,
    }).then((d) => d.prerequisites),

  // Terms -------------------------------------------------------------------
  listTerms: (courseId?: Id): Promise<TermDto[]> => {
    const qs = courseId ? `?courseId=${encodeURIComponent(courseId)}` : "";
    return get<ListTermsResponse>(`/api/terms${qs}`).then((d) => d.terms);
  },

  getTerm: (id: Id): Promise<TermDto> =>
    get<{ term: TermDto }>(`/api/terms/${id}`).then((d) => d.term),

  previewTermCreation: (input: TermCreationInput): Promise<CreateTermPreviewResponse> =>
    post<CreateTermPreviewResponse>("/api/terms", { ...input, mode: "preview" }),

  applyTermCreation: (input: TermCreationInput): Promise<CreateTermApplyResponse> =>
    post<CreateTermApplyResponse>("/api/terms", { ...input, mode: "apply" }),

  transitionTerm: (id: Id, transition: TermLifecycleTransition, expectedStatus: TermStatus): Promise<TermDto> =>
    post<{ term: TermDto }>(`/api/terms/${id}/lifecycle`, { transition, expectedStatus }).then(
      (d) => d.term,
    ),

  previewCloneTerm: (
    sourceTermId: Id,
    input: {
      code: string;
      name: string;
      startDate: string;
      endDate: string;
      institutionId: Id;
      academicCalendarId: Id;
      meetingPattern: MeetingPatternDto;
      learningModuleVersionSelections?: Array<{
        termLearningModuleId: Id;
        plannedLearningModuleVersionId: Id;
      }>;
    },
  ): Promise<CloneTermPreviewResponse> =>
    post<CloneTermPreviewResponse>(`/api/terms/${sourceTermId}/clone`, { ...input, mode: "preview" }),

  applyCloneTerm: (
    sourceTermId: Id,
    input: {
      code: string;
      name: string;
      startDate: string;
      endDate: string;
      institutionId: Id;
      academicCalendarId: Id;
      meetingPattern: MeetingPatternDto;
      learningModuleVersionSelections?: Array<{
        termLearningModuleId: Id;
        plannedLearningModuleVersionId: Id;
      }>;
    },
  ): Promise<CloneTermApplyResponse> =>
    post<CloneTermApplyResponse>(`/api/terms/${sourceTermId}/clone`, { ...input, mode: "apply" }),

  previewTermCalendar: (
    termId: Id,
    meetingPatterns: TermCalendarPreviewResponse["calendarSlotCandidates"] extends never ? never : Array<{
      activityTypeVersionId: Id;
      label?: string | null;
      daysOfWeek: string[];
      startTimeLocal: string;
      endTimeLocal?: string | null;
      timeZone: string;
      startsOn: string;
      endsOn: string;
    }>,
    expectedPatternIds?: Id[],
  ): Promise<TermCalendarPreviewResponse> =>
    post<TermCalendarPreviewResponse>(`/api/terms/${termId}/calendar/preview`, expectedPatternIds ? { meetingPatterns, expectedPatternIds } : { meetingPatterns }),

  applyTermCalendar: (
    termId: Id,
    input: {
      previewToken: string;
      expectedCurrentCalendarSlotCount: number;
      meetingPatterns: Array<{
        activityTypeVersionId: Id;
        label?: string | null;
        daysOfWeek: string[];
        startTimeLocal: string;
        endTimeLocal?: string | null;
        timeZone: string;
        startsOn: string;
        endsOn: string;
      }>;
    },
  ): Promise<TermCalendarApplyResponse> =>
    post<TermCalendarApplyResponse>(`/api/terms/${termId}/calendar/apply`, input),

  listTermCalendarExceptions: (termId: Id): Promise<TermCalendarExceptionDto[]> =>
    get<ListTermCalendarExceptionsResponse>(`/api/terms/${termId}/calendar-exceptions`).then(
      (d) => d.exceptions,
    ),

  previewTermCalendarException: (termId: Id, input: TermCalendarExceptionPreviewRequest) =>
    post<TermCalendarExceptionPreviewResponse>(`/api/terms/${termId}/calendar-exceptions/preview`, input),

  applyTermCalendarException: (termId: Id, input: TermCalendarExceptionApplyRequest) =>
    post<TermCalendarExceptionApplyResponse>(`/api/terms/${termId}/calendar-exceptions/apply`, input),

  createTermCalendarException: (
    termId: Id,
    input: {
      action: "cancel" | "add" | "replace" | "modify";
      activityTypeVersionId?: Id | null;
      calendarSlotId?: Id | null;
      targetDate?: string | null;
      startsAt?: string | null;
      endsAt?: string | null;
      label?: string | null;
      reason?: string | null;
      provenance?: unknown;
    },
  ): Promise<TermCalendarExceptionDto> =>
    post<{ exception: TermCalendarExceptionDto }>(`/api/terms/${termId}/calendar-exceptions`, input).then(
      (d) => d.exception,
    ),

  updateTermCalendarException: (
    termId: Id,
    exceptionId: Id,
    input: UpdateTermCalendarExceptionRequest,
  ): Promise<TermCalendarExceptionDto> =>
    patch<{ exception: TermCalendarExceptionDto }>(
      `/api/terms/${termId}/calendar-exceptions/${exceptionId}`,
      input,
    ).then((d) => d.exception),

  deleteTermCalendarException: (termId: Id, exceptionId: Id): Promise<void> =>
    del(`/api/terms/${termId}/calendar-exceptions/${exceptionId}`).then(() => undefined),

  // Calendar slots -----------------------------------------------------------
  listCalendarSlots: (termId: Id): Promise<CalendarSlotDto[]> =>
    get<{ calendarSlots: CalendarSlotDto[] }>(`/api/terms/${termId}/calendar-slots`).then(
      (d) => d.calendarSlots,
    ),

  // Teaching-day swaps of the pinned calendar, including dates with no class slot.
  listTeachingDaySwaps: (termId: Id): Promise<CalendarSlotTeachingDaySwapDto[]> =>
    get<{ teachingDaySwaps?: CalendarSlotTeachingDaySwapDto[] }>(`/api/terms/${termId}/calendar-slots`).then(
      (d) => d.teachingDaySwaps ?? [],
    ),

  // Term learning modules (planned + delivered) -----------------------------
  listTermLearningModules: (termId: Id): Promise<TermLearningModuleDto[]> =>
    get<{ learningModules: TermLearningModuleDto[] }>(`/api/terms/${termId}/learning-modules`).then(
      (d) => d.learningModules,
    ),

  listTermActivities: (termId: Id): Promise<TermActivityDto[]> =>
    get<{ termActivities: TermActivityDto[] }>(`/api/terms/${termId}/activities`).then(
      (d) => d.termActivities,
    ),

  listTermActivitiesWithRevisions: (
    termId: Id,
  ): Promise<{
    termActivities: TermActivityDto[];
    revisionsByTermActivityId: NonNullable<import("@/lib/redesign-contract").ListTermActivitiesResponse["revisionsByTermActivityId"]>;
  }> => get<import("@/lib/redesign-contract").ListTermActivitiesResponse>(
    `/api/terms/${termId}/activities?include=revisions`,
  ).then((d) => ({
    termActivities: d.termActivities,
    revisionsByTermActivityId: d.revisionsByTermActivityId ?? {},
  })),

  previewMilestoneDating: (termId: Id, request: MilestoneDatingPreviewRequest = {}): Promise<MilestoneDatingPreviewResponse> =>
    post<MilestoneDatingPreviewResponse>(`/api/terms/${termId}/milestone-dating-preview`, request),
  applyMilestoneDating: (termId: Id, request: MilestoneDatingApplyRequest): Promise<MilestoneDatingApplyResponse> =>
    post<MilestoneDatingApplyResponse>(`/api/terms/${termId}/milestone-dating-apply`, request),
  previewMeetingPlacement: (termId: Id, request: MeetingPlacementPreviewRequest): Promise<MeetingPlacementPreviewResponse> =>
    post<MeetingPlacementPreviewResponse>(`/api/terms/${termId}/placement-preview`, request),
  applyMeetingPlacement: (termId: Id, request: MeetingPlacementApplyRequest): Promise<MeetingPlacementApplyResponse> =>
    post<MeetingPlacementApplyResponse>(`/api/terms/${termId}/placement-apply`, request),

  previewTermActivityAdoption: (
    termId: Id,
    request: TermAdoptionPreviewRequest,
  ): Promise<TermAdoptionPreviewResponse> =>
    post<TermAdoptionPreviewResponse>(`/api/terms/${termId}/adoption-preview`, request),

  applyTermActivityAdoption: (
    termId: Id,
    request: TermAdoptionApplyRequest,
  ): Promise<TermAdoptionApplyResponse> =>
    post<TermAdoptionApplyResponse>(`/api/terms/${termId}/adoption-apply`, request),

  getTermActivity: (id: Id): Promise<TermActivityDto> =>
    get<{ termActivity: TermActivityDto }>(`/api/term-activities/${id}`).then(
      (d) => d.termActivity,
    ),

  previewTermActivityRevision: (
    termActivityId: Id,
    request: TermActivityRevisionPreviewRequest,
  ): Promise<TermActivityRevisionPreviewResponse> =>
    post<TermActivityRevisionPreviewResponse>(
      `/api/term-activities/${termActivityId}/revision-preview`,
      request,
    ),

  applyTermActivityRevision: (
    termActivityId: Id,
    request: TermActivityRevisionApplyRequest,
  ): Promise<TermActivityRevisionApplyResponse> =>
    post<TermActivityRevisionApplyResponse>(
      `/api/term-activities/${termActivityId}/revision-apply`,
      request,
    ),

  getTermLearningModule: (id: Id): Promise<TermLearningModuleDto> =>
    get<{ termLearningModule: TermLearningModuleDto }>(`/api/term-learning-modules/${id}`).then(
      (d) => d.termLearningModule,
    ),

  adoptTermLearningModule: (
    termId: Id,
    input: { learningModuleId: Id; learningModuleVersionId: Id; sequence: number; notes?: string | null },
  ): Promise<TermLearningModuleDto> =>
    post<{ termLearningModule: TermLearningModuleDto }>(
      `/api/terms/${termId}/learning-modules`,
      input,
    ).then((d) => d.termLearningModule),

  updateTermLearningModule: (id: Id, patch_: { sequence?: number; notes?: string | null }): Promise<TermLearningModuleDto> =>
    patch<{ termLearningModule: TermLearningModuleDto }>(`/api/term-learning-modules/${id}`, patch_).then(
      (d) => d.termLearningModule,
    ),

  createDeliveredRevision: (
    termLearningModuleId: Id,
    request: CreateDeliveredRevisionRequest,
  ): Promise<CreateDeliveredRevisionResponse> =>
    post<CreateDeliveredRevisionResponse>(
      `/api/term-learning-modules/${termLearningModuleId}/delivered-revisions`,
      request,
    ),

  getPlannedDeliveredDiff: (termLearningModuleId: Id): Promise<PlannedDeliveredDiffResponse> =>
    get<PlannedDeliveredDiffResponse>(
      `/api/term-learning-modules/${termLearningModuleId}/planned-delivered-diff`,
    ),

  // Sessions ----------------------------------------------------------------
  listTermSessions: (termId: Id): Promise<SessionDto[]> =>
    get<{ sessions: SessionDto[] }>(`/api/terms/${termId}/sessions`).then((d) => d.sessions),

  getSession: (id: Id): Promise<SessionDto> =>
    get<{ session: SessionDto }>(`/api/sessions/${id}`).then((d) => d.session),

  // Coverage health / assessments / artifacts -------------------------------
  computeCoverageHealth: (termId: Id): Promise<CoverageHealthDto> =>
    get<{ termId: Id; health: CoverageHealthDto; issues: unknown[] }>(`/api/terms/${termId}/impact`).then(
      (d) => d.health,
    ),

  listTermAssessments: (termId: Id): Promise<AssessmentDto[]> =>
    get<{ assessments: AssessmentDto[] }>(`/api/terms/${termId}/assessments`).then(
      (d) => d.assessments,
    ),

  listArtifactsForTopicVersion: (topicVersionId: Id): Promise<ArtifactDto[]> =>
    get<ListArtifactsResponse>(
      `/api/artifacts?parentType=topic_version&topicVersionId=${encodeURIComponent(topicVersionId)}`,
    ).then((d) => d.artifacts),
};

// Proxy every method through the mock-injection layer so tests can override
// individual methods without replacing the entire client.
export const redesignApi: typeof _api = new Proxy(_api, {
  get(target, prop) {
    const key = prop as keyof typeof _api;
    const m = activeMock?.[key];
    return m ?? target[key];
  },
}) as typeof _api;

// Adoption previews include milestone counts and unresolved meeting links.
export type { TermAdoptionPreviewRequest, TermAdoptionPreviewResponse, TermActivityAdoptionCandidateDto } from "./redesign-contract";
