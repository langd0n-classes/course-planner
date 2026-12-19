import { expect, type Page, type TestInfo } from "@playwright/test";

export async function signIn(page: Page, { project }: TestInfo) {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Development preview" }).click();
  await expect(page.getByRole("button", { name: "New course" })).toBeVisible();

  const response = await page.request.get("/api/auth/session");
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toMatchObject({ user: { email: project.metadata.email } });
}

export async function loadDemo(page: Page, info: TestInfo) {
  await signIn(page, info);
  await page.getByRole("button", { name: "Load demo course" }).click();
  await expect(page.getByRole("heading", { name: /Introduction to Data Science/ })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/courses\/[^/]+$/);
}

export function activityBoard(page: Page) {
  return page.getByRole("region", { name: "Activity board", exact: true });
}

export function activityCard(page: Page, title: string) {
  return activityBoard(page).getByRole("article").filter({
    has: page.getByText(title, { exact: true }),
  });
}

export function demoTermCard(page: Page) {
  // The loader lists its populated current offering before the unpopulated next one.
  return page.getByRole("region", { name: "Terms", exact: true }).getByRole("article").first();
}
