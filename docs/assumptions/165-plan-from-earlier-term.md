# Plan a Term from an earlier Term

## Decisions

- Start with an empty plan by default. Existing callers and instructors who want a blank calendar keep the same creation flow.
- An eligible source belongs to the same Course and starts before the target. Active, closed, and earlier planned Terms can supply a plan. The picker omits archived Terms and lists the most recent first.
- Use the source's delivered Learning Module version when recorded, falling back to its adopted planned version. This matches the existing clone default. Keep the source module sequence and offering notes.
- Carry each unarchived Activity at its source adopted version, with its label, module association, and ordinal. A fresh planned revision uses the adopted version's content and topic actions. Historical revisions, cancellation status, overrides, milestone edits, and calendar exceptions serve as delivery evidence. This gives the new offering a plan derived from reusable content.
- For an Activity associated with a carried Learning Module, keep its Topic actions on the Topic versions in that module version. When a Topic has a different version there, use that version. When two actions resolve to the same Topic version and coverage level, prefer the one already using that version. List actions omitted because the Topic is absent or the action would duplicate another. Keep Topic actions on Activities without a module association.
- With a named institution Term, place meetings using the target meeting patterns, holidays, and swaps. Match Activity Types across versions. Manual calendars offer date-only placement on class days in module and Activity order, with a separate sequence of slots for each meeting type. Date-only placement stores the new slot and leaves the meeting time open. Cross-cutting meetings and meetings without an eligible slot remain unplaced for instructor review.
- Carry milestone templates by reference through the adopted Activity version. Apply the existing follow-Activity dating rules to the newly placed meetings and show templates without dates or viable links in the preview. A template without a valid linked Activity stays available on the version until an instructor can place it.
- The current-version option adopts the Course's non-archived Learning Modules with current versions. Order by default sequence, then stable code, and assign consecutive positions. Activity adoption remains a separate choice for this option.
- Show module Topic changes and Term Activity delivery revisions and calendar exceptions beside the carryover preview. An archived Activity appears as source context. This planning workflow leaves promotion and closeout to their own actions.
- Offer Delete term in the redesigned workspace for a planned Term with no delivered Activity revision or delivered Learning Module version. Confirmation archives the Term and returns to the Course’s Term list.
- Retire the legacy list by redirecting `/terms` to the redesigned **All courses** Term list at `/#home-courses`. Existing Term-detail links can still open the redesigned Term workspace.

## Architecture notes

- `POST /api/terms` accepts an optional starting plan in both calendar modes. Preview returns the proposed adoptions, placement, milestone dates, source delivery evidence, and a token. Apply recalculates the preview, rejects a stale token, and creates the new Term, slots, adoptions, and planned revisions in a single transaction. Source queries are reads.
- The redesigned planner reuses the legacy clone's default module-version rule, existing module delivery comparison, Activity revision snapshot writer, meeting placement planner, and milestone dating planner. The legacy clone API continues to serve the saved-date Session and Assessment flow.
- Acceptance spec 12 covers delivery evidence, retained source versions, unchanged source Activities, the target calendar and dated milestones, the current-version option, and the legacy redirect.
