import { expect, test } from "@playwright/test";
import { demoTermCard, loadDemo } from "./workspace";

test("identify the next meeting, preparation, coverage, and plan changes in the first viewport", async ({ page }, info) => {
  await loadDemo(page, info);
  const offering = demoTermCard(page);
  const start = (await offering.innerText()).match(/\d{4}-\d{2}-\d{2}/)?.[0];
  expect(start).toBeDefined();
  await page.clock.setFixedTime(new Date(`${start}T12:00:00Z`));
  await offering.getByRole("link", { name: /^(Spring|Fall) \d{4}$/ }).click();

  const activate = page.getByRole("button", { name: "Activate term", exact: true });
  const close = page.getByRole("button", { name: "Close term", exact: true });
  await expect(activate.or(close)).toBeVisible();
  if (await activate.isVisible()) {
    await activate.click();
    await expect(page.getByRole("heading", { name: "Activate this term?" })).toBeVisible();
    await activate.last().click();
  }
  const today = page.getByRole("region", { name: "Today", exact: true });
  await expect(today.getByText("A Question and a Notebook", { exact: true })).toBeVisible();
  await expect(today.getByText(/Trace a question about park visits/)).toBeVisible();
  await expect(today.getByText("Next due or release", { exact: true })).toBeVisible();
  await expect(today.getByText(/^Preparation (opens|due)$/)).toBeVisible();
  await expect(today.getByText("Active topics", { exact: true })).toBeVisible();
  await expect(today.getByRole("paragraph").filter({ hasText: "Analysis Workflow" })).toBeVisible();

  await today.getByRole("combobox", { name: "Current Topic action" }).selectOption({ label: "Analysis Workflow (introduced)" });
  await today.getByRole("button", { name: "Preview remove Topic action" }).click();
  await expect(today.getByRole("heading", { name: "Review delivery correction" })).toBeVisible();
  await today.getByRole("button", { name: "Apply correction" }).click();
  const changed = today.getByText(/changed from plan; delivery history/);
  await expect(changed).toBeVisible();

  await page.reload();
  await expect(changed).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));

  // Defect: the Today panel sits below Term setup and its change notice is only a count.
  test.fail(true, "The active Term first viewport omits the Today evidence and the specific delivery change");
  for (const evidence of [
    today.getByText("A Question and a Notebook", { exact: true }),
    today.getByText("Next due or release", { exact: true }),
    today.getByText("Active topics", { exact: true }),
    changed,
  ]) {
    await expect.soft(evidence).toBeInViewport({ timeout: 1_000 });
  }
  await expect(today.getByText(/Analysis Workflow.*removed/i)).toBeInViewport({ timeout: 1_000 });
});
