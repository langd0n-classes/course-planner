# Order findings in previews, uncovered assessments, and Activity links (#98, remaining work)

The checks stay advisory. No finding blocks a preview or an Apply.

## Decisions

- **Both directions in one section.** The "Affects" section lists the order findings a change
  adds, then a group "No longer reported" for the findings it removes. A finding is removed when
  the current Term has it and the proposed state does not. The match key is the same as for added
  findings (kind, Topic, both Activities, milestone). A change that only removes findings is still
  an effect, so the section does not say "Nothing in the teaching plan is affected." The contract
  field is `resolvedOrderFindings`, required on `TermAffectsDto`. The server always fills it.
- **Every date-changing preview shows it.** The calendar exception preview, the delivery
  correction and Term Activity schedule previews (`TargetedScheduleForm`), the bulk confirm
  preview, and the meeting placement, milestone dating and Edit calendar previews all render
  `TermAffectsSection`. The three bulk previews compute it in `previewMeetingPlacementWithAffects`,
  `previewMilestoneDatingWithAffects` and `previewTermCalendarWithAffects`. The routes call these.
  The plain `preview…` functions are unchanged and carry no Affects. The preview token does not
  cover it. Each builds the Term's calendar input as it will stand after the change
  (`changedStateAffects` in `term-affects-service.ts`) and diffs the two states.
- **Edit calendar rarely reports.** Applying a calendar edit never moves a placed meeting: it
  keeps its slot and start time, and a slot that holds a meeting cannot be removed. The preview
  still runs both states through the checker, so a change that does move a date is reported.
- **Links keep the preview.** A link inside an Affects section asks before it opens an Activity,
  because the inspector then replaces the open one and the unapplied preview is lost
  (`GuardPreviewLinks`). The findings panel has no preview, so its links open at once.
- **Starting-plan preview.** A new Term has no findings, so every finding in the plan is one the
  plan adds and none is removed. The server runs the same checker on the plan as placed
  (`checkStartingPlanOrder`, `src/lib/term-start-order.ts`) and returns `orderFindings` on
  `TermStartingPlanPreview`. The preview shows them under "Date order in this plan". They are
  named but not linked: the new Term's Activities do not exist yet. The list is part of the
  preview token content, so a changed plan still demands a fresh preview.
- **Not covered, without #92.** Term-scoped completion marks (#92) are not built, and #92 stays
  open. The check uses the #164 "not covered" marker on delivered Topic actions instead. New kind
  `assessed_after_uncovered_introduction`, one finding per Topic, for its earliest dated Assessed
  action that qualifies. An Assessed action qualifies when no covered introduction counts for it and
  either (a) a delivered Introduced action of the Topic, dated on or before it, is marked not
  covered, or (b) the Assessed action is itself in a delivered revision.
  "Counts" means: a covered Introduced action dated on or before the assessment's date. When the
  assessment is delivered, a meeting introduction must be delivered too. Coursework has no
  delivered revision, so a covered coursework introduction counts as it stands. A planned
  introduction before a planned assessment is accepted, because the plan may still be on track.
- **Same-day introductions count.** An introduction on the assessment's date is accepted, as in the
  existing "before introduced" checks (strict "before" comparison).
- **A not covered Assessed action is ignored.** It is not an assessment that happened. An
  undated introduction of the Topic suppresses the check, as it suppresses the other Topic checks.
- **Overlap with older findings is kept.** When the introduction is missing, "never introduced"
  or "assessed before introduced" may also appear for the same Topic. The new finding adds the
  reason (the introduction was recorded as not covered) and the case of a delivered assessment with
  only a planned introduction. Dropping the older finding would change #105/#114 behavior and tests.
- **A finding links the Activities it names.** The second Activity is the not covered
  introduction when one exists (its date is the second date), otherwise null.
- **Names come with the finding.** `TermAffectsOrderFindingDto` carries `topicTitle` (the Topic's
  current title, also in the starting-plan preview) and `activityTitles` (the effective revision's title, else the adopted label, or "an Activity" when neither exists, in
  the state the finding comes from: the proposed state for added findings, the current state for
  removed ones). Each item reads: sentence, "Topic: <title>", then each Activity with its date.
- **Links open the Activity in the Term workspace.** A Term Activity has no page of its own. The
  link opens the same inspector the calendar uses (`ModuleCalendarControls.openItem`). A React
  context (`TermActivityLinkProvider`) carries the opener, so previews inside the inspector or the
  Today panel need no new props. Without a provider the Activity name is plain text.
- **Acceptance.** Spec 15 follows the demo Term: it finds a meeting that introduces a Topic that an
  Activity assesses and nothing else introduces, records it as not covered, and checks the preview
  adds the finding (with Topic, Activity names, dates and links). It applies the correction, checks the
  findings panel, opens an Activity from its link, then previews recording the Topic as covered and
  checks "No longer reported". The spec is registered in `playwright.acceptance.config.ts`.

## Architecture notes

- `src/lib/term-order-checks.ts` records delivered Introduced actions marked not covered
  (`isNotCovered`) beside the covered ones and adds the new kind. `coveredActions` is no longer used
  here; the loop skips each uncovered action and counts none as unmapped.
- `src/lib/term-affects.ts` gains `resolvedOrderFindings`, `describeOrderFinding` (names for a
  finding) and the removed-finding diff. `computeTermAffects` stays pure.
- `src/lib/term-start-order.ts` builds minimal Term Activity DTOs from a starting plan and calls
  `checkTermOrder`. `term-start-service.ts` supplies the placements, milestone dates and the
  Course's prerequisites.
- `TermActivityLink.tsx` holds the context and the link. `TermAffectsSection` and
  `TermOrderFindingsPanel` use it. `TermStartingPlanPreview` shows the plan's findings.
- No schema change, migration or dependency. `ARCHITECTURE.md`, `docs/phase-roadmap.md` and
  `docs/plans/` are unchanged.
