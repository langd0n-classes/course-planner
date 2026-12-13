# 116 — Shared institution terms and meeting-pattern setup

Issue #116 phase 2 slice: select or create a named institution term from
course setup, and collect per-meeting-type day and time patterns.

## Decisions

- **A named term is stored in the versioned institution calendar.** An
  `instructional` period and an optional `special_schedule` (finals) period
  carry `termName`. Holidays are `holiday` events and swaps are
  `teaching_day_swap` events, both with `termName`. No new table.
- **A swap is a date plus `effectiveWeekday` (0 = Sunday .. 6).** The actual
  date stays on the calendar slot and its provenance. Only the weekday used for
  meeting-pattern matching changes.
- **Preview and apply share one matcher.** `calendar-day-map.ts` builds the
  slots for term creation and for `previewTermCalendar` / `applyTermCalendar`.
- **A published calendar version never changes.** Creating a named term copies
  the current version's rows into an immutable successor, adds the new term's
  rows there, and moves the calendar's current pointer in one transaction. A
  calendar with no version gets version 1. The new rows lie outside every
  existing institution term's dates (overlap is rejected), so the successor
  reads the same for every existing term.
- **A Term is pinned to the version it was created from.** The Term stores
  `academicCalendarVersionId` and `institutionTermName`. The Term workspace
  reads the term's dates, breaks, holidays, and swaps from that pinned version,
  so a later successor does not change an existing Term. Moving a Term to a
  newer version is a separate rebind, which is not built.
- **A pinned Term's source-owned fields are read-only.** `PATCH /api/terms/[id]`
  rejects (400) a changed `academicCalendarId`, `startDate`, or `endDate` on a
  Term that has an `institutionTermName`. Resubmitting the stored values, and
  editing `name`, `code`, or `meetingPattern`, still works. Legacy saved-date
  Terms keep editing their dates directly.
- **Breaks are `no_instruction` periods with the term's `termName`.** They are
  not holidays: they are listed under "Break" in the source summary and block
  meeting dates like a holiday does. Finals are a `special_schedule` period.
- **Find-or-create is by normalized name** (trimmed, whitespace collapsed,
  case-insensitive) within the calendar's current version, serialized by an
  advisory lock. A repeat request returns the stored term and ignores the
  dates it carries.
- **Selection pins a version.** Preview returns the version it used. The
  panel sends that version back on apply, so a version published in between
  does not change the result. Without an explicit version the current one is
  used.
- **Ownership is unchanged.** Any instructor with an active membership at the
  Institution can list, find, or add terms, which matches the existing
  calendar routes. A non-member gets 404. Creating a Term still requires the
  caller to own the course and the Activity Types.
- **A holiday or finals day on a usual meeting date is not an error** in the
  institution-term flow. It is reported in `skippedMeetings`. The saved-dates
  flow keeps its existing behavior (the same case blocks apply).
- **A pattern may use only Activity Type versions the Course has enabled.**
  This is the Term Activity adoption rule (`assertActivityTypeVersionEnabledForCourse`).
  The picker offers the Course's enabled meeting versions, including a pinned
  older one, and labels several enabled versions of one type by revision.
  Preview and apply (new Term and `previewTermCalendar` / `applyTermCalendar`)
  reject a submitted pattern whose version is not enabled. Patterns already
  stored on a Term are not re-checked.
- **Calendar dates are validated as real days before any `Date` is built.**
  Calendar version publication and named-term creation reject `2027-02-30` or
  `2027-13-01` with a 400. The legacy Term routes still pass their date text
  to the Term services, which keep their own saved-date validation.
- **Meeting rows are complete or empty.** A row needs a day, a start time, and
  a later end time. A row with only times or only days blocks the form and
  can be cleared. All seven weekdays can be chosen.
- **A time zone is a named IANA zone.** Names with digits (`Etc/GMT+5`,
  `EST5EDT`) are accepted. Numeric offsets (`+05:00`, `-0500`) are rejected,
  including in the meeting-placement default time.
- **Existing callers are untouched.** `POST /api/terms` still accepts saved
  dates and a role pattern, and creates an unpinned Term. The institution flow
  sends `institutionTerm` and `meetingPatterns` instead.
