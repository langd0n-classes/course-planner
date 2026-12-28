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

  const calendar = page.getByRole("toolbar", { name: "Calendar controls" });
  const rolling = calendar.getByRole("button", { name: "Rolling days" });
  await rolling.click();
  await calendar.getByRole("button", { name: "Next", exact: true }).click();
  const range = calendar.locator("p");
  const selectedRange = await range.innerText();

  const topic = "Analysis Workflow";
  const topicAction = today.getByRole("combobox", { name: "Current Topic action" });
  const removedAction = topicAction.getByRole("option", { name: `${topic} (introduced)`, exact: true });
  await topicAction.selectOption({ label: `${topic} (introduced)` });
  await today.getByRole("button", { name: "Preview remove Topic action" }).click();
  await expect(today.getByRole("heading", { name: "Review delivery correction" })).toBeVisible();
  await today.getByRole("button", { name: "Apply correction" }).click();
  await expect(removedAction).toHaveCount(0);

  await expect(rolling).toHaveAttribute("aria-pressed", "true");
  await expect(range).toHaveText(selectedRange);

  await page.reload();
  await expect(today.getByText("A Question and a Notebook", { exact: true })).toBeVisible();
  await expect(removedAction).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));

  for (const evidence of [
    today.getByText("A Question and a Notebook", { exact: true }),
    today.getByText("Next due or release", { exact: true }),
    today.getByText("Active topics", { exact: true }),
  ]) {
    await expect.soft(evidence).toBeInViewport({ timeout: 1_000 });
  }
  const correctedTopic = today.getByText(topic).and(page.locator(":not(option)"));
  await expect(correctedTopic).toBeInViewport({ timeout: 1_000 });

  const meeting = today.getByText("A Question and a Notebook", { exact: true });
  const preparation = today.getByText(/Trace a question about park visits/);
  const changeLink = today.getByRole("link", {
    name: "Analysis Workflow introduction removed from A Question and a Notebook",
  });
  await expect(preparation).toBeInViewport();
  await expect(changeLink).toBeInViewport();

  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo(0, 0);
    });
    await expect(meeting).toBeInViewport();
    await expect(changeLink).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    const positions = await Promise.all([today, meeting, preparation, changeLink, today.getByText("Active topics", { exact: true })].map(
      (locator) => locator.evaluate((element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return [Math.round(top), Math.round(bottom)];
      }),
    ));
    console.log(`Today at ${viewport.width}×${viewport.height} (top–bottom px): ${JSON.stringify(positions)}`);
  }

  await changeLink.click();
  await expect(today.getByRole("heading", { name: /^Delivered revision .*A Question and a Notebook$/ })).toBeVisible();
});
