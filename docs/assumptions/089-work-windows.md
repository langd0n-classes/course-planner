# Work windows on the Term calendar (#89)

- Local calendar days are inclusive. A release and due on the same local day occupy one column. Phase markers use dates strictly between the two endpoints, since the bar already shows those boundaries.
- Window dates share the milestone-marker conversion, which honors a milestone's saved zone when present and otherwise uses the Term zone. This keeps legacy milestones and their bars on the same displayed day.
- Archived Activities and Activities without an effective revision follow the calendar's existing visibility rules. When no dated start exists, existing milestone markers and undated-milestone notices cover the available information.
- Rows sort by start date and then title, so changing the visible date range preserves the relative order of windows. A small palette maps stable Activity Type keys to colors, and the adopted type label identifies each type even when colors repeat.
- Expanded desktop views share date tracks for bars and day cards. Wide ranges scroll horizontally to keep the day cards readable. Below the day grid's breakpoint, each list entry gives the full dates and any phases, including phases outside the visible range.
- The demo uses four separate Activities with fixed UTC milestones near the start of a newly populated Term. This makes the examples visible before meeting placement while preserving the existing examples for template-relative dating. Existing demo Terms retain their saved content.
- A bar does not open anything. The Term workspace has no control that opens a coursework or assessment Term Activity, and this build does not add one.
- In a five-day Work week, a window that ends on the weekend shows that it continues after Friday.
