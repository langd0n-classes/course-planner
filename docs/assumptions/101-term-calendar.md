# Term calendar and meeting inspector (#101, slice 1)

- The calendar is built from Calendar Slots, `TermMeetingPattern` rows,
  `TermCalendarException` rows, Term Activities, and their effective revision
  (delivered over planned). It does not read legacy Sessions.
- An expected occurrence is a pattern weekday on a `class_day` slot, inside the
  pattern's dates. Each one needs a meeting of the same activity type on that
  local date. A meeting of another type does not fill it, so a lecture cannot
  hide a missing lab. Holidays, finals, and break slots produce no occurrence.
- A Term with no stored pattern falls back to one untyped occurrence for each
  class-day slot. Any meeting on that date fills it.
- A `cancel` exception resolves an occurrence and shows as a cancellation, not a
  gap. It names its target by `targetDate`, by `calendarSlotId`, or by `startsAt`
  alone. A `startsAt` is read as a local date in the zone of the exception's
  Activity Type pattern (see "Meeting zone" below). The exception also matches
  the type when it names one. `add` creates an extra occurrence on the same
  kinds of target. `modify` and `replace` do not resolve an occurrence.
- A cancelled meeting stays at its scheduled date with its series number. The
  calendar keeps the cancellation and does not also report a gap for that
  occurrence. Automatic meeting placement ignores a cancelled meeting, so it can place
  a meeting in that opening. A `cancel` exception, unlike a cancelled meeting,
  still blocks placement on its date.
- **Meeting zone.** One resolver (`resolveMeetingZone`) serves the inspector, the
  calendar display, and the server when it stores a revision. It matches the
  Activity Type by its stable identity, so a meeting pinned to an older type
  version still finds a pattern that names a newer version. Among the type's
  patterns it picks the first whose date range holds the meeting's local date and
  whose weekdays include it. When none fits, it uses the type's first pattern's
  zone, and then the Term zone when the type has no pattern. A time typed into the
  inspector is read in the meeting's current zone. The slot for the new time is
  chosen with the zone that fits the new time.
- A past meeting (local date before today in the Term time zone) with no
  delivered revision is "awaiting confirmation". A delivered revision means
  confirmed. "Delivered differently from the plan" shows only when the delivered
  title, notes, detail, or Topic actions differ from the planned revision.
- **Series numbers.** A numbered meeting stores its series (`TermActivity.meetingSeriesId`)
  and number (`TermActivity.seriesNumber`) on the Term Activity, which is the meeting's
  identity across revisions. A move, a cancellation, a module change, and a planned or
  delivered revision never write either field, so the label stays. `TermActivity.ordinal`
  stays the position inside a Term Learning Module and keeps its current callers (the
  curriculum board and meeting placement). It is not a series number.
- **Series.** `TermMeetingSeries` has one row for each (Term, Activity Type, `key`). It
  belongs to the Activity Type, not a version, so every version of the type shares the series.
  Every meeting-family activity gets a series: lecture, lab, and discussion types number
  independently. Each Term starts with the `default` key; `key` leaves room for a second,
  independently numbered series of one type. Coursework and assessments have no series.
- **Tentative numbers.** Until the Term is activated, `seriesNumber` is null. The calendar
  computes a number for display and marks it "tentative". The order is the effective
  meeting time (the delivered revision over the planned one; the calendar slot date when
  there is no start time), then Learning Module sequence, module ordinal, and id. Undated
  meetings come after dated ones. `src/lib/meeting-series.ts` holds the one ordering used by
  the calendar and the server, so the tentative number is the number activation assigns.
- **Assignment.** Activation, and reopening a closed Term, numbers every unnumbered, unarchived
  meeting in that order, after the highest number the series already holds. A meeting adopted
  into an active Term takes the next number. Cancelled meetings are numbered like any other.
  An archived meeting without a number stays unnumbered; one that has a number keeps it
  reserved. A gap on the calendar is not an activity and gets no number.
- **Concurrency.** Assignment runs inside the transaction that changes the Term. It locks the
  series row (`UPDATE ... next_number + 0`), re-reads the unnumbered meetings, and writes each
  with `WHERE series_number IS NULL`. A retry finds nothing to number. Two callers wait for each
  other and the second sees the first one's numbers. Activation also keeps its status
  compare-and-swap, so only one activation numbers the Term. A unique index on
  (`meeting_series_id`, `series_number`) backs this up; a violation surfaces as a conflict.
- **Existing Terms.** The migration creates the series and numbers every meeting in Terms that
  are active or closed, in the same order, with cancelled meetings included. It numbers a
  Term's meetings from their current effective dates, so a Term that was edited before the
  migration is numbered from where its meetings are now. Planned Terms get series and no numbers.
  The label is `<type label> <number, 2 digits>`. Two modules no longer produce two "Lecture 1"
  labels, so the calendar no longer adds the module name to the label.
- **Not done.** Adding a second series of one type has no screen or API yet. A Term clone does
  not copy series, so a cloned Term numbers its own meetings when it is activated.
- A Saturday or Sunday opens the coming work week, because the current one is
  over. Friday opens its own week. "Today" uses the Term's time zone (first
  meeting pattern, else the browser's zone, as the rest of the page does).
- A date the instructor picks explicitly, a weekend date included, stays selected
  when the view changes. Paging and "Today" clear it.
- Rolling days counts calendar days from the selected date (3, 5, 7, 10, or 14).
- Whole term shows each month with markers for meetings, gaps, and milestones.
  Selecting a date opens the work week around it.
- Materials in the inspector are the artifacts linked to the Topic versions the
  meeting covers. Meeting-level materials do not exist yet.
- Relevant deadlines are milestones linked to the meeting, plus `due` and
  `review` milestones in the same module within seven days after it.
- The inspector confirms, cancels, or moves a meeting through the same
  `previewTermActivityRevision` / `applyTermActivityRevision` calls as the daily
  driver, with `advancePointer: "delivered"`. "Confirm delivery" records a
  delivered revision with the planned content. The planned revision is not
  changed. Topic-action corrections stay on the daily driver. When a preview
  replaces the controls, focus moves to the review panel. "Keep editing" returns
  focus to the control that started the preview.
- The Student view toggle is not rendered. Student access is deferred.
- The audience, assignment window bars, workload and coverage overlays, and
  schedule shifting are deferred.
