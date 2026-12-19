# Course and Topic pages (#143 and #142)

## Layout and actions

- Put the Course header and unfinished setup above Terms, Learning Modules, and the Activity board. Show only the next setup step. The institution name, the Terms list, and the Create term button show progress after setup. The term form opens on demand to keep the lists visible and avoid fetching calendar details until needed.
- Student effort sizes and part kinds share one disclosure and load when it opens. This keeps the existing vocabulary editors together. The board still reads the size labels it needs for effort summaries.
- Activity board columns scroll vertically within a bounded height. The board itself scrolls horizontally. Topic flow uses two columns on wide screens and wraps its Activity names on narrow screens so a long Activity title cannot force page-wide scrolling.
- Activity placement starts with an Activity selector on the Topic’s gap. The chosen Activity opens with that Topic’s Introduce, Practice, and Assess controls. The instructor can expand all Topic actions. When no Activity or saved Topic version exists, the notice explains the missing data.
- Prerequisite search matches title, code, and category. It excludes the current Topic and already selected Topics. Selecting or removing a prerequisite returns focus to search. The results scroll inside a bounded list, and Save and Cancel stay at the bottom of the viewport while editing.
- Course details share a single form. Changing a placeholder title or number clears its corresponding placeholder flag. Saving only another field preserves the flag. Blank descriptions become empty descriptions.
- Creating an Activity Type from a Course enables its first version for that Course, so an instructor can use it immediately in a meeting pattern. The form retains the existing published-version default. Meeting pattern options continue to use enabled, non-archived meeting types, including pinned older versions. The measured demo supplied enabled Lecture and Discussion/Lab versions and already showed both controls before the change. The creation path exposed the missing-enablement case.
- An undated item uses the title from its effective Term Activity revision. Finding labels elsewhere in Date order checks retain their current behavior.

## Additional instruction links (Part B, item 8)

| Instruction or state | Destination |
| --- | --- |
| “Create an academic calendar first, then create the first term.” | Course setup opens the academic calendar creation form. The term form opens the same control for its selected institution. |
| “Create the first term from this workspace.” | Opens the Course’s term creation form. |
| “Create the first custom label, then reuse its historical versions as the course design grows.” | Opens the Course’s Activity Type creation form. |
| “Conflicts (must resolve before applying)” | Returns from the calendar preview to editable term details. |
| “Select at least one meeting day.” | Focuses the first day in the term’s meeting pattern. |
| “Set a day, start time, and end time for at least one meeting type.” | Focuses the first meeting pattern control. |
| “Enter a valid time zone.” | Focuses the meeting time zone input. |
| “Unable to load institution terms.” | Retries loading terms for the selected academic calendar. |
| “Publish uses the saved draft; save edits first.” | Submits the Learning Module edit form. While the Activity list is loading or unavailable, the notice explains why saving is unavailable. |
| “Add a meeting Activity Type” in Term calendar editing | Opens the Course’s Activity Type creation form with the meeting category selected and focus on the label. |

## Review fixes

- A board refresh failure shows a retry beside the last successful snapshot for that Course. The Activity detail stays mounted while that snapshot is visible.
- The open Activity editor retries its size choices independently of part kinds and keeps its draft inputs while the request runs.
- Prerequisite results put code and category on a secondary line. A result without a title uses its code as the title. The live region reports the number of eligible matches after excluding the current Topic and selected prerequisites.

## Architecture notes

- `GET /api/courses/[id]/activity-board` checks the authenticated instructor’s Course ownership in the read transaction. It returns current Activity versions, Topic actions and duplicate links, Learning Module scopes, and student effort sizes. Related actions are grouped in one query across the referenced Topic versions. The same route handles retries and refreshes after effort settings change.
- The board resolves pinned Topic versions to Topic identities for flow display, so advancing a Topic’s draft does not create a false placement gap. Writes continue to use the existing Activity version routes.
- The Course workspace reuses Topic versions already returned with Topic details. It fetches only other versions referenced by Learning Module history. Course details use the existing Course PATCH route.
- Activity Type creation accepts an optional Course ID on the existing route. The service checks Course ownership and creates the Course’s enabled-version row in the same transaction as the type and its first version.
- Term creation continues to use the same preview and apply workflow. Its disabled-preview notices open the control for the first unresolved prerequisite. The institution term action opens the add form when the calendar has no terms.

## Demo measurements

Measured document scroll height in Chromium with a 900 px viewport height, after the page reached network idle and fonts loaded. Forms and disclosures started closed where available. API counts include requests from a fresh Course navigation after demo creation.

| Width | Course height before | Course height after | Topic height before | Topic height after | Course API calls before | Course API calls after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1280 px | 7,703 px | 4,768 px | 4,903 px | 1,018 px | 366 | 94 |
| 375 px | 21,256 px | 10,334 px | 5,035 px | 1,204 px | 366 | 94 |

The Activity board itself went from 206 requests to one. On desktop the Terms heading begins 311 px from the top and Learning Modules begins at 534 px. On both widths the top of Save topic is 850 px from the top of the initial viewport. Both pages fit the 375 px viewport horizontally.
