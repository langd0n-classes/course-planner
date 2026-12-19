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
  const moduleDisclosure = page.locator("summary").filter({
    has: page.getByText("Patterns and Visualization", { exact: true }),
  });
  const schedule = page.locator("details").filter({ has: moduleDisclosure })
    .getByRole("list", { name: "Dated activities" });
  const openProject = () => schedule.getByRole("button", { name: project, exact: true }).click();
  await moduleDisclosure.click();
  await openProject();
  const item = page.getByRole("dialog", { name: project });
  await expect(item.getByRole("listitem").filter({ hasText: /Release · Question and sources open/i })).toBeVisible();
  await expect(item.getByRole("listitem").filter({ hasText: /Phase release · Chart drafting opens/i })).toBeVisible();
  await expect(item.getByRole("listitem").filter({ hasText: /Due · Team brief due.*6:00 PM [A-Z]+/i })).toBeVisible();

  // A meeting in another module only lists this deadline if it is linked.
  const meeting = "Rows as Evidence";
  const meetingModule = page.locator("summary").filter({
    has: page.getByText("Tables and Data Claims", { exact: true }),
  });
  const meetingSchedule = page.locator("details").filter({ has: meetingModule })
    .getByRole("list", { name: "Dated activities" });
  await page.keyboard.press("Escape");
  await meetingModule.click();
  const meetingButton = meetingSchedule.getByRole("button", { name: meeting, exact: true });
  const meetingDate = await meetingSchedule.getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: meeting, exact: true }) })
    .locator("time").getAttribute("datetime");
  expect(meetingDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await openProject();
  const milestone = "Peer chart review due";
  const savedMilestone = item.getByRole("listitem").filter({ hasText: milestone });
  await expect(savedMilestone).toHaveCount(0);

  // #151: the dated project inspector lacks milestone authoring and meeting linking.
  test.fail(true, "#151: author and read back a meeting-linked Term milestone due at 18:00");
  await item.getByRole("button", { name: /(?:add|new).*milestone/i }).click({ timeout: 2_000 });
  const editor = item.locator("form").filter({ has: page.locator('input[type="datetime-local"]') });
  await editor.getByRole("textbox", { name: /label|title|name/i }).fill(milestone);
  await editor.getByRole("combobox").filter({ has: page.getByRole("option", { name: /^due$/i }) })
    .selectOption({ label: "Due" });
  await editor.getByRole("combobox").filter({ has: page.getByRole("option", { name: meeting, exact: true }) })
    .selectOption({ label: meeting });
  await editor.locator('input[type="datetime-local"]').fill(`${meetingDate}T18:00`);
  await editor.getByRole("button", { name: /save|apply/i }).click();
  await expect(savedMilestone).toContainText(/(?:18:00|6:00\s*PM)/i);

  await page.reload();
  await moduleDisclosure.click();
  await openProject();
  await expect(savedMilestone).toBeVisible();
  await expect(savedMilestone).toContainText(/(?:18:00|6:00\s*PM)/i);
  await page.keyboard.press("Escape");
  await meetingModule.click();
  await meetingButton.click();
  const deadlines = page.getByRole("dialog", { name: meeting })
    .getByRole("region", { name: "Relevant deadlines" });
  await expect(deadlines.getByRole("listitem").filter({ hasText: milestone })).toBeVisible();
});
