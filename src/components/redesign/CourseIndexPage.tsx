"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { InstructorOverviewResponse, OverviewMeeting, OverviewTerm, OverviewTermDetails } from "@/lib/redesign-contract";
import { redesignApi } from "@/lib/redesign-api-client";
import { termStepHref, type TermStep } from "@/lib/term-step";
import { formatDate, formatTimeRange } from "./TermCalendarParts";
import LifecycleBadge from "./LifecycleBadge";

type CreateCourseState =
  | { open: false }
  | { open: true; title: string; number: string; description: string; submitting: boolean; error: string | null };

type Course = InstructorOverviewResponse["courses"][number];
type TermRow = OverviewTerm & { course: Course };
type OverviewState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; courses: Course[] };

const linkStyle = "rounded-sm font-medium text-[#1e4d40] underline decoration-[#8fa39a] underline-offset-2 hover:decoration-current";
const buttonStyle = "rounded-md border border-[#c0c8c4] bg-white px-3 py-2 text-sm font-medium text-[#1e4d40] hover:bg-[#edf3ef] disabled:opacity-50";
const dateLabel = (date: string) => formatDate(date, { month: "short", day: "numeric", year: "numeric" });

function OverviewSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 text-base font-semibold text-[#1a1c1b]">{title}</h2>
      <div className="rounded-xl border border-[#c0c8c4] bg-white">{children}</div>
    </section>
  );
}

function TermLink({ term }: { term: TermRow }) {
  return <Link className={linkStyle} href={`/terms/${term.id}`}>{term.course.number} {term.course.title} · {term.name}</Link>;
}

function TermProblem({ name }: { name: string }) {
  return <p role="alert" className="mt-1 text-rose-800">{name} could not load.</p>;
}

function MeetingList({ details }: { details: OverviewTermDetails }) {
  if (!details.meetings.length) return <p className="mt-1 text-[#50625b]">No later meeting.</p>;
  return (
    <ul className="mt-2 space-y-2">
      {details.meetings.map((meeting) => (
        <li key={meeting.id}>
          <p className="text-xs text-[#50625b]">
            {details.isToday ? "Today · " : "Next meeting · "}
            <time dateTime={meeting.date}>{dateLabel(meeting.date)}</time>
            {" · "}
            {meeting.startsAt ? formatTimeRange(meeting.startsAt, meeting.endsAt, meeting.timeZone) : "Time not set"}
          </p>
          <p><span className="font-mono font-medium">{meeting.seriesLabel}</span>{" "}{meeting.title}</p>
          {meeting.topics.length > 0 && <p className="text-[#404945]">Topics: {meeting.topics.join(", ")}</p>}
        </li>
      ))}
    </ul>
  );
}

const attentionLabels = {
  awaitingConfirmation: ["meeting awaiting confirmation", "meetings awaiting confirmation"],
  gaps: ["expected meeting with no plan", "expected meetings with no plan"],
  undatedMeetings: ["meeting with no date", "meetings with no date"],
  undatedMilestones: ["milestone with no date", "milestones with no date"],
} as const;

function attentionGroups(details: OverviewTermDetails | null) {
  if (!details) return [];
  return (Object.keys(attentionLabels) as (keyof typeof attentionLabels)[]).flatMap((key) => {
    const group = details.attention[key];
    return group.count ? [{ ...group, key, label: attentionLabels[key][group.count === 1 ? 0 : 1] }] : [];
  });
}

