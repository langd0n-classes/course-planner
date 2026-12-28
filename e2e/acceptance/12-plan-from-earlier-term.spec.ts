import { expect, test } from "@playwright/test";
import type {
  CreateLearningModuleVersionResponse, GetLearningModuleResponse, ListLearningModulesResponse,
  ListTermActivitiesResponse, ListTermLearningModulesResponse, ListTermsResponse,
} from "../../src/lib/redesign-contract";
import { demoTermCard, loadDemo } from "./workspace";

test("preview and create a new plan from an earlier Term", async ({ page }, info) => {
  await loadDemo(page, info);
  const courseUrl = page.url();
  const terms = page.getByRole("region", { name: "Terms", exact: true });
  const source = demoTermCard(page).getByRole("link").first();
  const sourceName = await source.innerText();
  const sourcePath = (await source.getAttribute("href"))!;
  const start = (await demoTermCard(page).innerText()).match(/\d{4}-\d{2}-\d{2}/)?.[0];
  await page.clock.setFixedTime(new Date(`${start}T12:00:00Z`));
  await source.click();
  const activate = page.getByRole("button", { name: "Activate term", exact: true });
  await expect(activate.or(page.getByRole("button", { name: "Close term", exact: true }))).toBeVisible();
  if (await activate.isVisible()) {
    await activate.click();
    await activate.last().click();
  }
  await expect(page.getByRole("button", { name: "Delete term", exact: true })).toHaveCount(0);
  const today = page.getByRole("region", { name: "Today", exact: true });
  const topicAction = today.getByRole("combobox", { name: "Current Topic action" });
  await topicAction.selectOption({ label: "Analysis Workflow (introduced)" });
  await today.getByRole("button", { name: "Preview remove Topic action" }).click();
  await today.getByRole("button", { name: "Apply correction" }).click();
  await expect(topicAction.getByRole("option", { name: "Analysis Workflow (introduced)", exact: true })).toHaveCount(0);
  const activityPath = `/api${sourcePath}/activities?include=revisions`;
  const before = await page.request.get(activityPath);
  expect(before.ok()).toBeTruthy();
  const sourceActivities: ListTermActivitiesResponse = await before.json();
  const sourceModules: ListTermLearningModulesResponse =
    await (await page.request.get(`/api${sourcePath}/learning-modules`)).json();
  const modulePath = `/api/learning-modules/${sourceModules.learningModules[0].learningModuleId}`;
  const { currentVersion }: GetLearningModuleResponse = await (await page.request.get(modulePath)).json();
  const revise = await page.request.post(`${modulePath}/versions`, {
    data: { ...currentVersion, title: "Updated Course Module", expectedCurrentVersionId: currentVersion?.id, publish: true },
  });
  expect(revise.ok()).toBeTruthy();
  const { version: revisedCourseVersion }: CreateLearningModuleVersionResponse = await revise.json();
  await page.goto(courseUrl);

  await terms.getByRole("button", { name: "Create term", exact: true }).click();
  await page.getByLabel("Starting plan", { exact: true }).selectOption({ label: `Plan from ${sourceName}` });
  await page.getByRole("button", { name: "Add a new institution term" }).click();
  await page.getByLabel("Term name", { exact: true }).fill("2030 Teaching Term");
  await page.getByLabel("Instructional start").fill("2030-01-07");
  await page.getByLabel("Instructional end").fill("2030-05-31");
  await page.getByRole("button", { name: "Save institution term" }).click();
  await expect(page.getByRole("region", { name: "Institution term dates" })).toContainText("2030-01-07");
  await page.getByLabel("Term Code").fill("NEXT-PLAN");
  await page.getByLabel("Display Name").fill("Next Offering");
  await page.getByRole("checkbox", { name: "Lecture Mon", exact: true }).press("Space");
  await page.getByRole("checkbox", { name: "Lecture Wed", exact: true }).press("Space");
  await page.getByLabel("Lecture start time").fill("10:00");
  await page.getByLabel("Lecture end time").fill("11:15");
  await page.getByRole("checkbox", { name: "Discussion/Lab Fri", exact: true }).press("Space");
  await page.getByLabel("Discussion/Lab start time").fill("13:00");
  await page.getByLabel("Discussion/Lab end time").fill("14:00");
  await page.getByRole("button", { name: "Preview term", exact: true }).click();
  const courseId = courseUrl.split("/").pop();

  const preview = page.getByRole("region", { name: "Starting plan preview" });
  await expect(preview).toContainText(sourceName);
  await expect(preview).toContainText("A Question and a Notebook");
  await expect(preview).toContainText("Planned versus delivered");
  await expect(preview.getByRole("button", { name: "Analysis Workflow introduction removed from A Question and a Notebook" })).toBeVisible();
  await expect(preview).toContainText("2030-01-07");
  await preview.getByText("Activities and milestone dates", { exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(preview.getByRole("list", { name: "Activities and milestone dates" })).toBeFocused();
  const sourceChanged = await page.request.patch(`/api${sourcePath}`, { data: { name: `${sourceName} revised` } });
  expect(sourceChanged.ok()).toBeTruthy();
  const staleResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/terms" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Confirm and create term" }).click();
  expect((await staleResponse).status()).toBe(409);
  await expect(terms.getByRole("alert")).toContainText("The starting plan changed");
  const beforeApply: ListTermsResponse =
    await (await page.request.get(`/api/terms?courseId=${courseId}`)).json();
  expect(beforeApply.terms.some(term => term.code === "NEXT-PLAN")).toBe(false);

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Preview term", exact: true }).click();
  await expect(preview).toContainText(`Plan from ${sourceName} revised`);
  await page.getByRole("button", { name: "Confirm and create term" }).click();
  const created = terms.getByRole("link", { name: "Next Offering", exact: true });
  await expect(created).toBeVisible();
  const targetPath = await created.getAttribute("href");
  const target = await page.request.get(`/api${targetPath}`);
  expect(await target.json()).toMatchObject({ term: { status: "planned", institutionTermName: "2030 Teaching Term", clonedFromId: sourcePath.split("/").pop() } });

  const nextActivities: ListTermActivitiesResponse =
    await (await page.request.get(`/api${targetPath}/activities?include=revisions`)).json();
  expect(nextActivities.termActivities.map(({ activityId, plannedActivityVersionId, deliveredRevisionId }) =>
    [activityId, plannedActivityVersionId, deliveredRevisionId]).sort()).toEqual(
    sourceActivities.termActivities.filter(row => !row.archivedAt).map(({ activityId, plannedActivityVersionId }) =>
      [activityId, plannedActivityVersionId, null]).sort());
  expect(Object.values(nextActivities.revisionsByTermActivityId ?? {}).flatMap(({ planned }) =>
    planned?.milestones.map(({ occursAt }) => occursAt) ?? [])).toContainEqual(expect.stringMatching(/^2030-/));
  const nextModules: ListTermLearningModulesResponse =
    await (await page.request.get(`/api${targetPath}/learning-modules`)).json();
  expect(nextModules.learningModules.map(row => [row.learningModuleId, row.learningModuleVersionId, row.sequence])).toEqual(
    sourceModules.learningModules.map(row => [row.learningModuleId,
      row.deliveredLearningModuleVersionId ?? row.learningModuleVersionId, row.sequence]));
  const after = await page.request.get(activityPath);
  expect(await after.json()).toEqual(sourceActivities);
  const sourceModulesAfter = await page.request.get(`/api${sourcePath}/learning-modules`);
  expect(await sourceModulesAfter.json()).toEqual(sourceModules);
  await created.click();
  await expect(page.getByRole("heading", { name: "Next Offering", exact: true })).toBeVisible();
  await page.goto("/terms");
  await expect(page).toHaveURL(/\/#home-courses$/);
  await expect(page.getByRole("region", { name: "All courses" }).getByRole("link", { name: /Next Offering/ })).toBeVisible();
  await page.goto(courseUrl);
  await terms.getByRole("button", { name: "Create term", exact: true }).click();
  await page.getByRole("button", { name: "Enter dates manually instead" }).click();
  await page.getByLabel("Term Code").fill("CURRENT-MODULES");
  await page.getByLabel("Display Name").fill("Current Module Plan");
  const startingPlan = page.getByLabel("Starting plan", { exact: true });
  await startingPlan.selectOption({ label: "Plan from Next Offering" });
  await page.getByLabel("Start Date").fill("2030-01-07");
  await page.getByLabel("End Date").fill("2031-05-23");
  await page.getByRole("checkbox", { name: "Mon", exact: true }).press("Space");
  await expect(startingPlan.getByRole("option", { name: "Plan from Next Offering" })).toHaveJSProperty("disabled", true);
  await expect(page.getByRole("button", { name: "Preview term", exact: true })).toBeDisabled();
  await startingPlan.selectOption({ label: "Adopt all Learning Modules at their current version" });
  await page.getByLabel("Start Date").fill("2031-01-06");
  await page.getByRole("button", { name: "Preview term", exact: true }).click();
  await expect(preview.getByRole("list", { name: "Learning Modules to adopt" }).getByRole("listitem").first()).toBeVisible();
  await page.getByRole("button", { name: "Confirm and create term" }).click();
  const currentPlan = terms.getByRole("link", { name: "Current Module Plan", exact: true });
  await expect(currentPlan).toBeVisible();
  const currentPath = await currentPlan.getAttribute("href");
  const currentModules: ListTermLearningModulesResponse =
    await (await page.request.get(`/api${currentPath}/learning-modules`)).json();
  const courseModules: ListLearningModulesResponse =
    await (await page.request.get(`/api/courses/${courseId}/learning-modules`)).json();
  expect(currentModules.learningModules.map(row => [row.learningModuleId, row.learningModuleVersionId]).sort()).toEqual(
    courseModules.learningModules.filter(row => !row.archivedAt && row.currentVersionId)
      .map(row => [row.id, row.currentVersionId]).sort());
  expect(currentModules.learningModules).toContainEqual(expect.objectContaining({
    learningModuleId: revisedCourseVersion.learningModuleId, learningModuleVersionId: revisedCourseVersion.id,
  }));
  const currentActivities: ListTermActivitiesResponse =
    await (await page.request.get(`/api${currentPath}/activities`)).json();
  expect(currentActivities.termActivities).toEqual([]);

  await currentPlan.click();
  await page.getByRole("button", { name: "Delete term", exact: true }).click();
  const confirm = page.getByRole("button", { name: "Confirm deletion" });
  await expect(confirm).toBeVisible();
  await page.getByRole("button", { name: "Cancel deletion" }).click();
  await expect(confirm).toHaveCount(0);
  await page.getByRole("button", { name: "Delete term", exact: true }).click();
  await confirm.click();
  await expect(page).toHaveURL(courseUrl);
  await expect(terms.getByRole("link", { name: "Next Offering", exact: true })).toBeVisible();
  await expect(terms.getByRole("link", { name: "Current Module Plan", exact: true })).toHaveCount(0);
});
