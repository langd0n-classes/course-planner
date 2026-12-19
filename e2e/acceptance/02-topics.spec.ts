import { expect, test } from "@playwright/test";
import { loadDemo } from "./workspace";

test("create and revise Topics in the demo catalog using Tab to accept codes", async ({ page }, info) => {
  await loadDemo(page, info);
  await page.getByText("Browse topics", { exact: true }).click();
  const catalog = page.getByTestId("topic-list");
  await expect(catalog.getByRole("link")).toHaveCount(64);

  const titles = ["Sampling Frame Audit", "Missing Values Ledger", "Measurement Drift"];
  const createStatuses: number[] = [];
  for (const title of titles) {
    await page.getByRole("button", { name: "New topic", exact: true }).click();
    await page.getByLabel("Topic title").fill(title);
    const code = page.getByLabel("Topic code", { exact: true });
    // Clear the prefilled code to exercise the keyboard acceptance itself.
    await code.fill("");
    await code.press("Tab");
    await expect(code).toHaveValue(`topic-${title.toLowerCase().replaceAll(" ", "-")}`);
    const category = page.getByLabel("Category (optional)");
    await expect(category).toBeFocused();
    await category.fill("Data quality");
    const created = page.waitForResponse((response) =>
      response.request().method() === "POST" && /\/api\/courses\/[^/]+\/topics$/.test(response.url()));
    await page.getByRole("button", { name: "Create topic", exact: true }).click();
    const status = (await created).status();
    expect([201, 500]).toContain(status);
    createStatuses.push(status);
    if (status === 500) {
      await expect(page.getByText("Internal server error", { exact: true })).toBeVisible();
      await page.reload();
      await page.getByText("Browse topics", { exact: true }).click();
    }
    await expect(catalog.getByRole("link", { name: new RegExp(title) })).toBeVisible();
  }
  await expect(catalog.getByRole("link")).toHaveCount(67);

  await catalog.getByRole("link", { name: /Sampling Frame Audit/ }).click();
  await page.getByLabel("Topic title").fill("Sampling Frame Review");
  const code = page.getByLabel("Topic code", { exact: true });
  await code.fill("");
  await code.press("Tab");
  await expect(code).toHaveValue("topic-sampling-frame-review");
  await expect(page.getByLabel("Category", { exact: true })).toBeFocused();
  await page.getByLabel("Topic description").fill("Compare the sampling frame with the target population.");
  await page.getByRole("button", { name: "Save topic" }).click();
  await expect(page.getByText("Revision 2", { exact: false })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Topic title")).toHaveValue("Sampling Frame Review");
  await expect(code).toHaveValue("topic-sampling-frame-review");
  await expect(page.getByLabel("Topic description")).toHaveValue("Compare the sampling frame with the target population.");

  // Defect: Create topic commits the Topic, then returns 500. Reloading exposes
  // the saved Topic and lets the instructor edit it.
  test.fail(true, "New Topic creation shows Internal server error before the saved Topic appears on reload");
  expect(createStatuses).toEqual([201, 201, 201]);
});
