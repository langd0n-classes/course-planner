# Full-Term demo course (#133)

## Content and schedule

- **Introduction to Data Science** starts with reproducible workflows and Python, then moves through tables, exploration, variation, uncertainty, study design, and modeling. Trip records and station readings give the examples a recurring context. Every module ends with synthesis and a short check.
- Lectures run from 10:00 to 11:15 and discussion/labs from 13:00 to 13:50 in `America/New_York`. These daytime hours give the calendar distinct meeting and deadline times and exercise local-time conversion across daylight-saving changes.
- The 28 work items include 13 preparation exercises, eight checks, three lab write-ups or problem sets, two projects, and two additional practice items. The team station brief runs across weeks from question selection to chart drafting and submission. The independent report opens with a proposal and adds an analysis phase. The notebook check has a due date only. Optional Conversion Practice has a release only.
- Checks typically open and close after a module's synthesis lecture. Each lab has a preparation exercise that opens three days before the meeting and is due Friday morning. Lab write-ups open the day before their Friday anchor and are due Friday. Project phases follow different lectures so their windows expand naturally around recess.
- Effort ranges reflect the activity. Checks take 15–32 minutes, prep exercises 20–71, and write-ups or problem sets 50–130. The team brief takes 180–300 minutes, with separate reading and practice estimates. The final report takes 300–480 minutes.
- The calendar includes the first Monday in September, November 11, the fourth Thursday in November, the third Monday in January, and the third Monday in February. Fall recess continues on the Friday and Saturday after the November holiday. Spring recess runs seven days from the second Monday in March. These rules supply recognizable interruptions across both terms. September and January holidays can precede the first class date.
- The v2 Course uses a distinct Institution named `Demo Institution v2 (<instructor ID>)`. A fresh default seed uses the same content at its existing deterministic seed identity. An earlier default-seeded Course can still add Terms using its original meeting type and pattern.

## Deliberate gaps

| Gap | Items |
| --- | --- |
| Introduced and practiced without assessment | Help Channels, Loop Control, Tail Behavior, Classification Thresholds |
| No Topic actions | Notebook Shortcuts, Interactive Charts |
| Class days without meetings | Remaining Tuesday and Thursday slots after Lecture 27 and Friday slots after Lab 13. For Fall 2026 these are December 10 and 11. For Spring 2027 these are April 29 and 30. The number can vary with the November observance. |
| No effort estimate | Optional Conversion Practice |
| Estimated effort without a dated window | Simulation Sensitivity Exercise |

## Architecture notes

`demo-exemplar-content.ts` supplies the snapshot, effort, and pattern definitions. The importer still exports `genericDemoExemplarSnapshot` and accepts the existing `phase_release` role. The database script checks the imported template links, duration, dates, Topic order, and open class days in Spring and Fall.

The demo transaction creates its Term against an owned Course and published Academic Calendar version, then calls calendar preview and apply to build its slots. Holidays and recess produce expected blocked meeting dates. The current Term then goes through module and Activity adoption, meeting placement from the first class day, and milestone dating. Starting placement at the Term boundary makes the entire plan visible when loading mid-Term. New in-app imports fail if the generated calendar cannot fit their meetings. Existing Terms keep their prior plans and calendar versions.

The database script measures the wall time of the first load, which populates a Spring Term. It counts Prisma query events during that transaction, including transaction statements.

### Database statement budget

The first Spring 2027 load used 6,276 SQL statements before batching and 348
after batching. Prisma query events counted both Term calendars, the populated
Term, and transaction boundaries. “Other” includes the instructor lock,
Course and Institution setup, and transaction boundaries. The profiler marked
each stage at its service boundary during both measurements.

| Stage | Before | After |
| --- | ---: | ---: |
| Import | 31 | 31 |
| Effort | 35 | 10 |
| Calendar | 116 | 116 |
| Module adoption | 41 | 7 |
| Activity adoption | 3,975 | 82 |
| Meeting placement | 1,131 | 45 |
| Milestone dating | 935 | 45 |
| Other | 12 | 12 |
| **Total** | **6,276** | **348** |

- Generate offering, Term Activity, and revision IDs in code. Read selected IDs
  and insert rows in batches of 250. The Learning Module route uses the same
  service as the demo and receives the saved offerings in selection order.
- Adoption validates the bulk-loaded rows in selection order and computes its
  preview token from the candidates it will write. It retains the Term lock
  and the independent Activity count check.
- Placement and dating reread only the Activities they will change. They use
  the same snapshot fields and milestone validation as single-Activity edits
  and copy each changed Activity into its own revision.
- Update planned pointers with parameterized compare-and-swap statements.
  PostgreSQL compares nullable planned pointers, and placement also requires
  an empty delivered pointer. A row-count mismatch rolls back the operation,
  including any successful pointer updates and the new snapshots.
- Attach and number meetings in batches within each series. Series creation
  and counter locks still operate per distinct series. Demo effort estimates
  use a parameterized update per batch and detail table.
- The database demo test enforces a budget of fewer than 400 statements. It
  also checks that a partial pointer update rolls back both snapshots when two
  Activities are being changed.

The demo creates the Term row inside the load transaction with the published
Academic Calendar version and the desired status. Standalone `createTerm`
uses its own transaction and materializes legacy slots before the demo can
apply its versioned calendar and meeting patterns. Reusing it would change
the calendar path or write the slots twice.

Meeting placement validates every affected row before comparing revision
pointers. A request with both a validation error and a stale pointer can
therefore report the validation error first.
