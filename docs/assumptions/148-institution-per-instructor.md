# 148 — Each instructor gets their own Institution

Operator decision, 2026-12-28: keep separate Institutions until shared
Institutions (#116) are designed. Creating an Institution always makes a new
row; Institution.name is no longer unique.

## Decisions

- **The migration drops the unique index.**
  `20261228120000_institution_name_not_unique` runs `DROP INDEX "institutions_name_key"` and `@@unique([name])` leaves the
  schema. No other schema change.
- **The archived-name check goes away.** It looked up an existing row by name.
  With no lookup, a name that matches an archived Institution makes a new row.
  `InstitutionNameConflictError` and the route's 409 branch had no remaining
  caller, so they are removed.
- **The same instructor repeating a name gets a second row.** "Whatever the
  name" has no exception for the creator.
- **`POST /api/institutions` still returns `created`**, always `true`, with
  status 201. The response contract does not change.
- **The demo loader keeps the `Demo Institution v2 (<id>)` name** (and
  `displayInstitutionName` still hides the suffix). A repeat load finds the
  Institution through the demo Course's `CourseInstitution` link, restricted to
  an Institution the instructor is an active member of. Name alone no longer
  selects it, because another instructor can now hold the same name.
- **Existing rows and memberships are untouched.** Institutions that were shared
  before this change stay shared, and each active member can still write their
  calendars, until the operator decides whether a data migration splits them or
  #116 handles them. A production count of Institutions with more than one
  active member is pending.
- **A repeat demo load with an inactive owner membership changes nothing.** The
  loader finds the Institution only through an active membership. With the
  membership inactive it finds none, returns the existing Course with
  `created: false`, and adds no Term. `scripts/institution-isolation-db.test.ts`
  covers it.
- **A failed link retry reuses the created Institution.** The Course workspace
  keeps the id from the first `createInstitution` call, so a retry after a
  failed `replaceCourseInstitutions` makes no second row.
- **The Institution list already shows only the instructor's own**
  (`listInstitutionsForInstructor` filters by active membership), so no UI
  change.

## Architecture notes

- Calendar writes keep `assertInstructorInstitution`, the membership check.
  With one member per new Institution, membership now implies ownership.
- #116 (shared Institutions) must define invitation or join rules and who may
  change shared calendars. Until then, nothing adds a second member to an
  Institution created through the API.
- `createInstitution` no longer takes an advisory lock; it does not read before
  it writes.
- The database test is `scripts/institution-isolation-db.test.ts`
  (`npm run test:institution-isolation-db`, listed in `ci.yml`).
- Rolling back the migration needs a de-duplication step first: once two rows
  share a name, re-creating `institutions_name_key` fails.
