import { expect, test } from "@playwright/test";
import { activityBoard, activityCard, loadDemo } from "./workspace";

test("place a Topic from the inspector, see it on the Topic page, and follow the link back", async ({ page }, info) => {
  await loadDemo(page, info);
  const topic = "Notebook Shortcuts";
  const activity = "A Question and a Notebook";

  // Entry points sit at the top of the Course page, not below the board.
  const shortcuts = page.getByRole("navigation", { name: "Course shortcuts" });
  await expect(shortcuts.getByRole("button", { name: "Add a Topic" })).toBeInViewport();
  await expect(shortcuts.getByRole("button", { name: "Add an Activity type" })).toBeInViewport();

  // Selecting a card brings the inspector into view with focus, a legend and a Topic filter.
  const board = activityBoard(page);
  const detail = board.getByRole("complementary", { name: "Activity detail" });
  await activityCard(page, activity).getByRole("button").click();
  await expect(detail.getByRole("heading", { name: activity, exact: true })).toBeFocused();
  await expect(detail.getByRole("heading", { name: activity, exact: true })).toBeInViewport();
  await expect(detail.getByText("I = Introduce · P = Practice · A = Assess")).toBeVisible();
  await detail.getByRole("searchbox", { name: "Filter Topics" }).fill(topic);
  await expect(detail.getByRole("button", { name: /^Introduce / })).toHaveCount(1);
  const introduce = detail.getByRole("button", { name: `Introduce ${topic}`, exact: true });
  await introduce.click();
  await expect(introduce).toHaveAttribute("aria-pressed", "true");

  // The Course flow names the Module and flags an introduction nothing follows up.
  const flow = board.getByRole("listitem", { name: topic, exact: true });
  await expect(flow).toContainText(`${activity} (I)`);
  await expect(flow).toContainText(`${topic} is introduced in ${activity}`);
  await expect(flow).toContainText("but never practiced or assessed.");

  // The Topic page lists the placement with a link back to the Activity.
  await shortcuts.getByRole("button", { name: "Go to Topics" }).click();
  await page.getByRole("link", { name: new RegExp(topic) }).click();
  const placements = page.getByRole("region", { name: "Where this Topic is used" });
  await expect(placements.getByText(/Introduced/)).toBeVisible();
  await expect(placements).toContainText("but never practiced or assessed.");
  await placements.getByRole("link", { name: activity, exact: true }).click();
  await expect(page).toHaveURL(/\/courses\/[^/?]+\?activity=[^#]+#activity-board$/);
  await expect(activityBoard(page).getByRole("complementary", { name: "Activity detail" })
    .getByRole("heading", { name: activity, exact: true })).toBeFocused();
});