- **Term dates.** `startDate` is the instructional start. `endDate` is the
  finals end when finals exist, else the instructional end. Meeting patterns
  cover the instructional dates only.
- **Older consumers.** The institution flow also writes the role-style
  `Term.meetingPattern` JSON (a role is `lab` when its label contains the word
  "lab") so cloning and legacy calendar pages keep reading the Term.

## Architecture notes

- Migration `20261213190000_institution_terms`: enum value
  `teaching_day_swap`; `academic_calendar_events.term_name` and
  `effective_weekday` (CHECK 0..6); `academic_calendar_periods.term_name`.
- Routes: `GET|POST /api/academic-calendars/[id]/terms`; `POST /api/terms`
  gains the `institutionTerm` request shape and returns `calendarSource`,
  `scheduleEffects`, and `skippedMeetings` on preview.
- Services: `institution-term-service.ts` (list, find-or-create);
  `term-service.ts` (institution-term preview and apply);
  `calendar-day-map.ts` (shared matching).
- The Term calendar treats a swap date as the effective weekday's schedule: an expected meeting appears in the actual date's cell with the pattern's time, and a Monday-only course gains a Tuesday meeting while a Tuesday-only course skips it. The Term workspace shows the pinned source apart from this course's own exceptions.
- UI: `CreateTermPanel` (Institution → Academic Calendar → Institution Term),
  `InstitutionTermPicker`, `MeetingPatternFields`. Manual dates stay behind
  "Enter dates manually instead".
- Verification script: `npm run test:institution-term-db` against a disposable
  local Postgres.

## Deferred

- Several named calendars per institution, shared edit permissions, and
  adoption of a new version by existing Terms (#116 design items 1–5).
- Editing an existing institution term's dates, holidays, or swaps. A new
  calendar version is the existing way to change them. A version update that
  omits a named term carries it forward; one that supplies the term replaces it.
- Cloning copies no calendar pin; a cloned Term is created through the
  saved-dates path.

## Entry points not yet wired to a named institution term

- **Clone (`/api/terms/[id]/clone`, `previewTermClone`, `applyTermClone`)** keeps its saved-dates and role-pattern input. Without a pin it now reads the calendar's current version (one version per materialization), but the cloned Term is not pinned and records no institution term name. Wiring it needs the clone date mapping to accept activity-type-keyed candidates from the shared offering materializer instead of role keys.
- **Teaching-day swaps on the saved-dates paths.** Manual-date creation and clone read the same calendar version and now apply its teaching-day swaps: a swap date takes the swapped weekday's role days, and its slot keeps the swap event. The request shape is unchanged. Clone maps a source session held on a source swap date to the role of the weekday that date followed. The source Term's own pinned calendar (or, unpinned, its slots' swap events) gives that weekday. A session whose role has no match for that weekday keeps the existing fallback: the first role of its session type, then the first role that meets on the weekday. Named-Term clone stays deferred.
- **Standalone `/terms` page** posts the legacy shape through `api-client.ts` and does not use the new-offering flow. It is unchanged.

## Swap dates without a class slot

- The pinned calendar version is the source for a Term's swaps. Placement, revision moves, and `GET /api/terms/[id]/calendar-slots` (`teachingDaySwaps`, additive) read it, so a swap date keeps its weekday when it has no class slot or its slot carries a holiday. A Term with no pinned version falls back to the swap event on its slots.
- A course-level Add or Replace exception keeps the swap event on the slot it creates, including where the base calendar had no class day.
- A timed revision move that fits two pattern zones keeps the date of the calendar slot the editor named (`calendarSlotId` in the draft). With no slot named, the first fitting pattern decides, as before. The calendar shows a placed meeting on the date of its stored slot when two zones fit.
- Both move editors send the date the instructor typed to the shared zone resolver, so a time that fits two zones keeps the typed date's slot. The daily driver opens in the zone of the meeting's saved slot. Placement counts one occupied date for a meeting: the saved slot's date, else the first fitting pattern's, so the other matching day stays offered.
- When the pinned calendar and a slot's own data give different swap weekdays for one date, the pinned swap wins in the calendar and its label, as it does on the server.
- A standalone Add exception creates a slot. It does not change a type's recurring placement eligibility.

