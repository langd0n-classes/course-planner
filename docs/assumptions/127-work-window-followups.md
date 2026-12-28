# Work window follow-ups (#127)

## Decisions

- **Continuation in a five-day Work week.** A window continues past the visible range only when it reaches a day that the neighboring page shows. In a five-day Work week, a window that ends on a Saturday or Sunday does not continue after Friday. A window that starts on a Saturday or Sunday does not continue before Monday. A window that lies wholly on hidden weekend days is not drawn in that week; it appears when the instructor opens a weekend-inclusive range (Rolling days, or a Work week widened by choosing a weekend date). Every other range keeps the earlier rule.
- **Work week detection.** The weekend rule applies when the view is Work week and the range has five days. A Work week widened to seven days by an explicit weekend date uses the plain rule.
- **Color order.** Each Activity Type takes the next color by its position in the sorted list of Activity Type keys of all work windows in the Term, not of the windows in view. The color of a type does not change when the instructor pages or switches view. It can change when the Term gains a window of another type. The Term workspace's `activityTypes` list does not give a Course order: it is sorted by label, holds only the Activity Type versions the Course has enabled (a type in use can be missing), and loads as an empty list when the load fails. The task excludes a schema change, so the Term's own windows give the stable order. A component test pages forward and checks that a type keeps its color.
- **Palette size.** The palette grows from five to eight colors (adding cyan, orange, and fuchsia, each in the same border, background, and text shades as the others). A Term with more than eight types repeats colors. The type label stays on the bar and in the list.
- **Same-day phases.** A `phase_release` or `review` milestone on the start day or the due day is a phase of the window. It shows in the bar, the list, and the inspector. Start and due milestones are never phases, so none repeats.
- **Narrow-screen list.** The `md` breakpoint (768px) is checked in the browser acceptance spec `16-work-window-breakpoint`: the list shows at 767px and the bars show at 768px.
- **Browser coverage of the weekend rule.** The weekend rule is covered by unit and component tests. The demo course dates are not fixed to a weekend, so the browser spec does not assert it.

## Architecture notes

- `clipWorkWindows` in `src/lib/term-calendar.ts` takes an optional `{ skipWeekends }` argument. Without it the function behaves as before, so the workload code is unchanged.
- `workWindowTypeOrder` returns the sorted Activity Type keys. `TermCalendar` passes the order from the whole model to `WorkWindows`, which maps a key to a palette position.
- `workWindowDates` includes phase milestones on the start and due days. `WorkItemInspector` and the calendar share this function.
- No schema change, migration, or dependency.
