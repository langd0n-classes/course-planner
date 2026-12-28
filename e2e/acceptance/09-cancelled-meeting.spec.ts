import { expect, test } from "@playwright/test";
import type { GetTermResponse, ListTermActivitiesResponse } from "../../src/lib/redesign-contract";
import { localDate } from "../../src/lib/term-revision-rules";
import { zonedInputToInstant } from "../../src/lib/zoned-time";
import { demoTermCard, loadDemo } from "./workspace";

test("Today advances after cancelling the next meeting and lists the exception", async ({ page }, info) => {
  await loadDemo(page, info);
  await demoTermCard(page).getByRole("link", { name: /^(Spring|Fall) \d{4}$/ }).click();
  const activate = page.getByRole("button", { name: "Activate term", exact: true });
  const close = page.getByRole("button", { name: "Close term", exact: true });
  await expect(activate.or(close)).toBeVisible();
  if (await activate.isVisible()) {
    await activate.click();
    await activate.last().click();
  }
  const today = page.getByRole("region", { name: "Today", exact: true });
  await expect(today).toBeVisible();
  const termId = new URL(page.url()).pathname.split("/").at(-1);
  const termResponse = await page.request.get(`/api/terms/${termId}`);
  expect(termResponse.ok()).toBeTruthy();
  const { term }: GetTermResponse = await termResponse.json();
  const timeZone = term.meetingPatterns?.[0]?.timeZone ?? await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const response = await page.request.get(`/api/terms/${termId}/activities?include=revisions`);
  expect(response.ok()).toBeTruthy();
  const { revisionsByTermActivityId }: ListTermActivitiesResponse = await response.json();
  const meetings = Object.values(revisionsByTermActivityId ?? {}).flatMap(({ planned, delivered }) => {
    if (delivered || planned?.detail.behaviorFamily !== "meeting" || !planned.detail.startsAt) return [];
    return [{ title: planned.title, startsAt: planned.detail.startsAt }];
  }).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const [first, next] = meetings;
  const date = localDate(first.startsAt, timeZone)!;
  await page.clock.setFixedTime(new Date(zonedInputToInstant(`${date}T12:00`, timeZone)!));
  await page.reload();
  const nextMeeting = today.getByText("Next meeting", { exact: true }).locator("..");
  await expect(nextMeeting).toContainText(first.title);

  await page.getByText("Calendar exceptions", { exact: true }).click();
  await page.getByLabel("Exception action").selectOption("cancel");
  await page.getByLabel("Exception target date").fill(date);
  await page.getByRole("button", { name: "Preview exception" }).click();
  const apply = page.getByRole("button", { name: "Apply exception" });
  await expect(apply).toBeVisible();
  const confirm = page.getByRole("checkbox", { name: /Confirm changes to past dates/ });
  if (await confirm.isVisible()) await confirm.check();
  await apply.click();
  await expect(nextMeeting).toContainText(next.title);
  await expect(nextMeeting).not.toContainText(first.title);
  const changes = today.getByRole("heading", { name: "Changed from plan" }).locator("..");
  await expect(changes).toContainText(`Cancel · ${date}`);
});
