# B.4 browser acceptance (#83)

- Run Chromium with a 1280 × 900 viewport in America/New_York. Run at most two
  browser tests at once, with no retries. Store Playwright results under
  `.debris/acceptance-results` and retain traces on unexpected failures.
- Preview auth resolves a single instructor at server startup. Give each task
  a loopback port and a distinct, per-run preview email on `example.test`.
  Use `localhost` in Chromium to match the Auth.js callback host. Share the
  production build between the servers. Leave the test data in the disposable
  database. The legacy command discovers only the legacy specs.
- Create Applied Environmental Data (ENV 240) from an empty instructor workspace.
  Use the demo's 64 Topics to measure scale. Add three Data quality Topics,
  accept suggested codes by clearing the prefilled values and pressing Tab,
  and revise Sampling Frame Audit. Reload after the create error to find the
  saved Topic. Create Field Studio, Field Note, and Field Defense to cover
  meeting, coursework, and assessment behavior.
- Exercise pointer dragging and the keyboard-accessible Move to selector. Use
  an unassigned Activity's Learning Module scope to place it in Cross-cutting.
  Use Notebook Shortcuts to add and intentionally repeat a Topic action.
- Use Team Station Data Brief for the cross-cutting project. Verify its
  imported release, drafting phase, and 18:00 deadline in the populated demo
  Term. Changes to the Course board preserve the Term's adopted snapshot.
- Add June Field Session in the spring year of the selected demo calendar,
  with a recess and finals dates. Create a Course offering with Tuesday
  lectures and draft an extra Field debrief meeting as its Term-only exception.
- Use the populated demo offering for the active-Term walkthrough. Fix the
  browser date to the first day of that offering, activate through the UI
  when needed, and record a delivered Topic-action correction. The server
  loads the demo using its real clock.
- Verify successful setup before marking any known defect as an expected
  failure. Each expected failure asserts the missing user-visible outcome.
