# Topic placements, Activity inspector, and Course flow checks (#166)

## Decisions this change makes

- **Placement scope.** The Topic page lists design-level placements only: Course
  Activities that carry an Introduce, Practice or Assess action for the Topic,
  with the Learning Module that holds each. Term dates and Term items are out of
  scope. One row per Activity lists all of its actions for the Topic.
- **Activity link target.** An Activity has no page of its own. A row links to
  `/courses/<id>?activity=<activityId>#activity-board`. The Course route reads
  `activity` and the board opens that Activity and focuses its inspector heading.
  The Activity ID is used, not the version ID, so the link survives new versions.
  An unknown ID opens nothing.
- **Order.** Module sequence (the same order as board columns), then position in
  the Module. Activities that are cross-cutting or unassigned have no position:
  they follow the Modules, cross-cutting first. Within one Activity, Introduce
  comes before Practice before Assess.
- **"Assessed before introduced".** Compared only between Activities that sit in
  a Module. The earliest assessment is compared with the earliest introduction;
  one finding per Topic. The same Activity, or a later assessment, is not a
  finding. If the only introduction or the only assessment is cross-cutting or
  unassigned, no order can be judged and nothing is flagged.
- **"Introduced, never practiced or assessed".** The Topic has an introduction
  and no Practice or Assess action in any Activity, placed or not.
- **Not added.** A "never assessed" check for a Topic that is practiced but not
  assessed is not part of this change; the prompt names two findings.
- **Findings are advisory.** They appear in the Topic flow and on the Topic page.
  They never disable or block an edit. A count shows at the top of the flow.
- **Placements load separately.** A failure to load them shows an error and a
  retry in that section. The Topic form stays usable.
- **Inspector.** Selecting a card moves focus to the inspector heading, which
  scrolls it into view. Selecting the open card again refocuses it. A Close
  button closes the inspector and returns focus to that card. The Topic list
  scrolls inside a bounded area. The filter matches title, code and category,
  ignores case, keeps its text when another Activity is selected, and is hidden
  while the inspector is limited to one Topic from the Topic flow. The legend is
  one line; each I, P and A button also has a `title` with the full action name.
  Existing accessible button names are unchanged.
- **Course shortcuts.** A "Course shortcuts" navigation in the Course header
  links to the Activity board and has buttons: Go to Topics, Add a Topic, Add an
  Activity type. They open the existing disclosure and forms. The existing
  controls further down stay.

## Architecture notes

- `buildTopicFlow` (`src/lib/redesign-workspace.ts`) returns occurrences sorted by
  Module and Activity sequence. `TopicFlowOccurrence` gains `activityId`,
  `columnLabel`, `moduleSequence` and `activitySequence`.
  `moveScopedToCrossCutting` moves the scoped-unassigned rule out of
  `ActivityBoard` so the Topic page builds the same columns.
- `src/lib/topic-flow-checks.ts` holds the pure `checkTopicFlow` and
  `describeTopicFlowFinding`. No route, schema or dependency is added.
- `TopicPlacements` renders the Topic page section. `TopicWorkspacePage` reads
  `getCourseActivityBoard`, `listLearningModules` and `getLearningModule` through
  `src/lib/redesign-api-client.ts`.
- `ActivityBoard` accepts `initialActivityId`; `CourseWorkspacePage` takes it
  from the page's `activity` search parameter.

## Decisions from the independent review

- **Placement by stable Activity ID.** A Learning Module version pins the Activity
  version it was saved with, so a new Activity version (for example an effort-only
  edit) is not named in the Module. The board response now carries
  `activityIdsByVersionId`. The Course board, the Topic page and the move plan
  read a pinned older version as the Activity's current version. Stored Module
  versions, and so published snapshots, are not changed.
- **One order for every view.** The flow is grouped by stable Topic ID across
  Topic versions, then sorted once: Module sequence, Activity sequence, then
  Cross-cutting before Unassigned. The Course flow and the Topic page share the
  comparator.
- **An Activity in two Modules keeps both places.** Each membership is one flow
  entry, so order checks see all of them. The Topic page lists every Module on the
  Activity's row.
- **Topic shortcut focus.** When the form is already open and Browse topics is
  collapsed, the shortcut opens the disclosure, then focuses the title.
