# Delivery corrections for any meeting (#164)

## Decisions

- **"Not covered" lives in the Topic action's `provenance`.** A delivered Topic action
  that was not taught carries `{ "delivery": { "coverage": "not_covered" } }`. The
  `provenance` column is JSON, already part of the contract and the request schema, so
  the current schema represents the fact and no migration is needed. The action keeps its
  level, so the record still shows what was planned for the meeting. The planned revision
  is not rewritten.
- **A not covered action counts for nothing.** Coverage, module Topics and the order
  checks ignore it, as if the action were absent from the delivered record. The meeting
  still counts as a live, delivered meeting. A delivered record that differs from the plan
  only by a not covered action counts as a change from the plan.
- **Carrying creates a new planned action, in the same apply.** A carry names the Topic
  action and a target meeting. The apply writes the delivered revision on the source,
  then writes a new planned revision on each target (a copy of its planned revision plus
  the action) and moves the target's planned pointer. The target's earlier planned
  revision stays in its history. The delivered pointer, lifecycle and milestones of the
  target are not touched. If the target changed after the preview, the apply fails with
  the existing "preview again" conflict. The preview token covers each target's planned
  revision id.
- **Provenance both ways.** The server writes `carriedTo` (the target) on the not covered
  action and `{ "carriedForward": { termActivityId, revisionId } }` on the new planned
  action, with the id of the delivered revision created in the same apply. The client does
  not send either marker for the carry.
- **What a carry target can be.** A dated meeting in the same Term, strictly later than
  the source (date, then start time, as the calendar saved them before this correction),
  not archived, not delivered, not cancelled. A past meeting that is still awaiting
  confirmation is allowed. A target that already plans the same Topic action is refused,
  because a duplicate pair is not stored. Only a delivery correction on an active Term can
  carry, and the action must be marked not covered in the same request.
- **Carries to one meeting share one revision.** The apply groups carries by target, so a
  target gets one new planned revision with every action added to it, and the token holds
  each carry with the target's planned revision id.
- **An action is carried once.** The server refuses a carry when the current delivered
  action already has `carriedTo`. To move a carry, remove the action from the old target as
  a planned edit with its own preview, then carry it again.
- **The server owns the carry markers.** A draft keeps `carriedTo` and `carriedForward` only
  when the same Topic action in the current record has them; a client cannot add or change
  one. Changing a carried action back to "Covered" leaves the planned copy on the target,
  and the preview warns about it.
- **A carry already recorded is not repeated.** The editor shows the saved target.
  Sending a carry only when the target changed keeps a second save from failing on the
  target's existing action.
- **Coverage is offered after the meeting is held.** The "What was covered" group shows
  for delivered meetings and past meetings awaiting confirmation; saving on the second
  kind also records the delivery. A future meeting shows a sentence instead. Removing a
  delivered Topic action still deletes it from the record, and the text beside the button
  points to "Not covered" for an action that was planned and not taught.
- **Past-date confirmation covers meetings.** The existing `requiresPastConfirmation`
  flag now also applies to a delivery correction that changes a meeting already held: its
  saved start (or, without one, the end of its slot date) is before now and the proposed
  title, summary, times, status, modality or Topic actions differ from the current
  record. The preview reports the flag, the apply refuses without `confirmedPast`, and the
  token covers the flag. Confirming a meeting exactly as recorded changes nothing and needs
  no confirmation, which keeps "Confirm delivery" one step. Today and the meeting
  inspector show the same checkbox and hold Apply until it is checked.
- **Bulk confirm uses the calendar's own states.** It confirms the meetings the calendar
  model calls "awaiting confirmation" (held, undelivered, not cancelled by the revision or
  a calendar exception) between two inclusive Term-zone dates. It lists every other meeting
  in the range as skipped with its reason: cancelled, already confirmed, or not held yet.
  Each confirmed meeting gets one delivered revision with the planned title, summary,
  detail, Topic actions and milestones, the change reason "Confirmed as planned.", and the
  delivered pointer. The planned pointer is unchanged. The Term must be active.
- **Bulk confirm needs no past-date checkbox.** The revisions equal their plans, so no
  record changes, and the preview names every meeting. The preview token covers the range,
  each meeting id and its planned revision id; a changed plan makes the apply fail as stale.
  The apply is one transaction under the Term row lock. The "Affects" section treats
  each delivered revision as the planned one.
- **Choosing the meeting.** The select lists every live meeting from the calendar with its
  series label and date, marks past unconfirmed and delivered ones, and opens on the next
  meeting. The calendar inspector's "Correct this meeting in Today" selects its meeting and
  moves focus to the select. Without a calendar model the select lists only the next
  meeting. The milestone correction still acts on the next milestone.
- **Layout.** Each task is a labelled group (What was covered, Cancel or move, Topic
  actions, Milestone, Confirm as planned) with bordered buttons. Button names that existing
  tests and specs use are unchanged.
- **The inspector preview shows "Affects".** Every correction preview now does.
- **Acceptance.** Spec 13 sets the browser date to the third meeting that has a Topic
  action, so two meetings are past in the browser. It records one Topic action as not
  covered on the first, carries it to the third, and checks the planned and delivered
  records through the API. It then previews "Confirm as planned" for the range and checks
  the preview against the server's own answer. The server reads its own clock, and the demo
  Term can lie in the server's future, so the spec follows the server's
  `requiresPastConfirmation` flag and its list of meetings, as spec 10 follows `affects`.
  It confirms the meetings when the server lists any. `npm run test:delivery-corrections-db`
  covers the past-date flag and the bulk apply against Postgres with dated past meetings. The
  spec is registered in `playwright.acceptance.config.ts`.

## Architecture notes

- `src/lib/topic-action-delivery.ts` holds the provenance helpers (`isNotCovered`,
  `withCoverage`, `carriedProvenance`, `coveredActions`). `term-coverage`, `term-module-dates`
  and `term-order-checks` filter through `coveredActions`; `term-calendar` includes the
  marker in its "differs from plan" signature.
- `TermActivityRevisionPreviewRequest` gains `carryForward`; the apply response gains
  `carriedRevisions`. `src/services/redesign/term-carry-forward.ts` validates each carry
  against the calendar model and builds the target's proposed planned revision.
  `buildRevisionPreview` in `term-activity-service.ts` resolves carries, marks the source
  actions, and decides the past-date flag. `revisionAffects` takes the targets' proposed
  planned revisions, so the preview shows the effect of the whole apply.
- `src/services/redesign/term-bulk-confirm-service.ts` previews and applies the bulk
  confirmation. Its routes are `POST /api/terms/[id]/bulk-confirm/preview` and `/apply`.
  `confirmAsPlannedAffects` in `term-affects-service.ts` computes its Affects section.
- Today's corrections moved out of `ActiveTermDailyDriver` into `DeliveryCorrections`
  (meeting choice, milestone, review panel), `MeetingCorrections` (the per-meeting groups,
  keyed by meeting) and `BulkConfirmPanel`. `ActiveTermDailyDriver` accepts
  `correctionTargetId` and `onCorrectionTargetChange`, and the Term workspace holds that state.
- No schema change, migration or dependency.
