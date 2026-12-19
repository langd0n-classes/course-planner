import { expect, test } from "@playwright/test";
import { activityBoard, activityCard, loadDemo } from "./workspace";

test("attach all three Topic actions and follow a repeated-action warning", async ({ page }, info) => {
  await loadDemo(page, info);
  const board = activityBoard(page);
  const detail = board.getByRole("complementary", { name: "Activity detail" });
  const topic = "Notebook Shortcuts";
  const first = "A Question and a Notebook";
  const repeated = "From Errors to Evidence";

  const assignments = [
    { title: first, action: "Introduce" },
    { title: "Notebook Setup Clinic", action: "Practice" },
    { title: "Notebook Reproducibility Check", action: "Assess" },
    { title: repeated, action: "Introduce" },
  ];
  for (const { title, action } of assignments) {
    await activityCard(page, title).getByRole("button").click();
    const control = detail.getByRole("button", { name: `${action} ${topic}`, exact: true });
    await expect(control).toHaveAttribute("aria-pressed", "false");
    await control.click();
    await expect(control).toHaveAttribute("aria-pressed", "true");
  }

  const warning = detail.getByRole("button", { name: "Also introduced: ACT-LEC-01", exact: true });
  await expect(warning).toBeVisible();
  await warning.click();
  const target = detail.getByRole("heading", { name: first, exact: true });
  await expect(target).toBeFocused();
  await expect(detail.getByRole("button", { name: `Introduce ${topic}` })).toHaveAttribute("aria-pressed", "true");

  await page.reload();
  for (const { title, action } of assignments) {
    await activityCard(page, title).getByRole("button").click();
    await expect(detail.getByRole("button", { name: `${action} ${topic}` })).toHaveAttribute("aria-pressed", "true");
  }
});
