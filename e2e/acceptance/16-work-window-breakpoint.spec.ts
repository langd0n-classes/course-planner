import { expect, test } from "@playwright/test";
import { demoTermCard, loadDemo } from "./workspace";

test("show work windows as a list below the md breakpoint and as labeled bars from it", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadDemo(page, info);
  await demoTermCard(page).getByRole("link", { name: /^(Spring|Fall) \d{4}$/ }).click();
  const project = "Team Station Data Brief";
  const moduleDisclosure = page.locator("summary").filter({
    has: page.getByText("Patterns and Visualization", { exact: true }),
  });
  await moduleDisclosure.click();
  await page.locator("details").filter({ has: moduleDisclosure })
    .getByRole("button", { name: "Show on calendar" }).click();

  const band = page.getByRole("region", { name: "Work windows" });
  const list = band.getByRole("list", { name: "Visible work windows" });
  const bar = band.locator('[data-event-key^="window-bar:"]', { hasText: project });
  const row = list.getByRole("listitem").filter({ hasText: project });

  // 768px is the md breakpoint: one pixel below it the calendar is a stack.
  await page.setViewportSize({ width: 767, height: 900 });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/Starts .* · Due /);
  await expect(bar).toBeHidden();

  await page.setViewportSize({ width: 768, height: 900 });
  await expect(list).toBeHidden();
  await expect(bar).toBeVisible();
  // Color is not the only signal: the Activity Type label is on the bar.
  await expect(bar).toContainText(project);
  await expect(bar).toContainText(/·\s*\S+/);
  // A Friday-ending Work week bar never claims to continue on a day it does not show.
  const box = await bar.boundingBox();
  const view = await band.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(view!.x + view!.width + 1);

  await page.setViewportSize({ width: 767, height: 900 });
  await expect(row).toBeVisible();
  await row.getByRole("button").click();
  await expect(page.getByRole("dialog", { name: project })).toBeVisible();
});
