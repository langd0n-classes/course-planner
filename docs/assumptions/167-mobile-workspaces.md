# Mobile workspaces and planning feedback (#167)

## Decisions

- Below 48rem, the board and calendar use the same breakpoint as the existing
  mobile calendar lists. The board starts on the first populated column in
  board order. A picker includes populated modules, Unassigned and Cross-cutting.
  A board with no cards shows an empty state. The Move to list keeps every
  destination so an instructor can start a new column. A successful move
  follows the card and restores keyboard focus. Opening a linked Activity
  brings its column into view. Wider screens retain all drop targets.
- At narrow widths Work week opens for every Term status. At wider widths
  active Terms open on Work week and other Terms on Whole term. The default
  follows the viewport until the instructor chooses a view or date.
- Home links each planned Term from Now when there are no active Terms.
  The link focuses Activate term so the instructor can review and confirm
  the change. With no planned Terms there is no activation target.
- Spell out revision and define it as a saved version near the module list.
  Revision History explains the effect of restoring a version. The Term
  comparison explains planned and delivered versions. Full action names on
  the buttons work on touch screens. The legend connects them to the flow.
- Preview validates the first missing or invalid field and focuses it.
  A slot, target date or start time can identify a target. Add needs a
  type and start time. Replace needs a slot and a destination date or start
  time. Times use the Term zone and the end must follow the start. The
  review heading scrolls to the top of the viewport, and Cancel returns
  focus to Preview.
- Save the form and edit ID in session storage for the instructor and Term.
  This survives a reload in the same tab. Restore the open editor and require
  a fresh preview because the schedule may have changed. Discard, cancel
  edit and successful apply clear the relevant draft. A removed exception
  or slot needs attention before preview. If storage is unavailable the form
  still works in memory.
- Use the effective Activity title in findings, with the adopted label and
  ID as fallbacks. For introduction and practice, use the first dated release
  or work milestone so the check reflects when students can start. Assess
  uses the last dated due milestone. Without a dated start, use the existing
  due-date rule. With no due milestones, use the latest dated milestone.
  Meetings keep their occurrence dates. The calendar's projected dates and
  local time zones apply to all comparisons.

## Architecture notes

- `useNarrowWorkspace` subscribes to the browser media query. The picker
  filters the rendered columns, while movement and Topic flow use the
  complete board. Module refreshes keep the board mounted so the move
  control can regain focus after a save. `TermCalendar` stores the
  instructor's explicit choice.
- The existing Term step route accepts `activate`. The workspace resolves
  it after loading, with the calendar heading as a fallback.
- `TermWorkspacePage` keeps draft strings separate from the preview result,
  token and confirmation. Preview and apply use the existing redesign API
  client. The server still validates the request and checks the schedule.
- `checkTermOrder` supplies both the workspace and change previews. It
  resolves the work start and deadline from the same projected milestones.
  The findings panel uses the workspace's existing effective title map.
