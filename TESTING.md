# Testing

## Test Runner

- **Unit/Integration**: [Vitest](https://vitest.dev/) v4
- **Config**: `vitest.config.ts`

## Running Tests

```bash
# Run all tests
npm test

# Run in watch mode
npm run test:watch

# Run with coverage
npx vitest run --coverage

# Run a specific test file
npx vitest run src/domain/coverage-rules.test.ts
```

## Test Organization

### Domain Rules (`src/domain/coverage-rules.test.ts`)
17 tests covering:

- **validateSkillCoverageOrder**: Correct I→P→A ordering, error on wrong order, same-session multi-level
- **validateAllCoverageOrdering**: Multi-skill validation in one pass
- **findOrphanSkills**: Skills with no coverage entries
- **findUnassessedSkills**: Skills never assessed
- **validateGAIEProgression**: copy-paste → modify → write-own ordering
- **computeMoveImpact**: Affected skills and new violations when a session moves

### Service Mocks (`src/services/mocks/`)

**MockAiPlanner** (3 tests):
- Returns redistribution suggestions
- Returns coverage analysis
- Returns chat responses

**MockArtifactExporter** (5 tests):
- Exports module overview (markdown)
- Exports session description (markdown)
- Exports term summary (markdown)
- Generates notebook skeleton (valid .ipynb)
- Exports skills list (markdown)

## Test Philosophy

- **Domain rules are pure functions** — no database, no network, fast
- **Service mocks verify the contract** — ensure mock implementations match interfaces
- **API routes tested via integration** with the dev server and seed data
- **TDD cadence**: Tests written first (or alongside) for domain logic

## B.4 browser acceptance

Use a disposable PostgreSQL database in a container, reachable on port 55432
through the host network. These commands assume an existing `agent-postgres`
container and a disposable `cp83` database. Run from the repository root.

```bash
podman run --rm --security-opt label=disable --network host -v "$PWD":/app -w /app \
  -e DATABASE_URL=postgresql://agent:agent@127.0.0.1:55432/cp83 \
  -e DATABASE_URL_UNPOOLED=postgresql://agent:agent@127.0.0.1:55432/cp83 \
  -e AUTH_SECRET=local-acceptance -e AUTH_TRUST_HOST=true \
  -e VERCEL_ENV=preview -e COURSE_PLANNER_PREVIEW_AUTH=true \
  mcr.microsoft.com/playwright:v1.58.2-noble \
  bash -c 'npm ci && npx prisma migrate deploy && npm run e2e:acceptance'
```

The suite builds once and uses ports 3083–3090 on loopback. Each task signs in
with its own preview instructor and creates its fixtures in the browser.
Reruns use fresh instructors and add data to the disposable database.
Playwright reports the known defects as expected failures. An unexpected pass
fails the run. Find Playwright results under `.debris/acceptance-results`.

## Future Testing

- **E2E (Playwright)**: Smoke test for create term → add module → add session → add coverage → verify matrix
- **API route tests**: Using Next.js test server for endpoint-level testing
- **CI pipeline**: GitHub Actions running `npm run typecheck && npm test`
