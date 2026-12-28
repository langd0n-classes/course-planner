import { expect, test, type Locator } from "@playwright/test";
import type { GetTermResponse, ListTermActivitiesResponse, TermAffectsDto, TermCalendarExceptionPreviewResponse } from "../../src/lib/redesign-contract";
import { localDate } from "../../src/lib/term-revision-rules";
import { demoTermCard, loadDemo } from "./workspace";

test("a calendar exception preview shows what it affects above Apply", async ({ page }, info) => {
  await loadDemo(page, info);
  await demoTermCard(page).getByRole("link", { name: /^(Spring|Fall) \d{4}$/ }).click();
  await page.waitForURL(/\/terms\/[^/]+$/);
  const termId = new URL(page.url()).pathname.split("/").at(-1);
  const { term }: GetTermResponse = await (await page.request.get(`/api/terms/${termId}`)).json();
  const timeZone = term.meetingPatterns?.[0]?.timeZone ?? await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const { revisionsByTermActivityId }: ListTermActivitiesResponse = await (await page.request.get(`/api/terms/${termId}/activities?include=revisions`)).json();
  const first = Object.values(revisionsByTermActivityId ?? {}).flatMap(({ planned, delivered }) =>
    !delivered && planned?.detail.behaviorFamily === "meeting" && planned.detail.startsAt ? [planned.detail.startsAt] : [],
  ).sort()[0];
  const date = localDate(first, timeZone)!;

  await page.getByText("Calendar exceptions", { exact: true }).click();
  await page.getByLabel("Exception action").selectOption("cancel");
  await page.getByLabel("Exception target date").fill(date);
  const previewed = page.waitForResponse((response) => response.url().includes("/calendar-exceptions/preview") && response.ok());
  await page.getByRole("button", { name: "Preview exception" }).click();
  const { affects }: TermCalendarExceptionPreviewResponse = await (await previewed).json();

  const apply = page.getByRole("button", { name: "Apply exception" });
  const section = page.getByRole("region", { name: "Affects", exact: true });
  await expect(section).toBeVisible();
  await expect(apply).toBeEnabled();
  // The section sits above Apply and shows what the server computed.
  const [sectionBox, applyBox] = [await section.boundingBox(), await apply.boundingBox()];
  expect(sectionBox!.y).toBeLessThan(applyBox!.y);
  await expectAffects(section, affects);
});

async function expectAffects(section: Locator, affects: TermAffectsDto) {
  const none = affects.lostTopicActions.length + affects.orderFindings.length + affects.modules.length === 0;
  if (none) {
    await expect(section).toContainText("Nothing in the teaching plan is affected.");
    return;
  }
  for (const { title } of affects.lostTopicActions) await expect(section).toContainText(`${title} loses its only`);
  for (const { sentence } of affects.orderFindings) await expect(section).toContainText(sentence);
  for (const { title, meetingsAfter, meetingsBefore } of affects.modules) {
    await expect(section).toContainText(`${title}: ${meetingsAfter} ${meetingsAfter === 1 ? "meeting" : "meetings"} left (from ${meetingsBefore}).`);
  }
}
