// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { setMockBackend } from "@/lib/redesign-api-client";
import CreateTermPanel from "./CreateTermPanel";

const institutions = [
  { id: "inst-1", name: "UC Berkeley", shortName: "Berkeley", canonicalUri: null, archivedAt: null },
  { id: "inst-2", name: "Extension", shortName: "Extension", canonicalUri: null, archivedAt: null },
];
const calendars = [
  {
    id: "cal-1",
    institutionId: "inst-1",
    name: "2026-27",
    academicYear: "2026-27",
    version: 1,
    sourceUri: null,
    publishedAt: null,
    archivedAt: null,
  },
  {
    id: "cal-2",
    institutionId: "inst-2",
    name: "2026 Extension",
    academicYear: "2026",
    version: 1,
    sourceUri: null,
    publishedAt: null,
    archivedAt: null,
  },
];

describe("CreateTermPanel", () => {
  const onTermCreated = vi.fn();
  const previewTermCreation = vi.fn().mockResolvedValue({
    kind: "preview",
    calendarSlotCandidates: Array.from({ length: 13 }, (_, index) => {
      const date = `2027-01-${String(index + 1).padStart(2, "0")}`;
      const advisoryByDate: Record<
        string,
        {
          instructionalCapacity: "reduced_engagement" | "recovery" | "assessment_period";
          capacitySource: "heuristic" | "instructor_override";
          capacityReason: string;
          provenance: Array<{
            source: "academic_calendar_event" | "instructor_override" | "meeting_role_pattern";
            referenceId: string | null;
            detail: string;
          }>;
        }
      > = {
        "2027-01-03": {
          instructionalCapacity: "reduced_engagement",
          capacitySource: "heuristic",
          capacityReason: "Reduced capacity before the midterm break.",
          provenance: [
            {
              source: "academic_calendar_event",
              referenceId: "event-1",
              detail: "Break day on 2027-01-05.",
            },
            {
              source: "meeting_role_pattern",
              referenceId: null,
              detail: "Lecture role remains scheduled on adjacent class days.",
            },
          ],
        },
        "2027-01-06": {
          instructionalCapacity: "recovery",
          capacitySource: "instructor_override",
          capacityReason: "Recovery class after the break week.",
          provenance: [
            {
              source: "instructor_override",
              referenceId: null,
              detail: "Instructor override keeps the class meeting after the break.",
            },
          ],
        },
        "2027-01-11": {
          instructionalCapacity: "assessment_period",
          capacitySource: "instructor_override",
          capacityReason: "Assessment period session with tightened instructional load.",
          provenance: [
            {
              source: "instructor_override",
              referenceId: null,
              detail: "Instructor override marks the assessment period advisory.",
            },
          ],
        },
        "2027-01-12": {
          instructionalCapacity: "reduced_engagement",
          capacitySource: "heuristic",
          capacityReason: "Reduced capacity as the term closes.",
          provenance: [
            {
              source: "academic_calendar_event",
              referenceId: "event-2",
              detail: "Finals week begins on 2027-01-13.",
            },
            {
              source: "meeting_role_pattern",
              referenceId: null,
              detail: "Lecture role remains scheduled on the last class day.",
            },
          ],
        },
      };
      const advisory = advisoryByDate[date];

      return {
        date,
        slotType: "class_day" as const,
        label: null,
        source: "meeting_roles:lecture",
        academicCalendarEventId: null,
        meetingRoleKeys: ["lecture"],
        meetingRoleLabels: ["Lecture"],
        instructionalCapacity: advisory?.instructionalCapacity ?? "normal",
        capacitySource: advisory?.capacitySource ?? "baseline",
        capacityReason: advisory?.capacityReason ?? "No explicit break-proximity signal in the calendar.",
        provenance:
          advisory?.provenance ?? [
            {
              source: "meeting_role_pattern" as const,
              referenceId: null,
              detail: "Lecture role remains scheduled on the class day.",
            },
          ],
      };
    }),
    conflicts: [],
    warnings: [],
  });
  const applyTermCreation = vi.fn().mockResolvedValue({
    kind: "applied",
    term: { id: "term-1", courseId: "course-1", institutionId: "inst-2", academicCalendarId: "cal-2", code: "SP27", name: "Spring 2027", startDate: "2027-01-19", endDate: "2027-05-07", meetingPattern: null, status: "planned", closedAt: null, clonedFromId: null, archivedAt: null },
    calendarSlotCount: 2,
    warnings: [],
  });
  const listAcademicCalendarVersions = vi.fn().mockResolvedValue([
    { id: "cal-version-2", academicCalendarId: "cal-2", version: 2, name: "Extension calendar 2026", academicYear: "2026", sourceUri: null, publishedAt: "2026-01-01T00:00:00Z", archivedAt: null },
  ]);
  const getAcademicCalendarVersion = vi.fn().mockResolvedValue({
    version: { id: "cal-version-2", academicCalendarId: "cal-2", version: 2, name: "Extension calendar 2026", academicYear: "2026", sourceUri: null, publishedAt: "2026-01-01T00:00:00Z", archivedAt: null },
    events: [],
    periods: [{ id: "period-finals", academicCalendarVersionId: "cal-version-2", kind: "special_schedule", label: "Final examinations", startsOn: "2027-05-10", endsOn: "2027-05-14" }],
  });

  beforeEach(() => {
    setMockBackend({ previewTermCreation, applyTermCreation, listAcademicCalendarVersions, getAcademicCalendarVersion });
  });

  afterEach(() => {
    setMockBackend(null);
    vi.clearAllMocks();
  });

  it("filters calendars by institution and shows a preview before applying", async () => {
    render(
      <CreateTermPanel
        courseId="course-1"
        institutions={institutions}
        calendars={calendars}
        onTermCreated={onTermCreated}
      />,
    );

    fireEvent.change(screen.getByLabelText("Institution"), { target: { value: "inst-2" } });
    await waitFor(() => {
      expect(screen.getByLabelText("Academic Calendar")).toHaveValue("cal-2");
    });
    fireEvent.click(screen.getByRole("button", { name: "Enter dates manually instead" }));

    fireEvent.change(screen.getByLabelText("Term Code"), { target: { value: "SP27" } });
    fireEvent.change(screen.getByLabelText("Display Name"), { target: { value: "Spring 2027" } });
    fireEvent.change(screen.getByLabelText("Start Date"), { target: { value: "2027-01-19" } });
    fireEvent.change(screen.getByLabelText("End Date"), { target: { value: "2027-05-07" } });
    fireEvent.click(screen.getByText("Fri"));
    fireEvent.click(screen.getByRole("button", { name: "Preview term" }));

    await waitFor(() => {
      expect(previewTermCreation).toHaveBeenCalledWith({
        courseId: "course-1",
        institutionId: "inst-2",
        academicCalendarId: "cal-2",
        code: "SP27",
        name: "Spring 2027",
        startDate: "2027-01-19",
        endDate: "2027-05-07",
        meetingPattern: { roles: [{ roleKey: "lecture", label: "Lecture", sessionType: "lecture", days: ["Fri"] }] },
      });
    });

    // Preview panel is shown
    await waitFor(() => {
      expect(screen.getByText("Preview: Spring 2027")).toBeInTheDocument();
      expect(screen.getByText("Confirm and create term")).toBeInTheDocument();
      expect(screen.getByText("Capacity advisories")).toBeInTheDocument();
    });

    const firstAdvisoryCard = screen.getByText("2027-01-03").closest("article");
    expect(firstAdvisoryCard).not.toBeNull();
    if (!firstAdvisoryCard) throw new Error("Expected the first advisory card to exist.");
    expect(within(firstAdvisoryCard).getByText("Capacity source: Heuristic")).toBeInTheDocument();
    expect(within(firstAdvisoryCard).getByText("Schedule source: meeting_roles:lecture")).toBeInTheDocument();
    expect(within(firstAdvisoryCard).getByText("Reduced capacity before the midterm break.")).toBeInTheDocument();

    const baselinePreviewRow = screen.getByLabelText("Candidate class day 2027-01-01");
    const baselinePreviewWithin = within(baselinePreviewRow);
    expect(baselinePreviewWithin.getByText("Normal capacity")).toBeInTheDocument();
    expect(baselinePreviewWithin.queryByText("Capacity source:")).not.toBeInTheDocument();
    expect(baselinePreviewWithin.queryByText("Schedule source:")).not.toBeInTheDocument();
    expect(
      baselinePreviewWithin.queryByText("No explicit break-proximity signal in the calendar."),
    ).not.toBeInTheDocument();
    expect(baselinePreviewWithin.queryByText("Meeting role pattern:")).not.toBeInTheDocument();

    const advisoriesSection = screen.getByText("Capacity advisories").closest("div");
    expect(advisoriesSection).not.toBeNull();
    if (!advisoriesSection) throw new Error("Expected the capacity advisories section to exist.");
    const advisoriesWithin = within(advisoriesSection);
    const laterAdvisoryCard = advisoriesWithin.getByText("2027-01-11").closest("article");
    expect(laterAdvisoryCard).not.toBeNull();
    if (!laterAdvisoryCard) throw new Error("Expected the later advisory card to exist.");
    expect(within(laterAdvisoryCard).getByText("Capacity source: Instructor override")).toBeInTheDocument();
    expect(within(laterAdvisoryCard).getByText("Schedule source: meeting_roles:lecture")).toBeInTheDocument();
    expect(within(laterAdvisoryCard).getByText("Assessment period session with tightened instructional load.")).toBeInTheDocument();
    expect(advisoriesWithin.queryByText("2027-01-03")).not.toBeInTheDocument();
    expect(advisoriesWithin.queryByText("2027-01-13")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Confirm and create term"));

    await waitFor(() => {
      expect(applyTermCreation).toHaveBeenCalled();
      expect(onTermCreated).toHaveBeenCalled();
    });
  });

  it("shows conflicts and disables apply when there are blockers", async () => {
    previewTermCreation.mockResolvedValueOnce({
      kind: "preview",
      calendarSlotCandidates: [],
      conflicts: [{ code: "date_order", date: null, meetingRoleKey: null, message: "Start date must be before end date." }],
      warnings: [],
    });

    render(
      <CreateTermPanel
        courseId="course-1"
        institutions={institutions}
        calendars={calendars}
        onTermCreated={onTermCreated}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Enter dates manually instead" }));
    fireEvent.change(screen.getByLabelText("Term Code"), { target: { value: "FA27" } });
    fireEvent.change(screen.getByLabelText("Display Name"), { target: { value: "Fall 2027" } });
    fireEvent.change(screen.getByLabelText("Start Date"), { target: { value: "2027-12-01" } });
    fireEvent.change(screen.getByLabelText("End Date"), { target: { value: "2027-08-01" } });
    fireEvent.click(screen.getByText("Mon"));
    fireEvent.click(screen.getByRole("button", { name: "Preview term" }));

    await waitFor(() => {
      expect(screen.getByText("Start date must be before end date.")).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Confirm and create term" })).toBeDisabled();
  });

  it("presents the selected calendar version and special periods separately from regular meetings", async () => {
    render(<CreateTermPanel courseId="course-1" institutions={institutions} calendars={calendars} onTermCreated={onTermCreated} />);

    fireEvent.change(screen.getByLabelText("Institution"), { target: { value: "inst-2" } });
    await waitFor(() => expect(screen.getByLabelText("Academic Calendar")).toHaveValue("cal-2"));
    fireEvent.change(screen.getByLabelText("Academic Calendar"), { target: { value: "cal-2" } });

    await waitFor(() => {
      expect(screen.getByText("Calendar version 2: Extension calendar 2026")).toBeInTheDocument();
      expect(screen.getByText("Special and finals schedules")).toBeInTheDocument();
      expect(screen.getByText(/Final examinations: 2027-05-10/)).toBeInTheDocument();
    });
    expect(getAcademicCalendarVersion).toHaveBeenCalledWith("cal-version-2");
  });

  it("ignores a stale calendar-version response after a newer selection", async () => {
    let resolveStaleList: (value: unknown) => void = () => {};
    const staleList = new Promise((resolve) => { resolveStaleList = resolve; });
    listAcademicCalendarVersions.mockImplementation(async (calendarId: string) =>
      calendarId === "cal-1"
        ? staleList
        : [{ id: "cal-version-2", academicCalendarId: "cal-2", version: 2, name: "Extension calendar 2026", academicYear: "2026", sourceUri: null, publishedAt: "2026-01-01T00:00:00Z", archivedAt: null }],
    );
    getAcademicCalendarVersion.mockImplementation(async (versionId: string) =>
      versionId === "cal-version-1"
        ? {
            version: { id: "cal-version-1", academicCalendarId: "cal-1", version: 1, name: "Stale calendar", academicYear: "2026-27", sourceUri: null, publishedAt: null, archivedAt: null },
            events: [],
            periods: [],
          }
        : {
            version: { id: "cal-version-2", academicCalendarId: "cal-2", version: 2, name: "Extension calendar 2026", academicYear: "2026", sourceUri: null, publishedAt: "2026-01-01T00:00:00Z", archivedAt: null },
            events: [],
            periods: [],
          },
    );

    render(<CreateTermPanel courseId="course-1" institutions={institutions} calendars={calendars} onTermCreated={onTermCreated} />);

    fireEvent.change(screen.getByLabelText("Academic Calendar"), { target: { value: "cal-1" } });
    fireEvent.change(screen.getByLabelText("Institution"), { target: { value: "inst-2" } });
    fireEvent.change(screen.getByLabelText("Academic Calendar"), { target: { value: "cal-2" } });

    await waitFor(() => {
      expect(screen.getByText("Calendar version 2: Extension calendar 2026")).toBeInTheDocument();
    });

    resolveStaleList([
      { id: "cal-version-1", academicCalendarId: "cal-1", version: 1, name: "Stale calendar", academicYear: "2026-27", sourceUri: null, publishedAt: null, archivedAt: null },
    ]);
    await waitFor(() => expect(getAcademicCalendarVersion).toHaveBeenCalledWith("cal-version-1"));

    expect(screen.getByText("Calendar version 2: Extension calendar 2026")).toBeInTheDocument();
    expect(screen.queryByText(/Stale calendar/)).not.toBeInTheDocument();

    listAcademicCalendarVersions.mockResolvedValue([
      { id: "cal-version-2", academicCalendarId: "cal-2", version: 2, name: "Extension calendar 2026", academicYear: "2026", sourceUri: null, publishedAt: "2026-01-01T00:00:00Z", archivedAt: null },
    ]);
    getAcademicCalendarVersion.mockResolvedValue({
      version: { id: "cal-version-2", academicCalendarId: "cal-2", version: 2, name: "Extension calendar 2026", academicYear: "2026", sourceUri: null, publishedAt: "2026-01-01T00:00:00Z", archivedAt: null },
      events: [],
      periods: [{ id: "period-finals", academicCalendarVersionId: "cal-version-2", kind: "special_schedule", label: "Final examinations", startsOn: "2027-05-10", endsOn: "2027-05-14" }],
    });
  });

  it("keeps the form usable when calendar-version detail fails to load", async () => {
    listAcademicCalendarVersions.mockRejectedValueOnce(new Error("calendar service down"));

    render(<CreateTermPanel courseId="course-1" institutions={institutions} calendars={calendars} onTermCreated={onTermCreated} />);

    fireEvent.change(screen.getByLabelText("Institution"), { target: { value: "inst-2" } });
    fireEvent.change(screen.getByLabelText("Academic Calendar"), { target: { value: "cal-2" } });

    await waitFor(() => expect(listAcademicCalendarVersions).toHaveBeenCalled());
    expect(screen.queryByText(/Calendar version/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Academic Calendar")).toHaveValue("cal-2");
    fireEvent.change(screen.getByLabelText("Term Code"), { target: { value: "SP27" } });
    expect(screen.getByLabelText("Term Code")).toHaveValue("SP27");
  });

  it("shows the missing institution reason beside the disabled preview control", () => {
    const resolveInstitution = vi.fn();
    render(<CreateTermPanel courseId="course-1" institutions={[]} calendars={[]} onTermCreated={onTermCreated} onResolveMissingInstitution={resolveInstitution} />);
    expect(screen.getByRole("status")).toHaveTextContent(/link an institution/i);
    expect(screen.getByRole("button", { name: "Preview term" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Link an institution to create a term" }));
    expect(resolveInstitution).toHaveBeenCalledOnce();
  });

  it("shows the missing calendar reason beside the disabled preview control", () => {
    const resolveCalendar = vi.fn();
    render(<CreateTermPanel courseId="course-1" institutions={institutions} calendars={[]} onTermCreated={onTermCreated} onResolveMissingCalendar={resolveCalendar} />);
    expect(screen.getByRole("status")).toHaveTextContent(/create an academic calendar/i);
    expect(screen.getByRole("button", { name: "Preview term" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Create an academic calendar" }));
    expect(resolveCalendar).toHaveBeenCalledOnce();
  });

  it("shows the missing meeting-days reason beside the disabled preview control", () => {
    render(<CreateTermPanel courseId="course-1" institutions={institutions} calendars={calendars} onTermCreated={onTermCreated} />);
    fireEvent.click(screen.getByRole("button", { name: "Enter dates manually instead" }));
    expect(screen.getByText(/select at least one meeting day/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview term" })).toBeDisabled();
  });
});

describe("CreateTermPanel with a shared institution term", () => {
  const onTermCreated = vi.fn();
  const springTerm = {
    name: "Spring 2027",
    academicCalendarId: "cal-1",
    academicCalendarName: "2026-27",
    academicCalendarVersionId: "ver-3",
    version: 3,
    academicYear: "2026-27",
    instructionalStart: "2027-02-08",
    instructionalEnd: "2027-02-26",
    finalsStart: "2027-03-01",
    finalsEnd: "2027-03-02",
    breaks: [{ id: "b1", label: "Spring recess", startsOn: "2027-02-22", endsOn: "2027-02-23" }],
    holidays: [{ id: "h1", label: "Presidents Day", startsOn: "2027-02-15", endsOn: "2027-02-15" }],
    swaps: [{ id: "s1", date: "2027-02-16", effectiveWeekday: 1, label: "Monday schedule" }],
  };
  const meetingTypes = [
    { activityTypeVersionId: "type-lecture", label: "Lecture" },
    { activityTypeVersionId: "type-lab", label: "Lab" },
  ];
  const listInstitutionTerms = vi.fn();
  const findOrCreateInstitutionTerm = vi.fn();
  const previewTermCreation = vi.fn();
  const applyTermCreation = vi.fn();

  beforeEach(() => {
    listInstitutionTerms.mockResolvedValue([springTerm]);
    previewTermCreation.mockResolvedValue({
      kind: "preview",
      calendarSlotCandidates: [],
      conflicts: [],
      warnings: [],
      calendarSource: springTerm,
      scheduleEffects: [
        { date: "2027-02-16", label: "Monday schedule", actualWeekday: 2, effectiveWeekday: 1, meets: ["Lecture"], gained: ["Lecture"], skipped: [], blockedBy: null },
      ],
      skippedMeetings: [{ date: "2027-02-15", reason: "Meeting pattern on 2027-02-15 is blocked by holiday" }],
    });
    applyTermCreation.mockResolvedValue({ kind: "applied", term: {}, calendarSlotCount: 3, warnings: [] });
    setMockBackend({
      listInstitutionTerms,
      findOrCreateInstitutionTerm,
      previewTermCreation,
      applyTermCreation,
      listAcademicCalendarVersions: vi.fn().mockResolvedValue([]),
      getAcademicCalendarVersion: vi.fn(),
    });
  });

  afterEach(() => {
    setMockBackend(null);
    vi.clearAllMocks();
  });

  function renderPanel() {
    return render(
      <CreateTermPanel courseId="course-1" institutions={institutions} calendars={calendars} meetingTypes={meetingTypes} onTermCreated={onTermCreated} />,
    );
  }

  it("shows inherited dates and source instead of asking for dates, and previews holidays and swaps", async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByLabelText("Institution Term")).toHaveValue("Spring 2027"));
    expect(screen.queryByLabelText("Start Date")).not.toBeInTheDocument();

    const source = screen.getByLabelText("Institution term dates");
    expect(within(source).getByText("Spring 2027: 2027-02-08 to 2027-02-26")).toBeInTheDocument();
    expect(within(source).getByText(/Source: 2026-27 calendar, version 3/)).toBeInTheDocument();
    expect(within(source).getByText(/Holiday: Presidents Day/)).toBeInTheDocument();
    expect(within(source).getByText(/Break: Spring recess \(2027-02-22 to 2027-02-23\)/)).toBeInTheDocument();
    expect(within(source).getByText(/2027-02-16 follows the Monday schedule/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Term Code"), { target: { value: "SP27" } });
    fireEvent.change(screen.getByLabelText("Display Name"), { target: { value: "Spring 2027" } });
    expect(screen.getByRole("button", { name: "Preview term" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Lecture Mon"));
    fireEvent.change(screen.getByLabelText("Lecture start time"), { target: { value: "09:00" } });
    fireEvent.change(screen.getByLabelText("Lecture end time"), { target: { value: "10:15" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview term" }));

    await waitFor(() => expect(previewTermCreation).toHaveBeenCalled());
    const request = previewTermCreation.mock.calls[0]![0];
    expect(request).toMatchObject({
      courseId: "course-1",
      institutionId: "inst-1",
      academicCalendarId: "cal-1",
      code: "SP27",
      institutionTerm: { name: "Spring 2027", academicCalendarVersionId: "ver-3" },
      meetingPatterns: [
        { activityTypeVersionId: "type-lecture", label: "Lecture", daysOfWeek: ["monday"], startTimeLocal: "09:00", endTimeLocal: "10:15" },
      ],
    });
    expect(request.startDate).toBeUndefined();

    const effects = await screen.findByLabelText("Holidays and swaps for this offering");
    expect(within(effects).getByText(/2027-02-16 \(Tuesday\) follows the Monday schedule: adds Lecture/)).toBeInTheDocument();
    expect(within(effects).getByText(/blocked by holiday/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("Confirm and create term"));
    await waitFor(() => expect(applyTermCreation).toHaveBeenCalledWith(request));
    expect(onTermCreated).toHaveBeenCalled();
  });

  it("adds a new institution term once and selects it for this course", async () => {
    listInstitutionTerms.mockResolvedValue([]);
    findOrCreateInstitutionTerm.mockResolvedValue({ term: { ...springTerm, name: "Fall 2027", instructionalStart: "2027-09-01", instructionalEnd: "2027-12-10", breaks: [], holidays: [], swaps: [] }, created: true });
    renderPanel();
    await waitFor(() => expect(screen.getByLabelText("Institution Term")).toBeDisabled());

    fireEvent.click(screen.getByRole("button", { name: "Add a new institution term" }));
    fireEvent.change(screen.getByLabelText("Term name"), { target: { value: "Fall 2027" } });
    fireEvent.change(screen.getByLabelText("Instructional start"), { target: { value: "2027-09-01" } });
    fireEvent.change(screen.getByLabelText("Instructional end"), { target: { value: "2027-12-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Add teaching-day swap" }));
    fireEvent.change(screen.getByLabelText("Swap 1 date"), { target: { value: "2027-10-12" } });
    fireEvent.change(screen.getByLabelText("Swap 1 weekday"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save institution term" }));

    await waitFor(() => expect(findOrCreateInstitutionTerm).toHaveBeenCalled());
    expect(findOrCreateInstitutionTerm).toHaveBeenCalledWith("cal-1", {
      name: "Fall 2027",
      instructionalStart: "2027-09-01",
      instructionalEnd: "2027-12-10",
      finals: null,
      holidays: [],
      breaks: [],
      swaps: [{ date: "2027-10-12", effectiveWeekday: 1 }],
    });
    await waitFor(() => expect(screen.getByLabelText("Institution Term")).toHaveValue("Fall 2027"));
    expect(screen.getByText("Added Fall 2027 to the institution calendar.")).toBeInTheDocument();
  });

  it("tells the instructor when the named term already existed", async () => {
    findOrCreateInstitutionTerm.mockResolvedValue({ term: springTerm, created: false });
    renderPanel();
    await waitFor(() => expect(screen.getByLabelText("Institution Term")).toHaveValue("Spring 2027"));
    fireEvent.click(screen.getByRole("button", { name: "Add a new institution term" }));
    fireEvent.change(screen.getByLabelText("Term name"), { target: { value: "Spring 2027" } });
    fireEvent.change(screen.getByLabelText("Instructional start"), { target: { value: "2027-02-01" } });
    fireEvent.change(screen.getByLabelText("Instructional end"), { target: { value: "2027-05-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save institution term" }));
    expect(await screen.findByText("Spring 2027 already exists. Using its saved dates.")).toBeInTheDocument();
    expect(screen.getAllByRole("option", { name: /Spring 2027/ })).toHaveLength(1);
  });

  it("rejects an end time that is not after the start time", async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByLabelText("Institution Term")).toHaveValue("Spring 2027"));
    fireEvent.click(screen.getByLabelText("Lab Fri"));
    fireEvent.change(screen.getByLabelText("Lab start time"), { target: { value: "14:00" } });
    fireEvent.change(screen.getByLabelText("Lab end time"), { target: { value: "13:00" } });
    expect(screen.getByText("Enter a start time and a later end time.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview term" })).toBeDisabled();
  });

  async function openNewTermForm() {
    renderPanel();
    await waitFor(() => expect(screen.getByLabelText("Institution Term")).toHaveValue("Spring 2027"));
    fireEvent.click(screen.getByRole("button", { name: "Add a new institution term" }));
    fireEvent.change(screen.getByLabelText("Term name"), { target: { value: "Fall 2027" } });
    fireEvent.change(screen.getByLabelText("Instructional start"), { target: { value: "2027-09-01" } });
    fireEvent.change(screen.getByLabelText("Instructional end"), { target: { value: "2027-12-10" } });
  }

  it.each([
    ["finals with only a start", () => fireEvent.change(screen.getByLabelText("Finals start"), { target: { value: "2027-12-13" } }), /Finals need both/],
    [
      "a holiday with no end date",
      () => {
        fireEvent.click(screen.getByRole("button", { name: "Add holiday" }));
        fireEvent.change(screen.getByLabelText("Holiday 1 label"), { target: { value: "Columbus Day" } });
        fireEvent.change(screen.getByLabelText("Holiday 1 start"), { target: { value: "2027-10-11" } });
      },
      /Holiday 1 needs a label, a start date, and an end date/,
    ],
    [
      "a break with no label",
      () => {
        fireEvent.click(screen.getByRole("button", { name: "Add break" }));
        fireEvent.change(screen.getByLabelText("Break 1 start"), { target: { value: "2027-11-22" } });
        fireEvent.change(screen.getByLabelText("Break 1 end"), { target: { value: "2027-11-26" } });
      },
      /Break 1 needs a label/,
    ],
    ["a swap with no date", () => fireEvent.click(screen.getByRole("button", { name: "Add teaching-day swap" })), /Teaching-day swap 1 needs a date/],
  ])("does not save %s", async (_label, fill, message) => {
    await openNewTermForm();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Save institution term" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(findOrCreateInstitutionTerm).not.toHaveBeenCalled();
  });

  it("lets the instructor remove a half-filled row and then save, including a break range", async () => {
    findOrCreateInstitutionTerm.mockResolvedValue({ term: { ...springTerm, name: "Fall 2027" }, created: true });
    await openNewTermForm();
    fireEvent.click(screen.getByRole("button", { name: "Add holiday" }));
    fireEvent.change(screen.getByLabelText("Holiday 1 label"), { target: { value: "Columbus Day" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByLabelText("Holiday 1 label")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add break" }));
    fireEvent.change(screen.getByLabelText("Break 1 label"), { target: { value: "Thanksgiving" } });
    fireEvent.change(screen.getByLabelText("Break 1 start"), { target: { value: "2027-11-22" } });
    fireEvent.change(screen.getByLabelText("Break 1 end"), { target: { value: "2027-11-26" } });
    fireEvent.click(screen.getByRole("button", { name: "Save institution term" }));
    await waitFor(() => expect(findOrCreateInstitutionTerm).toHaveBeenCalled());
    expect(findOrCreateInstitutionTerm.mock.calls[0]![1]).toMatchObject({
      holidays: [],
      breaks: [{ label: "Thanksgiving", startsOn: "2027-11-22", endsOn: "2027-11-26" }],
    });
  });

  it("shows an editable meeting time zone, defaulting to the institution zone, and sends it", async () => {
    const withZone = [{ ...institutions[0]!, timeZone: "America/Chicago" }, institutions[1]!];
    render(<CreateTermPanel courseId="course-1" institutions={withZone} calendars={calendars} meetingTypes={meetingTypes} onTermCreated={onTermCreated} />);
    await waitFor(() => expect(screen.getByLabelText("Institution Term")).toHaveValue("Spring 2027"));
    const zone = screen.getByLabelText("Meeting time zone");
    expect(zone).toHaveValue("America/Chicago");
    expect(screen.getByText(/saved in America\/Chicago \(institution default\)/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Term Code"), { target: { value: "SP27" } });
    fireEvent.change(screen.getByLabelText("Display Name"), { target: { value: "Spring 2027" } });
    fireEvent.click(screen.getByLabelText("Lecture Mon"));
    fireEvent.change(screen.getByLabelText("Lecture start time"), { target: { value: "09:00" } });
    fireEvent.change(screen.getByLabelText("Lecture end time"), { target: { value: "10:15" } });

    fireEvent.change(zone, { target: { value: "Not/AZone" } });
    expect(screen.getByRole("button", { name: "Preview term" })).toBeDisabled();
    fireEvent.change(zone, { target: { value: "Europe/Paris" } });
    expect(screen.getByText(/saved in Europe\/Paris \(edited\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Preview term" }));
    await waitFor(() => expect(previewTermCreation).toHaveBeenCalled());
    expect(previewTermCreation.mock.calls[0]![0].meetingPatterns[0].timeZone).toBe("Europe/Paris");
  });
});
