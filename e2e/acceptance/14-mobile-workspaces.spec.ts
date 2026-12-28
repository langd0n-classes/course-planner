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
  expect((await move.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await board.getByRole("button", { name: /A Question and a Notebook/ }).click();
  for (const action of ["Introduce", "Practice", "Assess"]) {
    const button = board.getByRole("button", { name: new RegExp(`^${action} `) }).first();
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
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
  for (const field of await page.locator("form [aria-label^='Exception ']").all()) {
    await expect(field).toHaveCSS("font-size", "16px");
  }
  await date.fill("2027-02-11");
  await page.reload();
  await expect(date).toHaveValue("2027-02-11");
  const { instructor } = await (await page.request.get("/api/instructors/me")).json();
  const prefix = `calendar-exception:${instructor.id}:`;
  const drafts = () => page.evaluate(key => Object.keys(sessionStorage).filter(item => item.startsWith(key)), prefix);
  await expect.poll(drafts).toHaveLength(1);
  await page.getByRole("button", { name: "Discard draft" }).click();
  await expect.poll(drafts).toHaveLength(0);
  await date.fill("2027-02-11");
  await page.evaluate(key => {
    sessionStorage.setItem(key + "another-term", "draft");
    sessionStorage.setItem("calendar-exception:other:term", "other");
    sessionStorage.setItem("unrelated", "keep");
  }, prefix);
  await expect.poll(drafts).toHaveLength(2);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Development preview" })).toBeVisible();
  await expect.poll(drafts).toHaveLength(0);
  expect(await page.evaluate(() => [
    sessionStorage.getItem("calendar-exception:other:term"), sessionStorage.getItem("unrelated"),
  ])).toEqual(["other", "keep"]);
});
