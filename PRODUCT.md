# Product
<!-- impeccable:product-schema 1 -->

## Platform
web

## Users
Higher-education instructors, often with teaching assistants and alternate instructors. They use the app in two situations: before a term, when they build or adapt a course and lay it onto a term calendar, and during a term, when class time is lost or an activity runs long and they must decide what moves next. The second situation is the one that matters most.

## Product Purpose
Create and run courses. An instructor designs a course once (topics, learning outcomes, activities, assessments, and learning modules) and runs it in many terms. During a term, the app keeps the plan current: it records what actually happened, keeps it separate from what was planned, and shows what a change affects before the instructor commits it.

Success: an instructor answers "what does losing Thursday's lecture break, and what do I change?" in minutes, not an hour.

See `docs/why-this-exists.md` and `docs/design-principles.md`.

## Positioning
"A course plan has to survive contact with the course." Curriculum-mapping tools serve annual program review. The LMS delivers content and grades. Calendars overwrite the plan when it changes. This app holds the course structure across terms and through a running term, with planned and delivered kept apart.

## Operating Context
- Integrates with the LMS (Blackboard, Canvas), where content is delivered and grading happens. Today the integration is export and upload. LTI is planned for later.
- Course content stays in GitHub, Google Drive, or the LMS. The app holds links to it.
- Used at a desk to plan, and between classes to adjust. Both desktop and phone widths must work.

## Capabilities and Constraints
- Course design: topics with prerequisites, learning outcomes, activities, assessments, and learning modules, each versioned.
- Assessments: create them, schedule them, track changes to them, and map them to learning outcomes and topics.
- Terms: class days, meeting patterns, holidays and exceptions, a term calendar, and milestones.
- Coverage: where each topic is introduced, practiced, and assessed, and where gaps are. Gaps matter more than coverage.
- Running a term: planned and delivered revisions; the past changes only by an explicit instructor action.
- Stores no data that identifies a student.
- Generic: nothing specific to one course or institution.
- AI assists the instructor and proposes changes for the instructor to accept, edit, or reject. It does not generate the course.
- Terms used in the interface: Course, Term, Topic, Activity, Learning Module, milestone, class day.

## Brand Commitments
"Course Planner" is a working name. A new name is undecided.

## Evidence on Hand
- A demo course: 64 topics and a full term of scheduled content, in the seed data.
- No testimonials, user counts, or adoption figures exist. Do not invent them.

## Product Principles
1. The app is the workspace. Every instruction on a screen links to the place where the instructor does it.
2. Preview a change before committing it.
3. Show gaps before coverage.
4. The past does not change by itself.
5. The instructor decides. Tools and AI propose.
