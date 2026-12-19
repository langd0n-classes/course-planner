import { expect, test } from "@playwright/test";
import { activityBoard, activityCard, loadDemo } from "./workspace";

test("move meetings and coursework with pointer and keyboard", async ({ page }, info) => {
  await loadDemo(page, info);
  const board = activityBoard(page);
  const workflowModule = board.getByRole("region", { name: "Reproducible Workflows", exact: true });
  const unassigned = board.getByRole("region", { name: "Unassigned", exact: true });
  const crossCutting = board.getByRole("region", { name: "Cross-cutting", exact: true });
  const meeting = "A Question and a Notebook";
  const coursework = "Cell Order Sketch";
  const meetingMove = page.getByRole("combobox", { name: `Move ${meeting} to` });
  const courseworkMove = page.getByRole("combobox", { name: `Move ${coursework} to` });

  await expect(workflowModule.getByText(meeting, { exact: true })).toBeVisible();
  await activityCard(page, meeting).dragTo(unassigned, { targetPosition: { x: 120, y: 12 } });
  await expect(unassigned.getByText(meeting, { exact: true })).toBeVisible();
  await meetingMove.press("ArrowDown");
  await expect(workflowModule.getByText(meeting, { exact: true })).toBeVisible();

  await expect(workflowModule.getByText(coursework, { exact: true })).toBeVisible();
  await courseworkMove.press("Home");
  await expect(unassigned.getByText(coursework, { exact: true })).toBeVisible();
  await activityCard(page, coursework).dragTo(workflowModule, { targetPosition: { x: 120, y: 12 } });
  await expect(workflowModule.getByText(coursework, { exact: true })).toBeVisible();

  await courseworkMove.press("End");
  const detail = board.getByRole("complementary", { name: "Activity detail" });
  const scope = detail.getByRole("combobox", { name: "Add learning-module scope" });
  await expect(scope).toBeFocused();
  await scope.selectOption({ label: "Programming Foundations" });
  await detail.getByRole("button", { name: "Add scope" }).click();
  await expect(detail.getByRole("button", { name: "Remove Programming Foundations learning-module scope" })).toBeVisible();
  // Scope describes cross-cutting relevance. Unassign the owning module to move the card.
  await courseworkMove.press("Home");
  await expect(crossCutting.getByText(coursework, { exact: true })).toBeVisible();

  await page.reload();
  await expect(workflowModule.getByText(meeting, { exact: true })).toBeVisible();
  await expect(crossCutting.getByText(coursework, { exact: true })).toBeVisible();
});
