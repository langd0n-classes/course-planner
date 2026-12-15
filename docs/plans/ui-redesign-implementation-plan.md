# Calendar-first UI redesign implementation plan

## Progress as of 2026-12-15

Check open issues and pull requests before treating any item below as open.

| Scope | Status |
| --- | --- |
| Phase 1 calendar and inspector | Merged in #123. Opens from course → **Terms** → a Term. |
| Phase 2 shared institution terms for new offerings | Merged in #123. New offerings pin an institution term and its calendar version. |
| Phase 2 **Edit calendar** for existing offerings | Merged in #124. Edits saved meeting patterns on a Term with a pinned calendar version, with preview and stale-preview protection. Terms with saved dates only have no editor. |
| Phase 2 coursework and workload | Merged: work window bars in #125, weekly workload in #129. Opening an item from the calendar is #126. Grading sizes, heavy-week spans, and iCal feeds remain in #89. |
| Phase 2 remaining UI | Next: Topic I/P/A overlay, then dated Learning Module browsing. |
| Shared calendar follow-ups (#116) | Several patterns of the same meeting type per offering, rebinding an existing offering to another institution term, impact preview for newer institution calendar versions, broader calendar administration, and named-term selection on clone and legacy standalone creation. |
| Phases 3 and 4 | Schedule-change proposals and previews, Topic triage with completion evidence, and next-term notes. |

The hosted preview has database schema mismatches and does not show this work. Repair is deferred until the operator brings it back into scope.

## Calendar behavior

- **Before the term**, open on **Whole term**. Show every month in a compact calendar, with term boundaries, breaks, meeting dates, and workload signals. Selecting a date opens a readable month grid or week around that date. Show dated release-to-due windows as bars and individual milestones on their dates in the expanded grid.
- **During the term**, open on **Work week**, aligned to the current week in the Term’s local time. Friday still shows the current work week. Provide a **Rolling days** view with a selectable duration for instructors who want to see Friday and the next few teaching days together. Include previous, next, and Today controls and keep Whole term one action away.
- **On phones**, surface today’s or the next meeting, with the plan, materials, and delivery controls close at hand. Keep the calendar views reachable from there.
- **The term meeting owns its number.** A meeting’s number is its position in a named series for that term, such as Lecture, Lab, or Discussion. Learning Modules organize curriculum, and their internal activity order serves that purpose. Assign tentative numbers from the planned meeting sequence and preserve them when the term becomes active. If `Lec 07` is cancelled, keep it visible at its scheduled date and keep `Lec 08` as the next lecture. Moving a meeting or changing its content or module preserves its number. Show an unassigned gap without borrowing the next meeting’s number.
- Ship an instructor workspace with the audience toggle hidden. Defer the decision on how students might access the calendar.

## 1. Term calendar and meeting inspector

Build the shared course and term header, calendar views, and meeting inspector on the existing Term route. Use the Academic Ledger colors, typography, and density from Stitch. Keep the selected date when switching views and return focus to the event when the inspector closes.

Build the calendar from Calendar Slots, meeting patterns, Term Activities, their planned and delivered revisions, and milestones. Check gaps against expected meeting occurrences so a scheduled lecture cannot hide an unplanned lab on the same day. Keep undated activities reachable from the attention list. Use distinct text and visual markers for gaps, cancellations, and past meetings awaiting confirmation.

Reuse the daily driver’s confirmation and correction actions. The inspector shows a meeting’s module, topics and I/P/A actions, activities, linked materials, notes, and relevant deadlines. Preserve the planned record when recording what happened.

Store the series and number with the term meeting’s identity so delivery revisions preserve the same label. Keep the module membership sequence for ordering the curriculum board. Start with one series per numbered meeting type in a term. Add independently numbered series of the same type when a course needs them.

**Acceptance**

- An upcoming term opens with its full date range visible. An active term opened on Friday shows the current work week. Rolling days can show Friday and the following week together.
- A day with a scheduled lecture and a missing expected lab shows both facts. A cancelled meeting keeps its series number, date, and history.
- Lecture numbering continues across a Learning Module boundary. Changing a meeting’s module or date in an active term leaves its number intact.
- An instructor can open a past meeting on desktop or phone, confirm or correct delivery, and return to the calendar with the resulting state visible.

## 2. Calendar setup, coursework, and planning views

Select an institution and one of its terms when setting up a course offering. If the institution term is missing, create it once and make it available to every course using that calendar. Store instructional dates, holidays, breaks, finals, and teaching-day swaps in the versioned institution calendar. Keep the source and inherited dates visible from the course Term workspace.

In **Edit calendar**, set the course’s recurring lecture, lab, and discussion days and times. Materialize those meeting patterns against the selected institution term. A Tuesday that follows a Monday schedule uses the course’s Monday meeting pattern. Keep one-off changes to this course’s meetings on the course Term. Preview affected course calendars before applying an institution calendar revision. Preserve recorded delivery and retain the calendar version behind historical Terms.

**Implementation order**

1. Add a named term selection to the existing institution calendar. Resolve the selection to a specific calendar version and its instructional and finals dates. Store that selection when creating the course Term, alongside the dates needed by existing Term consumers. Continue to open older Terms with their saved dates.
2. Record teaching-day swaps with an explicit effective weekday. Use that weekday in the shared calendar materialization before matching course meeting patterns. Keep the actual date for display, delivery records, and deadlines.
3. Replace manual dates in the new-offering flow with **Institution → Academic calendar → Term**. Preselect a calendar when the institution has a clear default. Show inherited dates and the source version, then preview the course’s configured meeting pattern against them.

Use [issue #116](https://github.com/langd0n-classes/course-planner/issues/116) for multiple named calendars, shared edit permissions, and adoption of published revisions across instructors.

Render coursework and projects from their dated milestones. Display a release-to-due bar when both dates are known, and show individual dated milestones when the rest of the window is still unplanned. Use the existing effort ranges and course-defined size labels. Show which workload estimates are missing. Before highlighting an overloaded week, define how effort spanning several weeks is attributed.

Add calendar overlays for workload and Topic I/P/A. Use the Learning Modules concept to browse dated activity groupings. Topics remain course-wide and appear in a module through its activities. Keep the Outcome tier tied to its own model and roll-up work.

**Acceptance**

- Two courses in the same institution term inherit the same term dates, holidays, finals, and teaching-day swaps. Each course applies its own meeting pattern to those dates.
- Test a Tuesday that runs Monday’s schedule with one Monday-only course and one Tuesday-only course. The first gains a meeting on that date and the second skips its ordinary Tuesday meeting.
- Changing one course’s meeting pattern leaves the institution calendar and the other course’s pattern intact. An institution calendar revision previews affected courses before applying.
- A project crossing a week boundary shows one continuous window in the expanded calendar. A due-only assignment shows its deadline.
- Workload and coverage can be inspected for the same date range without losing the calendar selection.

## 3. Resolve schedule changes

Start with one workflow for cancelling a meeting or recording that part of it did not fit. Preserve the delivery record and identify the displaced content. Offer a move to an eligible future opening first, with an editable destination. Add multi-meeting cascade options after the first workflow works end to end. Keep proposal generation within the existing mock AI approach and compute calendar, coverage, and workload effects from Term data.

Reuse the calendar to preview the affected weeks. Show what moves, what is left to place, the change in workload, and any prerequisite or deadline effects. Distinguish milestones that follow a meeting from those fixed to an instant. Let instructors choose optional deadline moves and show calendar conflicts, including holidays. Applying a proposal writes the affected Term revisions in one transaction and checks that they still match the preview. The existing single-activity preview/apply path provides revision checks and impact reporting to build on.

**Acceptance**

- Cancelling `Lec 07` and moving its content forward preserves `Lec 07` on its original date and leaves later series numbers intact.
- The instructor can preview a partial cut, edit its proposed destination, and see the actual deadline and workload changes before applying.
- Discard leaves stored data untouched. A stale proposal requires a fresh preview. Applying a valid proposal keeps historical revisions available.

## 4. Topic triage and next-term notes

Use the Topic Delivery screen to surface gaps and topics that need another pass. Link each Topic to the meetings and coursework that contribute planned or delivered I/P/A. Show instructor-confirmed completion and reteach status as separate evidence once Term-scoped completion is available. Add a note for next term from the relevant activity or topic and surface it on the next term’s calendar with a link to the originating item.

Validate the redesign against the authenticated demo and a dense term with multiple meeting series, a shortened meeting, and coursework with overlapping windows. Exercise the calendar and inspector at desktop and phone widths.

## References

- [UI redesign brief](ui-redesign-brief.md)
- [Design principles](../design-principles.md)
- [Course design and Term delivery revisions](../decisions/0003-pin-course-design-and-revise-term-delivery.md)
- [Topic completion and Outcomes](../decisions/0004-addendum-1-outcome-tier-decisions.md)
