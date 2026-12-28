import { expect, test } from "@playwright/test";
import { activityBoard, demoTermCard, loadDemo } from "./workspace";

test("navigate populated columns, move a card and review a Term on a phone", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemo(page, info);
  const board = activityBoard(page);
  const picker = board.getByRole("combobox", { name: "Board column" });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("option", { name: "Unassigned" })).toHaveCount(0);
  await expect(board.getByRole("region")).toHaveCount(1);
  await picker.selectOption({ label: "Reproducible Workflows" });
  const move = board.getByRole("combobox", { name: "Move A Question and a Notebook to" });
  await expect(move).toBeVisible();
  expect(await move.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
  await move.selectOption({ label: "Unassigned" });
  await expect(board.getByRole("region", { name: "Unassigned" })).toBeVisible();
  await expect(move).toBeFocused();

  await demoTermCard(page).getByRole("link", { name: /^(Spring|Fall) \d{4}$/ }).click();
  await expect(page.getByRole("button", { name: "Work week", pressed: true })).toBeVisible();
  await page.getByText("Calendar exceptions", { exact: true }).click();
  await page.getByRole("button", { name: "Preview exception" }).click();
  const date = page.getByLabel("Exception target date");
  await expect(date).toBeFocused();
  await expect(date).toHaveAttribute("aria-invalid", "true");
  await date.fill("2027-02-11");
  await page.reload();
  await expect(date).toHaveValue("2027-02-11");
});
