import { expect, test } from "@playwright/test";
import { signIn } from "./workspace";

test("creating a Course opens its design workspace directly", async ({ page }, info) => {
  await signIn(page, info);
  await page.getByRole("button", { name: "New course" }).click();
  await page.getByLabel("Course title").fill("Applied Environmental Data");
  await page.getByLabel("Course number").fill("ENV 240");
  await page.getByRole("button", { name: "Create course", exact: true }).click();

  await expect(page).toHaveURL(/\/courses\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "ENV 240 · Applied Environmental Data" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Learning modules" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Activity board" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "ENV 240 · Applied Environmental Data" })).toBeVisible();
});
