"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AcademicCalendarDto,
  AcademicCalendarPeriodDto,
  AcademicCalendarVersionDto,
  CalendarSlotCandidateDto,
  CalendarMaterializationConflictDto,
  CreateTermPreviewResponse,
  Id,
  InstitutionDto,
  InstitutionTermDto,
  MeetingPatternDto,
  TermDto,
  TermStartingSource,
} from "@/lib/redesign-contract";
import { redesignApi, type TermCreationInput } from "@/lib/redesign-api-client";
import { displayInstitutionName } from "@/lib/display-institution-name";
import { isValidTimeZone } from "@/lib/time-zone";
import ActionNotice from "./ActionNotice";
import InstitutionTermPicker, { InstitutionTermSource, type InstitutionTermPickerHandle } from "./InstitutionTermPicker";
import ScheduleEffectList from "./ScheduleEffectList";
import TermStartingPlanReview from "./TermStartingPlanPreview";
import MeetingPatternFields, {
  buildMeetingPatterns,
  patternsComplete,
  type MeetingPatternRows,
  type MeetingTypeOption,
} from "./MeetingPatternFields";
import {
  capacityBadgeClass,
  formatCapacitySourceLabel,
  formatInstructionalCapacityLabel,
  isCapacityAdvisory,
} from "./CalendarCapacityPresentation";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;

type FormData = {
  name: string;
  request: TermCreationInput;
};

type Props = {
  courseId: Id;
  institutions: InstitutionDto[];
  calendars: AcademicCalendarDto[];
  earlierTerms?: TermDto[];
  // The instructor's meeting Activity Types; each gets its own day and time fields.
  meetingTypes?: MeetingTypeOption[];
  onTermCreated: () => void;
  onResolveMissingInstitution?: () => void;
  onResolveMissingCalendar?: (institutionId: Id) => void;
  onAddMeetingType?: () => void;
  focusOnOpen?: boolean;
};

type PanelState =
  | { phase: "form"; submitting: boolean; error: string | null }
  | { phase: "preview"; preview: CreateTermPreviewResponse; formData: FormData; applying: boolean; error: string | null };

function buildMeetingPattern(selectedDays: string[]): MeetingPatternDto {
  return {
    roles: [
      {
        roleKey: "lecture",
        label: "Lecture",
        sessionType: "lecture",
        days: selectedDays,
      },
    ],
  };
}

