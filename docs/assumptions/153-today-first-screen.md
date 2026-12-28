# Today in the first screen (#153)

## Decisions

- Place Today directly under the Term title and lifecycle controls. The
  instructor can identify the Term before reading its delivery summary.
  Use four columns on wide screens so the summary is visible at a glance.
  Use two columns at intermediate widths to give the cards room for text.
  Stack the cards on phones, beginning with the next meeting and changes.
- Keep the upcoming milestone and current module in the summary. Show each
  effective Topic action with its verb so instructors can distinguish
  introduction, practice, and assessment. Use the next meeting's summary
  as its preparation notes, consistent with the existing Today panel.
- Place the correction controls after the summary to keep them from pushing
  the meeting, preparation, or Topics below the first screen. The calendar's
  Topic action shortcut still goes directly to the editor.
- List changes in the workspace's existing Activity order so entries for one
  Activity appear together. Expand further changes in place after the first
  three entries so instructors retain their place in the Term.
- Use the change description as the link to the delivered revision record.
  The record identifies the delivered and planned revision numbers, recording
  time, and saved reason. Changes that have no displayable field difference
  use the saved reason or identify the new delivery revision.
- Show an explicit empty state so instructors can tell when no Activities
  differ from plan.
- Use the Term time zone when a milestone has no usable saved zone, matching
  the calendar's handling of older records.

## Architecture notes

- The calendar renders Today in an optional slot after its header. The
  calendar instance retains ownership of the selected date and view. The
  Term workspace retains ownership of loading, lifecycle actions, and
  setup step focus.
- The summary compares the existing planned and delivered revision pointers
  from the workspace's loaded data. Topic action identity uses Topic
  version and action because copied revision rows have new row IDs.
  Milestone comparisons omit revision and row IDs.
- Correction controls use the existing preview and apply endpoints and reload
  the Term workspace after applying. Revision records use in-page fragment
  links, which preserve the Term's route and query.

## Demo viewport measurements

Chromium measured these positions from the top of the viewport at scroll
position zero. The demo Term was active, with the browser clock set to the
first day of the Term. The instructor had removed the Analysis Workflow
introduction from A Question and a Notebook.

| Viewport | Today panel | Next meeting title | Preparation | Named change | Active Topics heading |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1280 × 900 | 246–958 px | 347–371 px | 399–439 px | 348–385 px | 387–403 px |
| 375 × 800 | 416–1810 px | 517–541 px | 569–629 px | 698–735 px | 957–973 px |

The mobile page fit its 375 px width. The meeting, preparation, and change
were visible before scrolling.
