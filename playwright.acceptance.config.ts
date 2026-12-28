import { randomUUID } from "node:crypto";
import { defineConfig } from "@playwright/test";

const runId = process.env.COURSE_PLANNER_ACCEPTANCE_RUN_ID ??= randomUUID();
const tasks = [
  "01-create-course",
  "02-topics",
  "03-activity-types",
  "04-move-activities",
  "05-topic-actions",
  "06-project-milestones",
  "07-institution-calendar",
  "08-active-term",
  "09-cancelled-meeting",
  "10-teaching-effect-preview",
  "11-topic-placements",
  "12-plan-from-earlier-term",
  "13-delivery-corrections",
  "14-mobile-workspaces",
  "15-order-checks",
  "16-work-window-breakpoint",
].map((name, index) => {
  const port = Number(process.env.COURSE_PLANNER_ACCEPTANCE_PORT ?? 3083) + index;
  return {
    name,
    port,
    baseURL: `http://localhost:${port}`,
    email: `acceptance-${index + 1}-${runId}@example.test`,
  };
});

export default defineConfig({
  testDir: "./e2e/acceptance",
  outputDir: "./.debris/acceptance-results",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 2,
  use: {
    browserName: "chromium",
    actionTimeout: 15_000,
    viewport: { width: 1280, height: 900 },
    timezoneId: "America/New_York",
    trace: "retain-on-failure",
  },
  projects: tasks.map(({ name, baseURL, email }) => ({
    name,
    testMatch: `${name}.spec.ts`,
    use: { baseURL },
    metadata: { email },
  })),
  webServer: tasks.map(({ port, baseURL, email }) => ({
    command: `npm run start -- -H 127.0.0.1 -p ${port}`,
    url: baseURL,
    reuseExistingServer: false,
    env: {
      AUTH_URL: baseURL,
      COURSE_PLANNER_PREVIEW_EMAIL: email,
    },
  })),
});