function formatSlotTypeLabel(slotType: CalendarSlotCandidateDto["slotType"]) {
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

function formatProvenanceLabel(source: CalendarSlotCandidateDto["provenance"][number]["source"]) {
  switch (source) {
    case "academic_calendar_event":
      return "Academic calendar event";
    case "instructor_override":
      return "Instructor override";
    case "meeting_role_pattern":
      return "Meeting role pattern";
  }
}

export default function CreateTermPanel({
  courseId,
  institutions,
  calendars,
  earlierTerms = [],
  meetingTypes = [],
  onTermCreated,
  onResolveMissingInstitution,
  onResolveMissingCalendar,
  onAddMeetingType,
  focusOnOpen,
}: Props) {
  const pickerRef = useRef<InstitutionTermPickerHandle>(null);
  const meetingFieldsRef = useRef<HTMLFieldSetElement>(null);
  const timeZoneInput = () => meetingFieldsRef.current?.querySelector<HTMLElement>('[aria-label="Meeting time zone"]');
  const [termsLoad, setTermsLoad] = useState<{ calendarId: Id; failed: boolean } | null>(null);
  const initialInstitutionId = institutions.find((institution) => calendars.some((calendar) => calendar.institutionId === institution.id))?.id ?? institutions[0]?.id ?? "";
  const [institutionId, setInstitutionId] = useState(initialInstitutionId);
  const [academicCalendarId, setAcademicCalendarId] = useState("");
  const [startingOption, setStartingOption] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  // Default: select a named institution term. Manual dates remain for courses
  // whose institution has no shared calendar yet.
  const [manualDates, setManualDates] = useState(false);
  const [institutionTerms, setInstitutionTerms] = useState<InstitutionTermDto[]>([]);
  const [selectedTermName, setSelectedTermName] = useState("");
  const [patternRows, setPatternRows] = useState<MeetingPatternRows>({});
  const browserTimeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  // Editable. Starts from the Institution default when it has one, else the browser zone.
  const [timeZoneEdit, setTimeZoneEdit] = useState<string | null>(null);
  const institutionTimeZone = institutions.find((institution) => institution.id === institutionId)?.timeZone?.trim() || null;
  const timeZone = timeZoneEdit ?? institutionTimeZone ?? browserTimeZone;
  const timeZoneSource =
    timeZoneEdit !== null ? "edited" : institutionTimeZone ? "institution default" : "your browser";
  const [calendarVersion, setCalendarVersion] = useState<AcademicCalendarVersionDto | null>(null);
  const [calendarPeriods, setCalendarPeriods] = useState<AcademicCalendarPeriodDto[]>([]);
  const [applyOutcome, setApplyOutcome] = useState<string | null>(null);
  const [panelState, setPanelState] = useState<PanelState>({ phase: "form", submitting: false, error: null });

  const visibleCalendars = useMemo(
    () => calendars.filter((calendar) => calendar.institutionId === institutionId),
    [calendars, institutionId],
  );

  useEffect(() => {
    setInstitutionId(initialInstitutionId);
  }, [initialInstitutionId]);

  useEffect(() => {
    if (!visibleCalendars.some((calendar) => calendar.id === academicCalendarId)) {
      setAcademicCalendarId(visibleCalendars[0]?.id ?? "");
    }
  }, [academicCalendarId, visibleCalendars]);

  function toggleDay(day: string) {
    setSelectedDays((current) =>
      current.includes(day) ? current.filter((value) => value !== day) : [...current, day],
    );
  }

  const calendarVersionRequestRef = useRef(0);
  const termsRequestRef = useRef(0);

  async function loadInstitutionTerms(calendarId: Id, preferName?: string) {
    const requestId = ++termsRequestRef.current;
    setInstitutionTerms([]);
    setTermsLoad(null);
    if (!calendarId) return;
    try {
      const terms = await redesignApi.listInstitutionTerms(calendarId);
      if (requestId !== termsRequestRef.current) return;
      setInstitutionTerms(terms);
      setTermsLoad({ calendarId, failed: false });
      setSelectedTermName((current) =>
        terms.some((term) => term.name === (preferName ?? current)) ? (preferName ?? current) : (terms[0]?.name ?? ""),
      );
    } catch {
      if (requestId === termsRequestRef.current) setTermsLoad({ calendarId, failed: true });
    }
  }

  useEffect(() => {
    void loadInstitutionTerms(academicCalendarId);
    // Terms follow the selected calendar.
  }, [academicCalendarId]);

  const selectedTerm = institutionTerms.find((term) => term.name === selectedTermName) ?? null;
  const targetStart = manualDates ? startDate : selectedTerm?.instructionalStart;
  const sourceTerms = earlierTerms.filter(term => !term.archivedAt)
    .sort((left, right) => right.startDate.localeCompare(left.startDate));
  const selectedSource = sourceTerms.find(term => term.id === startingOption);
  const sourceStartsTooLate = (term: TermDto) => Boolean(targetStart && term.startDate >= targetStart);
  const invalidSource = Boolean(startingOption && startingOption !== "current" &&
    (!selectedSource || sourceStartsTooLate(selectedSource)));

  async function loadCalendarVersion(calendarId: Id) {
    // Generation guard: a newer selection invalidates any in-flight load, so a
    // slow response for a previously selected calendar can never overwrite the
    // version/periods shown for the current one.
    const requestId = ++calendarVersionRequestRef.current;
    setCalendarVersion(null);
    setCalendarPeriods([]);
    if (!calendarId) return;
    try {
      const versions = await redesignApi.listAcademicCalendarVersions(calendarId);
      const selectedVersion = [...versions].sort((left, right) => right.version - left.version)[0] ?? null;
      if (!selectedVersion) return;
      const detail = await redesignApi.getAcademicCalendarVersion(selectedVersion.id);
      if (requestId !== calendarVersionRequestRef.current) return;
      setCalendarVersion(detail.version);
      setCalendarPeriods(detail.periods);
    } catch {
      // Calendar detail is supplementary to the creation contract. The
      // server still validates and pins the selected calendar on preview/apply.
    }
  }

  function currentRequest(): TermCreationInput {
    const startFrom: TermStartingSource | undefined = startingOption === "current" ? { kind: "current" }
      : startingOption ? { kind: "earlier", sourceTermId: startingOption } : undefined;
    const startingPlan = startFrom ? { startFrom } : {};
    if (manualDates) {
      return {
        ...startingPlan,
        courseId,
        institutionId,
        academicCalendarId,
        code,
        name,
        startDate,
        endDate,
        meetingPattern: buildMeetingPattern(selectedDays),
      };
    }
    return {
      ...startingPlan,
      courseId,
      institutionId,
      academicCalendarId,
      code,
      name,
      // Pin the version shown to the instructor, even if a newer one appears before apply.
      institutionTerm: { name: selectedTermName, academicCalendarVersionId: selectedTerm?.academicCalendarVersionId ?? null },
      meetingPatterns: buildMeetingPatterns(meetingTypes, patternRows, timeZone.trim()),
    };
  }

  async function handlePreview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalidSource) return;
    setApplyOutcome(null);
    const request = currentRequest();
    const formData: FormData = { name, request };
    setPanelState({ phase: "form", submitting: true, error: null });
    try {
      const preview = await redesignApi.previewTermCreation(request);
      setPanelState({ phase: "preview", preview, formData, applying: false, error: null });
    } catch (err) {
      setPanelState({
        phase: "form",
        submitting: false,
        error: err instanceof Error ? err.message : "Preview failed.",
      });
    }
  }

  async function handleApply() {
    if (panelState.phase !== "preview" || panelState.applying) return;
    const { formData, preview } = panelState;
    const request = preview.startingPlan
      ? { ...formData.request, startingPlanToken: preview.startingPlan.previewToken }
      : formData.request;
    setPanelState({ ...panelState, applying: true, error: null });
    try {
      await redesignApi.applyTermCreation(request);
      setStartingOption("");
      setCode("");
      setName("");
      setStartDate("");
      setEndDate("");
      setSelectedDays([]);
      setPatternRows({});
      setPanelState({ phase: "form", submitting: false, error: null });
      setApplyOutcome(preview.startingPlan
        ? "Term and starting plan created."
        : "Term created. Calendar slots remain planning containers until activities are adopted and scheduled separately.");
      onTermCreated();
    } catch (err) {
      setPanelState({
        ...panelState,
        applying: false,
        error: err instanceof Error ? err.message : "Apply failed.",
      });
    }
  }

  function handleBackToForm() {
    setPanelState({ phase: "form", submitting: false, error: null });
  }

  const formDisabled =
    invalidSource ||
    institutions.length === 0 ||
    visibleCalendars.length === 0 ||
    (manualDates ? selectedDays.length === 0 : !selectedTerm || !patternsComplete(meetingTypes, patternRows) || !isValidTimeZone(timeZone.trim())) ||
    (panelState.phase === "form" && panelState.submitting);
  const missingInstitution = institutions.length === 0;
  const missingCalendar = visibleCalendars.length === 0;
  const missingDays = manualDates && selectedDays.length === 0;
  const missingTerm = !manualDates && !selectedTerm;
  const missingPatterns = !manualDates && !patternsComplete(meetingTypes, patternRows);
  const invalidTimeZone = !manualDates && !isValidTimeZone(timeZone.trim());
  const termsLoading = academicCalendarId && termsLoad?.calendarId !== academicCalendarId;
  const focusMeetingFields = () => meetingFieldsRef.current?.querySelector<HTMLElement>("input")?.focus();

  if (panelState.phase === "preview") {
    const { preview, applying, error } = panelState;
    const classDays = preview.calendarSlotCandidates.filter((s) => s.slotType === "class_day");
    const nonClassDays = preview.calendarSlotCandidates.filter((s) => s.slotType !== "class_day");
    const previewClassDays = classDays.slice(0, 10);
    const previewClassDayDates = new Set(previewClassDays.map((slot) => slot.date));
    const capacityAdvisories = classDays.filter(isCapacityAdvisory);
    const additionalCapacityAdvisories = capacityAdvisories.filter((slot) => !previewClassDayDates.has(slot.date));
    const hasBlockers = preview.conflicts.length > 0;

    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-slate-900">Preview: {panelState.formData.name}</h2>
          <p className="mt-1 text-sm text-slate-600">
            Review the proposed calendar before creating this term.
          </p>
        </div>

        {preview.startingPlan && <TermStartingPlanReview plan={preview.startingPlan} />}

        <dl className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-slate-50 p-3">
            <dt className="text-xs uppercase tracking-wide text-slate-500">Class days</dt>
            <dd className="mt-1 text-2xl font-semibold text-slate-900">{classDays.length}</dd>
          </div>
          <div className="rounded-2xl bg-slate-50 p-3">
            <dt className="text-xs uppercase tracking-wide text-slate-500">Non-class slots</dt>
            <dd className="mt-1 text-2xl font-semibold text-slate-900">{nonClassDays.length}</dd>
          </div>
          <div className="rounded-2xl bg-slate-50 p-3">
            <dt className="text-xs uppercase tracking-wide text-slate-500">Conflicts</dt>
            <dd className="mt-1 text-2xl font-semibold text-rose-700">{preview.conflicts.length}</dd>
          </div>
        </dl>

        {preview.calendarSource ? (
          <div className="mt-4">
            <InstitutionTermSource term={preview.calendarSource} />
            <div aria-label="Holidays and swaps for this offering" className="mt-3 rounded-xl border border-slate-200 p-3 text-sm">
              <p className="font-medium text-slate-800">Holidays and swaps for this offering</p>
              <ScheduleEffectList effects={preview.scheduleEffects ?? []} />
              {preview.skippedMeetings && preview.skippedMeetings.length > 0 ? (
                <ul className="mt-2 list-disc pl-4 text-xs text-slate-700">
                  {preview.skippedMeetings.map((skipped, index) => (
                    <li key={`${skipped.date}-${index}`}>{skipped.reason}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}

        {preview.warnings.length > 0 ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-sm font-medium text-amber-800">Warnings</p>
            <ul className="mt-2 list-disc pl-4 text-sm text-amber-700">
              {preview.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {preview.conflicts.length > 0 ? (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3">
            <ActionNotice title="Resolve calendar conflicts before creating the term" action={{
              label: "Edit term details", onClick: handleBackToForm,
            }} />
            <ul className="mt-2 list-disc pl-4 text-sm text-rose-700">
              {preview.conflicts.map((conflict: CalendarMaterializationConflictDto, i) => (
                <li key={i}>{conflict.message}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {classDays.length > 0 ? (
          <div className="mt-4">
            <p className="text-sm font-medium text-slate-700">Candidate class days (first 10)</p>
            <div className="mt-2 space-y-2">
              {previewClassDays.map((slot: CalendarSlotCandidateDto) => {
                if (!isCapacityAdvisory(slot)) {
                  return (
                    <div
                      key={slot.date}
                      aria-label={`Candidate class day ${slot.date}`}
                      className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700"
                    >
                      <span className="font-medium text-slate-900">{slot.date}</span>
                      <span className="uppercase tracking-wide text-slate-500">
                        {formatSlotTypeLabel(slot.slotType)}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-1 font-medium ${capacityBadgeClass(slot.instructionalCapacity)}`}
                        aria-label={`Instructional capacity: ${formatInstructionalCapacityLabel(slot.instructionalCapacity)}`}
                      >
                        {formatInstructionalCapacityLabel(slot.instructionalCapacity)}
                      </span>
                    </div>
                  );
                }

                return (
                  <article key={slot.date} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-slate-900">{slot.date}</p>
                        <p className="mt-1 text-xs uppercase tracking-wide text-slate-500">
                          {formatSlotTypeLabel(slot.slotType)}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2 py-1 text-xs font-medium ${capacityBadgeClass(slot.instructionalCapacity)}`}
                        aria-label={`Instructional capacity: ${formatInstructionalCapacityLabel(slot.instructionalCapacity)}`}
                      >
                        {formatInstructionalCapacityLabel(slot.instructionalCapacity)}
                      </span>
                    </div>

                    <div className="mt-3 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700">
                          Capacity source: {formatCapacitySourceLabel(slot.capacitySource)}
                        </span>
                        {slot.source ? (
                          <span className="rounded-full border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700">
                            Schedule source: {slot.source}
                          </span>
                        ) : null}
                      </div>

                      {slot.capacityReason ? <p className="text-sm text-slate-600">{slot.capacityReason}</p> : null}
                    </div>

                    {slot.provenance.length > 0 ? (
                      <ul className="mt-2 space-y-1 text-xs text-slate-500">
                        {slot.provenance.map((entry, index) => (
                          <li key={`${entry.source}-${entry.referenceId ?? "none"}-${index}`}>
                            <span className="font-medium text-slate-600">{formatProvenanceLabel(entry.source)}:</span>{" "}
                            {entry.detail}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </article>
                );
              })}
              {classDays.length > 10 ? (
                <span className="inline-flex rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-600">
                  +{classDays.length - 10} more
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {capacityAdvisories.length > 0 ? (
          <div className="mt-4">
            <p className="text-sm font-medium text-slate-700">Capacity advisories</p>
            <p className="mt-1 text-xs text-slate-500">
              {additionalCapacityAdvisories.length > 0
                ? `${additionalCapacityAdvisories.length} ${
                    additionalCapacityAdvisories.length === 1 ? "advisory" : "advisories"
                  } beyond the first ten are listed here.`
                : "All advisory class days are already visible in the first-ten preview above."}
            </p>
            {additionalCapacityAdvisories.length > 0 ? (
              <div className="mt-2 space-y-2">
                {additionalCapacityAdvisories.map((slot) => (
                  <article key={`advisory-${slot.date}`} className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-slate-900">{slot.date}</p>
                        <p className="mt-1 text-xs uppercase tracking-wide text-slate-500">
                          {formatSlotTypeLabel(slot.slotType)}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2 py-1 text-xs font-medium ${capacityBadgeClass(slot.instructionalCapacity)}`}
                        aria-label={`Instructional capacity: ${formatInstructionalCapacityLabel(slot.instructionalCapacity)}`}
                      >
                        {formatInstructionalCapacityLabel(slot.instructionalCapacity)}
                      </span>
                    </div>

                    <div className="mt-3 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700">
                          Capacity source: {formatCapacitySourceLabel(slot.capacitySource)}
                        </span>
                        {slot.source ? (
                          <span className="rounded-full border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700">
                            Schedule source: {slot.source}
                          </span>
                        ) : null}
                      </div>

                      {slot.capacityReason ? <p className="text-sm text-slate-600">{slot.capacityReason}</p> : null}
                    </div>

                    {slot.provenance.length > 0 ? (
                      <ul className="mt-2 space-y-1 text-xs text-slate-500">
                        {slot.provenance.map((entry, index) => (
                          <li key={`${entry.source}-${entry.referenceId ?? "none"}-${index}`}>
                            <span className="font-medium text-slate-600">{formatProvenanceLabel(entry.source)}:</span>{" "}
                            {entry.detail}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {error ? <p className="mt-3 text-sm text-rose-700" role="alert">{error}</p> : null}

        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={handleBackToForm}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
          >
            Back
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={hasBlockers || applying}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {applying ? "Creating..." : "Confirm and create term"}
          </button>
        </div>
      </div>
    );
  }

  const { submitting, error } = panelState;

  return (
    <form onSubmit={handlePreview} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-slate-900">Create Term</h2>
        <p className="mt-1 text-sm text-slate-600">
          Preview your meeting dates before creating the term.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="text-sm text-slate-700">
          <span className="mb-1 block font-medium">Institution <span className="text-rose-700">(required)</span></span>
          <select
            ref={focusOnOpen ? focusOnMount : undefined}
            aria-label="Institution"
            value={institutionId}
            onChange={(event) => setInstitutionId(event.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
            disabled={submitting}
          >
            {institutions.map((institution) => (
              <option key={institution.id} value={institution.id}>
                {displayInstitutionName(institution.name)}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm text-slate-700">
          <span className="mb-1 block font-medium">Academic Calendar <span className="text-rose-700">(required)</span></span>
          <select
            aria-label="Academic Calendar"
            value={academicCalendarId}
            onChange={(event) => {
              const nextCalendarId = event.target.value;
              setAcademicCalendarId(nextCalendarId);
              void loadCalendarVersion(nextCalendarId);
            }}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
            disabled={submitting || visibleCalendars.length === 0}
          >
            {visibleCalendars.map((calendar) => (
              <option key={calendar.id} value={calendar.id}>
                {calendar.name}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm text-slate-700">
          <span className="mb-1 block font-medium">Term Code <span className="text-rose-700">(required)</span></span>
          <input
            aria-label="Term Code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="SP27"
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
            required
          />
        </label>

        <label className="text-sm text-slate-700">
          <span className="mb-1 block font-medium">Display Name <span className="text-rose-700">(required)</span></span>
          <input
            aria-label="Display Name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Spring 2027"
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
            required
          />
        </label>

        {!manualDates && academicCalendarId && !termsLoading && !termsLoad?.failed ? (
          <InstitutionTermPicker
            ref={pickerRef}
            academicCalendarId={academicCalendarId}
            terms={institutionTerms}
            selectedName={selectedTermName}
            disabled={submitting}
            onSelect={setSelectedTermName}
            onCreated={(term) => {
              setInstitutionTerms((current) =>
                current.some((existing) => existing.name === term.name) ? current : [...current, term],
              );
              setSelectedTermName(term.name);
            }}
          />
        ) : null}

        {manualDates ? (
        <>
        <label className="text-sm text-slate-700">
          <span className="mb-1 block font-medium">Start Date <span className="text-rose-700">(required)</span></span>
          <input
            aria-label="Start Date"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
            required
          />
        </label>

        <label className="text-sm text-slate-700">
          <span className="mb-1 block font-medium">End Date <span className="text-rose-700">(required)</span></span>
          <input
            aria-label="End Date"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
            required
          />
        </label>
        </>
        ) : null}
      </div>

      <label className="mt-4 block text-sm text-slate-700">
        <span className="mb-1 block font-medium">Starting plan</span>
        <select
          aria-label="Starting plan"
          aria-invalid={invalidSource || undefined}
          aria-describedby={invalidSource ? "starting-plan-source-error" : undefined}
          value={startingOption}
          onChange={(event) => setStartingOption(event.target.value)}
          disabled={submitting}
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
        >
          <option value="">Start with an empty plan</option>
          {sourceTerms.map(term => (
            <option key={term.id} value={term.id} disabled={sourceStartsTooLate(term)}>Plan from {term.name}</option>
          ))}
          <option value="current">Adopt all Learning Modules at their current version</option>
        </select>
        {invalidSource && <span id="starting-plan-source-error" role="alert" className="mt-1 block text-rose-700">
          Choose a source Term that starts before the new Term.
        </span>}
      </label>

      {!manualDates && selectedTerm ? <InstitutionTermSource term={selectedTerm} /> : null}

      <button
        type="button"
        onClick={() => setManualDates((current) => !current)}
        className="mt-3 text-xs text-slate-600 underline"
      >
        {manualDates ? "Use an institution term instead" : "Enter dates manually instead"}
      </button>

      {calendarVersion ? (
        <section aria-label="Selected calendar version" className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-3">
          <p className="text-sm font-medium text-slate-900">
            Calendar version {calendarVersion.version}: {calendarVersion.name}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            This term preview uses this institution calendar version; later calendar changes do not silently rewrite the term.
          </p>
          {calendarPeriods.filter((period) => period.kind === "special_schedule").length > 0 ? (
            <div className="mt-3 rounded-lg border border-violet-200 bg-violet-50 p-3">
              <p className="text-sm font-medium text-violet-900">Special and finals schedules</p>
              <p className="mt-1 text-xs text-violet-800">Alternate meeting times can be set on the Term calendar once the Term exists.</p>
              <ul className="mt-2 space-y-1 text-xs text-violet-900">
                {calendarPeriods.filter((period) => period.kind === "special_schedule").map((period) => (
                  <li key={period.id}>{period.label}: {period.startsOn} – {period.endsOn}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      {!manualDates ? (
        <fieldset ref={meetingFieldsRef} className="mt-4">
          <legend className="text-sm font-medium text-slate-700">Meeting Patterns <span className="text-rose-700">(required)</span></legend>
          <p className="mt-1 text-xs text-slate-500">
            Choose the days and times for each meeting type. Holidays and teaching-day swaps from the institution term apply on top.
            One-off changes to this course&apos;s meetings are made on its Term calendar.
          </p>
          {meetingTypes.length > 0
            ? <MeetingPatternFields types={meetingTypes} rows={patternRows} timeZone={timeZone} onChange={setPatternRows} onTimeZoneChange={setTimeZoneEdit} timeZoneSource={timeZoneSource} />
            : <ActionNotice {...(onAddMeetingType
              ? { action: { label: "Add a meeting Activity Type", onClick: onAddMeetingType } }
              : { reason: "This Course has no enabled meeting Activity Type. You can enter dates manually." })} />}

        </fieldset>
      ) : (
      <fieldset ref={meetingFieldsRef} className="mt-4">
        <legend className="text-sm font-medium text-slate-700">Meeting Pattern <span className="text-rose-700">(required)</span></legend>
        <p className="mt-1 text-xs text-slate-500">Select the weekdays when lecture sessions meet.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {WEEKDAYS.map((day) => {
            const checked = selectedDays.includes(day);
            return (
              <label
                key={day}
                className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm ${
                  checked
                    ? "border-sky-300 bg-sky-50 text-sky-800"
                    : "border-slate-300 bg-white text-slate-700"
                }`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={checked}
                  onChange={() => toggleDay(day)}
                />
                {day}
              </label>
            );
          })}
        </div>
      </fieldset>
      )}

      {error ? <p className="mt-3 text-sm text-rose-700" role="alert">{error}</p> : null}
      {applyOutcome ? <p className="mt-3 text-sm text-emerald-700" aria-live="polite">{applyOutcome}</p> : null}

      <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
        {formDisabled && !submitting ? (
          <div role="status" className="flex flex-wrap items-center gap-2">
            {missingInstitution ? <ActionNotice title="Before previewing" {...(onResolveMissingInstitution
              ? { action: { label: "Link an institution to create a term", onClick: onResolveMissingInstitution } }
              : { reason: "This Course needs an institution. Linking is unavailable here." })} />
              : missingCalendar ? <ActionNotice title="Before previewing" {...(onResolveMissingCalendar
                ? { action: { label: "Create an academic calendar", onClick: () => onResolveMissingCalendar(institutionId) } }
                : { reason: "This institution needs an academic calendar. Calendar creation is unavailable here." })} />
              : missingDays ? <ActionNotice title="Before previewing" action={{ label: "Select at least one meeting day", onClick: focusMeetingFields }} />
              : missingTerm ? termsLoading ? <p className="text-sm text-slate-600">Loading institution terms…</p>
                : termsLoad?.failed ? <ActionNotice title="Unable to load institution terms" action={{
                  label: "Retry institution terms", onClick: () => void loadInstitutionTerms(academicCalendarId),
                }} />
                : <ActionNotice title="Before previewing" action={{
                  label: "Select or add an institution term", onClick: () => pickerRef.current?.focus(),
                }} />
              : missingPatterns && meetingTypes.length > 0 ? <ActionNotice title="Before previewing" action={{
                label: "Set a day, start time, and end time for at least one meeting type", onClick: focusMeetingFields,
              }} />
              : invalidTimeZone ? <ActionNotice title="Before previewing" action={{
                label: "Enter a valid time zone", onClick: () => timeZoneInput()?.focus(),
              }} /> : null}
          </div>
        ) : null}
        <button
          type="submit"
          disabled={formDisabled}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {submitting ? "Previewing..." : "Preview term"}
        </button>
      </div>
    </form>
  );
}

function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}
