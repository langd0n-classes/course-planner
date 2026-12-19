import { expect, test } from "@playwright/test";
import { activityBoard, activityCard, demoTermCard, loadDemo } from "./workspace";

test("model a cross-cutting project with linked phases and an exact deadline", async ({ page }, info) => {
  await loadDemo(page, info);
  const project = "Team Station Data Brief";
  const board = activityBoard(page);
  await activityCard(page, project).getByRole("button").click();
  const detail = board.getByRole("complementary", { name: "Activity detail" });
  for (const moduleName of ["Tables and Data Claims", "Patterns and Visualization"]) {
    await detail.getByRole("combobox", { name: "Add learning-module scope" }).selectOption({ label: moduleName });
    await detail.getByRole("button", { name: "Add scope" }).click();
    await expect(detail.getByRole("button", { name: `Remove ${moduleName} learning-module scope` })).toBeVisible();
  }
  await page.getByRole("combobox", { name: `Move ${project} to` }).selectOption({ label: "Unassigned" });
  const crossCutting = board.getByRole("region", { name: "Cross-cutting", exact: true });
  await expect(crossCutting.getByText(project, { exact: true })).toBeVisible();

  await demoTermCard(page).getByRole("link", { name: /^(Spring|Fall) \d{4}$/ }).click();
  await page.locator("summary").filter({ has: page.getByText("Patterns and Visualization", { exact: true }) }).click();
  await page.getByRole("list", { name: "Dated activities" }).getByRole("button", { name: project, exact: true }).click();
  const item = page.getByRole("dialog", { name: project });
  await expect(item.getByRole("listitem").filter({ hasText: /Release · Question and sources open/i })).toBeVisible();
  await expect(item.getByRole("listitem").filter({ hasText: /Phase release · Chart drafting opens/i })).toBeVisible();
  await expect(item.getByRole("listitem").filter({ hasText: /Due · Team brief due.*6:00 PM [A-Z]+/i })).toBeVisible();

  // Defect: the dated project inspector displays milestones but has no controls for
  // adding a linked phase, changing the meeting anchor, or editing the existing deadline.
  test.fail(true, "Dated project milestones have no authoring controls for meeting links or due time");
  await expect(item.getByRole("button", { name: "Date milestones" })).toBeVisible({ timeout: 2_000 });
});
