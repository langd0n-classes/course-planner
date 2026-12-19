import { expect, test } from "@playwright/test";
import { loadDemo } from "./workspace";

test("instructor labels and behavior families are independent", async ({ page }, info) => {
  await loadDemo(page, info);
  const types = [
    { label: "Field Studio", family: "meeting" },
    { label: "Field Note", family: "coursework" },
    { label: "Field Defense", family: "assessment" },
  ];

  for (const { label, family } of types) {
    await page.getByRole("button", { name: "New activity type" }).click();
    await page.getByLabel("Activity type label").fill(label);
    await page.getByLabel("Activity category").selectOption(family);
    await page.getByRole("button", { name: "Create activity type", exact: true }).click();
    await expect(page.getByRole("cell", { name: label, exact: true })).toBeVisible();
  }

  await page.reload();
  for (const { label, family } of types) {
    const row = page.getByRole("row").filter({ has: page.getByRole("cell", { name: label, exact: true }) });
    await expect(row.getByRole("cell", { name: family, exact: true })).toBeVisible();
    await expect(row.getByRole("cell", { name: "Version 1" })).toBeVisible();
  }
});
