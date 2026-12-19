# Full-Term demo course (#133)

## Content and schedule

- **Introduction to Data Science** starts with reproducible workflows and Python, then moves through tables, exploration, variation, uncertainty, study design, and modeling. Trip records and station readings give the examples a recurring context. Every module ends with synthesis and a short check.
- Lectures run from 10:00 to 11:15 and discussion/labs from 13:00 to 13:50 in `America/New_York`. These daytime hours give the calendar distinct meeting and deadline times and exercise local-time conversion across daylight-saving changes.
- The 28 work items include 13 preparation exercises, eight checks, three lab write-ups or problem sets, two projects, and two additional practice items. The team station brief runs across weeks from question selection to chart drafting and submission. The independent report opens with a proposal and adds an analysis phase. The notebook check has a due date only. Optional Conversion Practice has a release only.
- Checks typically open and close after a module's synthesis lecture. Each lab has a preparation exercise that opens three days before the meeting and is due Friday morning. Lab write-ups open the day before their Friday anchor and are due Friday. Project phases follow different lectures so their windows expand naturally around recess.
- Effort ranges reflect the activity. Checks take 15–32 minutes, prep exercises 20–71, and write-ups or problem sets 50–130. The team brief takes 180–300 minutes, with separate reading and practice estimates. The final report takes 300–480 minutes.
- The calendar includes the first Monday in September, November 11, the fourth Thursday in November, the third Monday in January, and the third Monday in February. Fall recess continues on the Friday and Saturday after the November holiday. Spring recess runs seven days from the second Monday in March. These rules supply recognizable interruptions across both terms. September and January holidays can precede the first class date.
- Each instructor's in-app demo uses the Institution named `Demo Institution v2 (<instructorId>)`. Calendar writes depend on Institution membership, so the dedicated Institution keeps each instructor's demo calendars separate. Repeat loads match that stored name among the Course's Institution links. A repeat load adds no Terms if that link is absent. The default seed keeps its deterministic demo identity. An earlier default-seeded Course can still add Terms using its existing meeting type and pattern.
- Institution labels call `displayInstitutionName` to show `Demo Institution` for the exact UUID-bearing demo pattern. The formatter preserves other names and applies at render time, so saved Institution names remain available for lookup.

## Delivery history

- The in-app loader records example delivery only while populating a newly created current Term. Design principle 9 protects an instructor's existing data. The synthetic delivery here is part of creating new demo data. Existing Terms and the default seed keep their existing delivery behavior.
- The cutoff uses the zone of the first ordered Term meeting pattern, matching the Term workspace. A meeting on the load day remains planned even if its start time has passed. The rolling selection from [assumption 70](070-demo-data-carries-the-current-and-next-term.md) still advances to the upcoming Term between semesters. For a fixed Term, the same date cutoff includes every placed meeting once the Term has ended.
- Delivery runs after placement and milestone dating so the delivered snapshot starts from the complete plan and the existing dating workflow sees the same anchors. The first lab, Notebook Setup Clinic, omits Execution State practice because setup ran long. The module's synthesis still practices that Topic before the check, preserving Topic order.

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

Demo delivery reads the plans and their highest revision numbers together. It locks the Term and checks ownership and active status once for the batch. Meeting family, calendar slot, and Topic action checks use the loaded relations. The batch uses the regular snapshot writer, including its milestone validation. Each Activity gets its own delivered revision with the original meeting time and slot.

The pointer update checks that each Activity still has the planned revision and base Activity version used to build its snapshot, still belongs to the Term, and remains unarchived and undelivered. The update sets the delivered pointer and lifecycle state together. A changed row count or duplicate revision number raises a concurrency conflict and rolls back the load transaction.

The database script measures wall time and Prisma query events, including transaction boundaries, for two fresh loads against local PostgreSQL. The January 15 fixture loads Spring 2027 before class begins. The December 1 fixture loads Fall 2026 late enough to record delivery for most meetings.

| Load | With batching | Query budget |
| --- | ---: | ---: |
| Before classes | 1,789.2 ms, 346 queries | Fewer than 400 |
| Late Term | 1,408.2 ms, 360 queries | Fewer than 600 |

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
- The database demo test checks that partial pointer updates roll back their
  snapshots and pointer changes in milestone dating and demo delivery.

The demo creates the Term row inside the load transaction with the published
Academic Calendar version and the desired status. Standalone `createTerm`
uses its own transaction and materializes legacy slots before the demo can
apply its versioned calendar and meeting patterns. Reusing it would change
the calendar path or write the slots twice.

Meeting placement validates every affected row before comparing revision
pointers. A request with both a validation error and a stale pointer can
therefore report the validation error first.