function SetupSteps({ term, setup }: { term: TermRow; setup: OverviewTermDetails["setup"] }) {
  const steps: { label: string; value: string | number; complete: boolean; action: string; step: TermStep }[] = [
    { label: "Class days set", value: setup.classDays || "Pending", complete: setup.classDays > 0, action: "Set class days", step: "class-days" },
    { label: "Activities adopted", value: setup.activities || "Pending", complete: setup.activities > 0, action: "Adopt Activities", step: "activities" },
    {
      label: "Meetings placed",
      value: setup.totalMeetings ? `${setup.placedMeetings} of ${setup.totalMeetings}` : "None yet",
      complete: setup.totalMeetings > 0 && setup.placedMeetings === setup.totalMeetings,
      action: setup.totalMeetings ? "Place meetings" : "Adopt meetings",
      step: setup.totalMeetings ? "meetings" : "activities",
    },
    { label: "Milestones dated", value: setup.undatedMilestones ? `${setup.undatedMilestones} undated` : "Complete", complete: setup.undatedMilestones === 0, action: "Date milestones", step: "milestones" },
  ];
  const next = steps.find((step) => !step.complete);
  return (
    <>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
        {steps.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-xs text-[#50625b]">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 font-medium text-[#1e4d40]">
        {next ? (
          <Link className={linkStyle} href={termStepHref(term.id, next.step)} aria-label={`Next: ${next.action}, ${term.course.number} ${term.name}`}>
            Next: {next.action}
          </Link>
        ) : "Setup complete."}
      </p>
    </>
  );
}

function meetingSortKey(meeting?: OverviewMeeting) {
  return meeting?.startsAt ?? (meeting ? `${meeting.date}T00:00:00.000Z` : "\uffff");
}

function OverviewSections({ courses, allCourses }: { courses: Course[]; allCourses: ReactNode }) {
  const terms = courses.flatMap((course) => course.terms.map((term) => ({ ...term, course })));
  const compareTerms = (a: TermRow, b: TermRow) => a.startDate.localeCompare(b.startDate)
    || a.course.number.localeCompare(b.course.number) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  const active = terms.filter((term) => term.status === "active").sort((a, b) =>
    meetingSortKey(a.details?.meetings[0]).localeCompare(meetingSortKey(b.details?.meetings[0])) || compareTerms(a, b));
  const planned = terms.filter((term) => term.status === "planned").sort(compareTerms);
  const attention = active.map((term) => ({ term, groups: attentionGroups(term.details) })).filter(({ groups }) => groups.length);
  const rowStyle = "px-3 py-3 sm:px-4";
  const listStyle = "divide-y divide-[#e0e6e2] text-sm";

  if (!active.length && !planned.length) return <><p className="text-sm text-[#50625b]">No Term is active or planned.</p>{allCourses}</>;

  const nowSection = (
    <OverviewSection id="home-now" title="Now">
      {active.length ? (
        <ul className={listStyle}>
          {active.map((term) => (
            <li key={term.id} className={rowStyle}>
              <TermLink term={term} />
              {term.details ? <MeetingList details={term.details} /> : <TermProblem name={term.name} />}
            </li>
          ))}
        </ul>
      ) : (
        <div className={`${rowStyle} text-sm text-[#50625b]`}>
          <p>No active Terms.</p>
          <ul className="mt-2 space-y-2">
            {planned.map(term => (
              <li key={term.id}>
                <Link className={linkStyle} href={termStepHref(term.id, "activate")}>
                  Activate {term.course.number} {term.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </OverviewSection>
  );
  const attentionSection = (
    <OverviewSection id="home-attention" title="Needs attention">
      {attention.length ? (
        <ul className={listStyle}>
          {attention.map(({ term, groups }) => (
            <li key={term.id} className={rowStyle}>
              <TermLink term={term} />
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {groups.map(({ key, count, label, items }) => (
                  <li key={key}>
                    <Link
                      href={termStepHref(term.id, "attention")}
                      className="rounded-sm font-medium text-[#794b24] underline decoration-[#c9a27f] underline-offset-2 hover:decoration-current"
                      aria-label={`${count} ${label}, ${term.course.number} ${term.name}`}
                    >
                      {count} {label}
                    </Link>
                    <p className="text-[#404945]">{items.join(", ")}{count > items.length ? ` +${count - items.length} more` : ""}</p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <p className={`${rowStyle} text-sm text-[#50625b]`}>
          {active.some((term) => !term.details) ? "No items need attention in the available Terms." : "Nothing needs attention."}
        </p>
      )}
    </OverviewSection>
  );
  const comingUpSection = (
    <OverviewSection id="home-coming-up" title="Coming up">
      {planned.length ? (
        <ul className={listStyle}>
          {planned.map((term) => (
            <li key={term.id} className={rowStyle}>
              <TermLink term={term} />
              <p className="mt-1 text-[#50625b]">Starts <time dateTime={term.startDate}>{dateLabel(term.startDate)}</time></p>
              {term.details ? <SetupSteps term={term} setup={term.details.setup} /> : <TermProblem name={term.name} />}
            </li>
          ))}
        </ul>
      ) : <p className={`${rowStyle} text-sm text-[#50625b]`}>No planned Terms.</p>}
    </OverviewSection>
  );

  // The columns follow the single-column order, so the visual and keyboard order agree at every width.
  const [main, side] = active.length
    ? [<>{nowSection}{attentionSection}</>, <>{comingUpSection}{allCourses}</>]
    : [<>{nowSection}{comingUpSection}</>, allCourses];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-6">
      <div className="space-y-5">{main}</div>
      <div className="space-y-5">{side}</div>
    </div>
  );
}

export default function CourseIndexPage() {
  const router = useRouter();
  const [overview, setOverview] = useState<OverviewState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [createState, setCreateState] = useState<CreateCourseState>({ open: false });
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    void redesignApi.getInstructorOverview(timeZone).then(
      ({ courses }) => { if (current) setOverview({ status: "ready", courses }); },
      (error: unknown) => {
        if (current) setOverview({ status: "error", message: error instanceof Error ? error.message : "Unable to load your course overview." });
      },
    );
    return () => { current = false; };
  }, [attempt]);

  async function handleCreateCourse(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!createState.open) return;
    setCreateState({ ...createState, submitting: true, error: null });
    try {
      const course = await redesignApi.createCourse({
        title: createState.title || "New Course",
        titleIsPlaceholder: !createState.title,
        number: createState.number || "1XX",
        numberIsPlaceholder: !createState.number,
        description: createState.description || null,
      });
      setCreateState({ open: false });
      router.push(`/courses/${course.id}`);
    } catch (err) {
      setCreateState({
        ...createState,
        submitting: false,
        error: err instanceof Error ? err.message : "Failed to create course.",
      });
    }
  }

  async function handleLoadDemo() {
    setDemoLoading(true);
    setDemoError(null);
    try {
      const result = await redesignApi.loadDemoCourse();
      router.push(`/courses/${result.courseId}`);
    } catch (caught) {
      setDemoError(caught instanceof Error ? caught.message : "Unable to load demo course.");
      setDemoLoading(false);
    }
  }


  const headingStyle = "text-2xl font-semibold tracking-tight text-[#1a1c1b]";
  const focusStyle = "[&_a:focus-visible]:outline-2 [&_button:focus-visible]:outline-2 [&_input:focus-visible]:outline-2 [&_textarea:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-[#1e4d40]";

  if (overview.status === "loading") {
    return <div><h1 className={headingStyle}>Home</h1><p role="status" className="mt-3 text-sm">Loading your courses…</p></div>;
  }

  if (overview.status === "error") {
    return (
      <div className={focusStyle}>
        <h1 className={headingStyle}>Home</h1>
        <p role="alert" className="my-3 text-sm text-rose-800">{overview.message}</p>
        <button type="button" className={buttonStyle} onClick={() => {
          setOverview({ status: "loading" });
          setAttempt((value) => value + 1);
        }}>Retry</button>
      </div>
    );
  }

  const { courses } = overview;
  const hasCourses = courses.length > 0;
  const courseActions = (
    <>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-md bg-[#1e4d40] px-3 py-2 text-sm font-medium text-white hover:bg-[#173e33]"
          onClick={() => setCreateState({ open: true, title: "", number: "", description: "", submitting: false, error: null })}
        >
          New course
        </button>
        <button type="button" className={buttonStyle} onClick={() => void handleLoadDemo()} disabled={demoLoading}>
          {demoLoading ? "Loading demo..." : "Load demo course"}
        </button>
      </div>
      {demoError && <p role="alert" className="mt-2 text-sm text-rose-800">{demoError}</p>}
      {createState.open ? (
        <div className="mt-4 border-t border-[#c0c8c4] pt-4">
          <p className="mt-1 text-sm text-slate-600">
            Leave the title or number blank to use a placeholder.
          </p>
          <form onSubmit={handleCreateCourse} className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm text-[#404945]">
              <span className="mb-1 block font-medium">Course title</span>
              <input
                value={createState.title}
                onChange={(e) => setCreateState({ ...createState, title: e.target.value })}
                placeholder="Data Science Foundations"
                className="w-full rounded-lg border border-[#c0c8c4] bg-white px-3 py-2"
              />
            </label>
            <label className="text-sm text-[#404945]">
              <span className="mb-1 block font-medium">Course number</span>
              <input
                value={createState.number}
                onChange={(e) => setCreateState({ ...createState, number: e.target.value })}
                placeholder="DS 100"
                className="w-full rounded-lg border border-[#c0c8c4] bg-white px-3 py-2"
              />
            </label>
            <label className="col-span-full text-sm text-[#404945]">
              <span className="mb-1 block font-medium">Description (optional)</span>
              <textarea
                value={createState.description}
                onChange={(e) => setCreateState({ ...createState, description: e.target.value })}
                rows={2}
                placeholder="Brief description for context"
                className="w-full rounded-lg border border-[#c0c8c4] bg-white px-3 py-2"
              />
            </label>
            {createState.error ? (
              <p role="alert" className="col-span-full text-sm text-rose-800">{createState.error}</p>
            ) : null}
            <div className="col-span-full flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={createState.submitting}
                className="rounded-lg bg-[#1e4d40] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {createState.submitting ? "Creating..." : "Create course"}
              </button>
              <button
                type="button"
                onClick={() => setCreateState({ open: false })}
                className="rounded-lg border border-[#c0c8c4] px-4 py-2 text-sm font-medium text-[#404945]"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );

  return (
    <div className={`space-y-5 break-words text-[#1a1c1b] ${focusStyle}`}>
      {hasCourses ? (
        <>
          <h1 className={headingStyle}>Home</h1>
          <OverviewSections courses={courses} allCourses={<OverviewSection id="home-courses" title="All courses">
            <ul className="divide-y divide-[#e0e6e2] text-sm">
              {courses.map((course) => (
                <li key={course.id} className="px-3 py-3 sm:px-4">
                  <Link href={`/courses/${course.id}`} className={linkStyle}>{course.number} {course.title}</Link>
                  {course.terms.length ? (
                    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                      {[...course.terms].sort((a, b) => Number(a.status === "closed") - Number(b.status === "closed")
                        || a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name)).map((term) => (
                        <li key={term.id}>
                          <Link href={`/terms/${term.id}`} className={`${linkStyle} inline-flex flex-wrap items-center gap-x-2`}>
                            {term.name} <LifecycleBadge status={term.status} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-1 text-[#50625b]">No Terms yet.</p>}
                </li>
              ))}
            </ul>
            <div className="border-t border-[#e0e6e2] p-3 sm:p-4">{courseActions}</div>
          </OverviewSection>} />
        </>
      ) : (
        <section aria-labelledby="home-start" className="rounded-xl border border-[#c0c8c4] bg-white p-4">
          <h1 id="home-start" className={`${headingStyle} mb-3`}>No courses yet.</h1>
          {courseActions}
        </section>
      )}
    </div>
  );
}
