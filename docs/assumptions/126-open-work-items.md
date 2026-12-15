# Opening work items from the Term calendar (#126)

- A milestone on a meeting without a calendar entry opens the read-only drawer. The milestone still has an owner, and the delivery controls need a dated meeting entry.
- Work window endpoints and phases follow the same milestone rules as the calendar bars. The drawer describes missing endpoints or a due date before its start and lists all milestones in revision order, so the dated and undated details remain available even when a bar cannot be drawn.
- Milestone times use each milestone's saved zone and fall back to the Term zone when the saved zone is missing or invalid, matching calendar date placement. Materials come from the Topic versions in the displayed revision, matching the meeting inspector.
- A workload item can be opened from the out-of-Term effort list as well as from the weekly and undated lists. The outside share is another entry point for the same Activity.
- Work and milestone buttons start their accessible names with the visible text in display order. Work buttons add any unclipped window endpoints absent from their text. A milestone button adds its Activity title and calendar date when absent from the marker text. An item without endpoints adds any available milestone dates, or “no dates.” Each name ends with “Open details.”

## Architecture notes

- Calendar inspection uses the stable Term Activity ID. The exported `useCalendarItemInspector` hook provides the `openItem(activityId, trigger)` callback for calendar controls and future overlays. `TermCalendar` resolves the current effective revision and chooses the meeting inspector when there is a meeting entry, or the exported `WorkItemInspector` otherwise.
- The shared `InspectorDrawer` owns the dialog markup, initial focus, Tab wrapping, Escape, backdrop dismissal and Close button. The calendar owns focus restoration because it can resolve the opening control and its alternatives after the drawer closes. Controls use a surface-specific `data-event-key` and a stable `data-event-activity-id` to support that lookup.
