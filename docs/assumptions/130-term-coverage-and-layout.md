# Term coverage and layout (#130 and #142)

## Coverage

- Coverage tracks the Course Topic catalog by Topic identity. An action on a pinned older Topic version counts toward the same Topic. The selector uses the current title and sorts by title, so the instructor can find a Topic in a large catalog.
- Coverage health measures dated evidence. Meetings contribute on their calendar occurrence date. Coursework and assessments contribute on their dated milestone dates. Multiple milestones on the same date count once per Activity, Topic, and action. This matches what the instructor can find on the calendar. Undated work is available in Needs attention and Workload. Canceled and archived Activities supply no evidence.
- A complete Topic has introduce, practice, and assess evidence. A Topic with zero dated evidence is uncovered. All other Topics are partial. “Never practiced” and “Never assessed” apply after a dated introduction. Date order checks flag sequence problems.
- The assessment count uses the assessment behavior family of each effective revision and includes undated assessments. The assessment disclosure opens the same item drawer as a calendar event.
- The overlay shows compact action counts per day. Selecting a Topic filters those counts and shows every dated occurrence for that Topic. Date rows open the source Activity. The gap list is collapsible and selects Topics by name. This keeps the calendar usable with 64 Topics.

## Layout and actions

- Term setup groups the editing controls with the module list and mounts the forms on demand. A compact module summary opens its snapshots and notes. The delivered snapshot appears when a delivered module version exists.
- Existing step IDs remain the focus targets. Module adoption is the fallback for the Activities step when there are no adopted modules. A step can focus a read-only destination on a closed Term.
- Workload opens Student effort and its existing estimate and override editors. Whole Term retains weekly totals. Work week and Rolling days show the matching weekly workload.
- Needs attention retains date-order findings, alternate finals scheduling, canceled-meeting context, class-day progress, and a disclosure for calendar date sources and instructional capacity. The disclosure retains slot provenance. Remaining schedule gaps expand in place.
- An empty meeting slot opens a placement form with the date fixed and the expected start time filled when available. The form offers compatible unplaced meetings. If the Term has no compatible meeting or is closed, the notice explains why placement is unavailable. Bulk placement remains in Term setup.
- Date-order checks open the specific undated Activity or milestone. Missing work-window dates open the item's editor with the relevant existing or new milestone selected. Blocked automatic dating offers manual dating. An explicitly entered date uses a fixed instant for a linked milestone and a standalone instant for an unlinked milestone.
- Calendar exceptions use enabled Activity Type names and retain the saved selection when editing an older exception whose type is no longer enabled. Time fields use the first Term meeting pattern's zone and fall back to the browser zone for Terms without a pattern, matching the calendar.
- The active Term's Today panel handles Topic-action corrections for its next scheduled meeting. That meeting's drawer links directly to the control. Other meeting drawers explain the scope of the editor.

## Architecture notes

- The Term occurrence model resolves meeting and milestone dates from the effective revision. The workspace passes this model to the calendar and builds the coverage index from the same model and revision pairs. Coverage health, uncovered counts, and the assessment list use the index.
- Topic actions resolve through loaded Topic versions to stable Topic IDs. More than 100 older versions can be resolved when the Activities reference them.
- The shared action notice requires an action or a reason at the type boundary.
- Date-specific edits call the existing Term Activity revision preview and apply endpoints through the redesign API client. The preview token and expected revision protect the apply operation. Placement advances the planned pointer. Milestone dating advances the effective pointer and preserves the current Topic actions and other milestones.
- Local inputs use the existing zoned-time parser and its clock-change behavior. An unchanged exception time retains the original instant.

## Demo page height

Measured the same demo Term after client data and fonts loaded. Values are Chromium document scroll heights with a 900 px viewport height and setup panels closed.

| Viewport width | Before | After |
| --- | ---: | ---: |
| 1280 px | 9,597 px | 2,507 px |
| 375 px | 14,100 px | 3,985 px |

The demo showed 58 complete Topics, four partial Topics, two uncovered Topics, and eight assessments. The 375 px viewport had a 375 px document scroll width.

### Review follow-up

- Targeted placement and milestone dating compare the previewed instant's
  date with today in the Term's time zone. Applying a past date requires
  explicit confirmation for that preview. A new preview clears confirmation.
  Placement interprets local time in the selected meeting's resolved zone.
- Coverage records an Activity's Topic actions on its meeting date or, for
  other Activities, its dated due milestone. Without a dated due milestone,
  it uses the earliest dated milestone. If several due dates exist, it uses
  the earliest. Closed Terms retain their historical coverage.
