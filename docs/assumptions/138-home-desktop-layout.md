# Home page desktop layout and step links (#138)

- At 1024 px and wider, the home page uses two columns. The left column holds Now and Needs attention. The right column holds Coming up and All courses. Below 1024 px it is one column.
- Each column follows the order of the single column, so the visual order and the keyboard order agree at every width.
- With no active Term, Needs attention has nothing to report and is left out. Coming up then takes the wide column beside All courses.
- A link to a Term can carry `step`, with one of five values: `class-days`, `activities`, `meetings`, `milestones`, or `attention`. The Term page opens that step's panel, scrolls to it, and moves focus there. The page ignores any other value.
- If a step has nothing left to do, focus goes to the calendar's Needs attention list.
- A Term without an Institution calendar has no calendar editor. The class days step then shows a note that says so.
- The milestone dating panel is also offered when its preview has milestones but none can be dated. It lists the reason for each.
- A step on a closed Term opens no form.
- Focus moves only on the first load. A reload after an edit leaves focus alone.
- “Adopt meetings” opens the activities step, because meetings are adopted with the other Activities.
