# Browse Term Learning Modules by date (#131)

## Decisions

- Keep the adopted module list in Term setup and show the date range on each closed row. Opening a row shows its dated Activities. Undated Activities, Topics, and the planned versus delivered comparison have separate disclosures so the initial page stays compact.
- Keep the Term's module order. Sort dated Activities by calendar date, then adoption ordinal and ID for a stable order on dates with several Activities. Sort undated Activities by the same ordinal and ID rules, with missing ordinals last.
- Show dated canceled Activities with a cancellation label so their scheduled dates remain visible. Exclude archived Activities from the browse view and exclude canceled Activities from the Topic summary, in line with Term coverage. Include Topic actions from undated Activities so the summary reflects the module's adopted work.
- Group Topic actions by Course Topic identity and prefer the current Course title. Use the referenced version's title when the current title is unavailable. List each action once per Topic so repeated actions and pinned versions do not create duplicate rows.
- Use the effective revision's title, with the adopted label as a fallback. An undated meeting opens targeted placement. Other undated Activities open targeted milestone dating. A closed Term, a canceled Activity, or an Activity without a revision gets a reason when the dating control is unavailable.
- The calendar jump expands Whole term to Work week, following the existing date selection behavior. It keeps Work week or Rolling days when already selected. Highlights stay visible while paging and switching views, and Clear highlight removes them. Return to module focuses its disclosure without resetting the calendar.

## Architecture notes

- Module membership comes from each Term Activity's adopted Term Learning Module ID. The projection groups the existing effective revisions and Course Topic versions. It uses the occurrence model and date selector shared with Term coverage, so meeting time zones and milestone precedence agree.
- The Term calendar exposes its existing item inspector and date selection to the module list. Drawer close restores focus to the Activity button. Highlights cover meeting and milestone entries, work windows, and matching dates in the Whole term grid.
- Dating uses the existing placement and milestone forms, including preview and apply through the redesign API client. Workspace reloads recompute the dates from the resulting revisions.

## Demo page height

Chromium document scroll height at a 900 px viewport height, measured on the same demo Term after network idle and font loading. The module disclosures started closed.

| Viewport width | Before | After |
| --- | ---: | ---: |
| 1280 px | 2,544 px | 2,544 px |
| 375 px | 4,038 px | 3,918 px |

Both widths fit horizontally. The keyboard walkthrough opened a module and its Activity drawer, closed the drawer, jumped to the first date, and returned to the module with the selected date retained.
