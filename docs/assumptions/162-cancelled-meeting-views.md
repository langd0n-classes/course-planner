# Cancelled meetings across Term views (#162)

## Decisions

- Use the work-week definition of an applied exception. The saved schedule
  provenance identifies rules applied through preview and apply. Older rows
  without this marker can still explain a missing occurrence, but they do
  not cancel a scheduled meeting or appear as a new change.
- Match the meeting's local date and stable Activity Type in schedule order.
  An untyped rule covers every type that day. This handles a meeting moved
  before a cancellation and a rule naming an earlier version of the type.
- Respect both spellings of cancellation in the effective revision and
  Activity lifecycle. An explicit cancellation can itself be a delivery
  correction. Otherwise a delivered revision or delivered status protects
  the meeting from calendar rules, even when its planned date differs.
- Count only live meetings in Today's ordinal and total. Keep the calendar
  date and series number on cancelled meetings, including in the module
  schedule, so instructors can trace the gap. Exclude their Topic actions
  from module totals, coverage and order checks. A cancellation is a known
  outcome and needs neither placement nor confirmation.
- Keep fixed deadlines and the existing treatment of linked milestones.
  A fixed deadline can still matter after a meeting is cancelled. The
  calendar already makes a following milestone undated when its anchor
  is cancelled.
- Show each saved, applied rule once, even if it affects several meetings,
  only an opening, or a day with recorded delivery. Show the action and
  ISO calendar date, using the saved zone for instant-only rules and the
  slot date when needed. Show both dates when the source and target differ.
  This identifies the rule without implying a change to a delivery record.
- Put rules first in the supplied order, followed by the existing revision
  descriptions. Use the same three-entry limit and expansion control for
  both. Plain text distinguishes a rule from a link to a delivery record.
  Expansion focuses the first newly visible entry.
- The acceptance test selects the first undelivered demo meeting and sets
  the browser date to that day because the demo can include past deliveries.
  Use a configurable starting port to keep each project's preview instructor
  isolated and preserve the default ports for other runs.

## Architecture notes

The workspace shares the calendar's meeting index with Today, Coverage,
module dates and order checks. This keeps date, type and delivery resolution
in one place. Workload and Needs attention already use the projected states.
Calls without a calendar retain the revision-only behavior. Reloading the
workspace after an edit or deletion rebuilds the projection and the change
list from the current rules.
