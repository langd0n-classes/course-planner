# Teaching effect in exception and correction previews (#163)

## Decisions

- **What "Affects" lists.** Three groups, in this order: Topics that lose an
  action level, order findings the change adds, and Learning Modules whose
  live meeting count changes. Each group is empty when it has no entry. When
  all three are empty the section is one line: "Nothing in the teaching plan
  is affected."
- **A lost action is a lost level, not a lost link.** A Topic is listed for
  Introduced, Practiced or Assessed when the current Term has at least one
  such action and the proposed state has none. A Topic that keeps the level
  through another meeting or coursework item is not listed. One entry names
  every level the Topic loses.
- **Only new order findings appear.** The Term order checks run on both
  states. A finding appears only when the proposed state adds it, matched by
  kind, Topic and Term Activities. An existing problem is not blamed on the
  change, and a change that moves a date but keeps the same pair of
  Activities does not repeat the finding. Every finding kind is shown, not
  only "before introduction": a lost introduction produces "never
  introduced", a moved deadline produces "due before linked meeting", and
  the instructor needs both. The sentence is the one the Term order panel
  uses.
- **Which module counts as affected.** A Learning Module is listed when one of
  its Activities changes in whether it counts toward coverage, in its
  resolved date, or in its effective revision. The number is the module's
  dated, non-cancelled meetings before and after. The module's window is the
  span of its own dated Activities, so a meeting with no date is not counted
  as left. A move inside the module that keeps the count still lists the
  module, which tells the instructor the module was touched.
- **Delivery corrections use the same states.** The proposed revision becomes
  the Activity's current revision for the pointer being advanced (delivered
  by default). The planned revision stays as saved. The current state is the
  Term as saved.
- **Topic titles.** Titles come from each Topic's current version, as in the
  Term views, even when the Activity references an older version.
- **Apply is never blocked.** The section is information. The exception
  preview token includes the result, so Apply fails with the existing
  "preview again" conflict if the facts behind the result changed. The
  revision preview token does not include it, because that token covers the
  draft the instructor sends, and the result does not alter what Apply
  writes.
- **Contract.** `affects` is required on the exception preview response and
  optional on the revision preview response. Other editors use the revision
  preview and do not show the section. The server always sends it.
- **Acceptance.** Spec 10 previews the first undelivered demo meeting's
  cancellation, reads the server's `affects` from the preview response, and
  checks that the section shows it, above Apply, with Apply enabled. It does
  not assume the demo content produces a particular finding. The spec is
  registered in `playwright.acceptance.config.ts`, which starts one server for
  each spec.

## Architecture notes

- `src/lib/term-affects.ts` holds `computeTermAffects`, a pure function over
  two Term states. It calls `buildTermCoverage`, `buildTermModuleDates` and
  `checkTermOrder`, the functions the Term workspace uses, so the preview and
  the applied Term agree.
- `src/services/redesign/term-affects-service.ts` loads the Topic versions,
  prerequisites and Learning Module titles that both states share. The
  exception preview passes the calendar states it already builds. The
  revision preview loads the Term as saved and substitutes the proposed
  revision. It reads the same tables as the exception preview, with the same
  zone rule: first saved meeting-pattern zone, then Institution zone, then UTC.
- The revision preview now loads the Term's calendar inputs. It costs one
  extra round of reads per preview.
- `TermAffectsSection` renders the result for both previews. The contract
  type is `TermAffectsDto`. No schema change, migration or dependency.

## Review fixes

- **Both Topic version sets load.** A correction preview loads the Topic
  versions of the saved revisions and of the proposed one, so a Topic whose
  only action was on the replaced revision still appears in the current state.
- **The proposed state carries the lifecycle Apply writes.** With the delivered
  pointer, or the planned pointer while nothing is delivered, the Activity's
  lifecycle becomes the proposed revision's status. Each state holds its own
  Term Activities.
- **One exception order and one Term zone.** Previews and the workspace read
  exceptions by target date, start, creation time and id. The single-Term read
  returns `timeZone` (first meeting-pattern zone, Institution zone, then UTC),
  and the workspace uses it before any browser zone.
- **Order checks read projected deadlines.** A deadline that follows a moved
  meeting is compared at its projected instant. A milestone finding carries the
  milestone id, which also keys the rendered list.
- **The revision preview looks the Instructor up.** It no longer provisions a
  row for an account that has none; it answers 401, as the exception preview does.
