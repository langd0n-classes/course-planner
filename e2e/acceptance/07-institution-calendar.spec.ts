import { expect, test } from "@playwright/test";
import { loadDemo } from "./workspace";

test("create from Institution dates and preview a Term-only exception", async ({ page }, info) => {
  await loadDemo(page, info);
  const terms = page.getByRole("region", { name: "Terms", exact: true });
  await terms.getByRole("button", { name: "Create term", exact: true }).click();

  const calendar = page.getByLabel("Academic Calendar", { exact: true });
  const label = await calendar.locator("option:checked").innerText();
  const year = Number(label.match(/\d{4}-(\d{4})$/)?.[1]);
  expect(year).toBeGreaterThan(2000);
  const term = "June Field Session";
  await page.getByRole("button", { name: "Add a new institution term" }).click();
  await page.getByLabel("Term name", { exact: true }).fill(term);
  await page.getByLabel("Instructional start").fill(`${year}-06-01`);
  await page.getByLabel("Instructional end").fill(`${year}-06-21`);
  await page.getByLabel("Finals start").fill(`${year}-06-22`);
  await page.getByLabel("Finals end").fill(`${year}-06-27`);
  await page.getByRole("button", { name: "Add break" }).click();
  await page.getByLabel("Break 1 label").fill("Field recess");
  await page.getByLabel("Break 1 start").fill(`${year}-06-08`);
  await page.getByLabel("Break 1 end").fill(`${year}-06-14`);
  await page.getByRole("button", { name: "Save institution term" }).click();

  const source = page.getByRole("region", { name: "Institution term dates" });
  await expect(source).toContainText("Field recess");
  await expect(source).toContainText(`Finals: ${year}-06-22 to ${year}-06-27`);
  await page.getByLabel("Term Code").fill("JUN-FIELD");
  await page.getByLabel("Display Name").fill(term);
  const tuesday = page.getByRole("checkbox", { name: "Lecture Tue", exact: true });
  await tuesday.press("Space");
  await expect(tuesday).toBeChecked();
  await page.getByLabel("Lecture start time").fill("10:00");
  await page.getByLabel("Lecture end time").fill("11:15");
  await page.getByRole("button", { name: "Preview term", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Preview: ${term}` })).toBeVisible();
  await expect(source).toContainText("Field recess");
  await expect(source).toContainText(`Finals: ${year}-06-22 to ${year}-06-27`);
  await page.getByRole("button", { name: "Confirm and create term" }).click();
  await terms.getByRole("link", { name: term, exact: true }).click();

  const savedSource = page.getByRole("region", { name: "University term source" });
  await expect(savedSource).toContainText("Field recess");
  await expect(savedSource).toContainText(`Finals: ${year}-06-22 to ${year}-06-27`);
  const disclosure = page.locator("summary").filter({ hasText: /^Calendar exceptions$/ });
  const exceptions = page.locator("details").filter({ has: disclosure });
  await disclosure.click();
  await page.getByLabel("Exception action").selectOption("add");
  await page.getByLabel("Exception target date").fill(`${year}-06-15`);
  await page.getByLabel("Exception label").fill("Field debrief");
  await page.getByLabel("Exception activity type").selectOption({ label: "Lecture" });
  await page.getByLabel("Exception starts at").fill(`${year}-06-15T14:00`);
  await page.getByLabel("Exception ends at").fill(`${year}-06-15T15:00`);
  await expect(exceptions.getByRole("button", { name: "Create exception" })).toBeEnabled();

  // Defect: the Term exception form only offers a direct create, without preview/apply.
  test.fail(true, "Term-only calendar exceptions save directly without preview and apply");
  await expect(exceptions.getByRole("button", { name: /preview/i })).toBeVisible({ timeout: 2_000 });
});
