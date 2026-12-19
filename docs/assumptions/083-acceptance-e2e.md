# B.4 browser acceptance (#83)

- Run Chromium with a 1280 × 900 viewport in America/New_York. Run at most two
  browser tests at once, with no retries. Store Playwright results under
  `.debris/acceptance-results` and retain traces on unexpected failures.
- Preview auth resolves a single instructor at server startup. Give each task
  a loopback port and a distinct, per-run preview email on `example.test`.
  Use `localhost` in Chromium to match the Auth.js callback host. Share the
  production build between the servers. Leave the test data in the disposable
  database.
- Use the first day of the populated offering as the browser clock date for
  the active-Term test. The server uses its real clock.
