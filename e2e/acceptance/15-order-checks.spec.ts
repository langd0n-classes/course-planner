import { expect, test } from "@playwright/test";
import type { GetTermResponse, ListTermActivitiesResponse, TermActivityRevisionPreviewResponse } from "../../src/lib/redesign-contract";
import { localDate } from "../../src/lib/term-revision-rules";
import { zonedInputToInstant } from "../../src/lib/zoned-time";
import { demoTermCard, loadDemo } from "./workspace";

const NOT_COVERED = /is assessed, but its introduction was recorded as not covered\./;

test("an assessed Topic whose introduction was not covered is flagged, with a link to each Activity", async ({ page }, info) => {
  await loadDemo(page, info);
  await demoTermCard(page).getByRole("link", { name: /^(Spring|Fall) \d{4}$/ }).click();
  const activate = page.getByRole("button", { name: "Activate term", exact: true });
  await expect(activate.or(page.getByRole("button", { name: "Close term", exact: true }))).toBeVisible();
  if (await activate.isVisible()) {
    await activate.click();
    await activate.last().click();
  }
  const today = page.getByRole("region", { name: "Today", exact: true });
  await expect(today).toBeVisible();
  const termId = new URL(page.url()).pathname.split("/").at(-1);
  const { term }: GetTermResponse = await (await page.request.get(`/api/terms/${termId}`)).json();
  const timeZone = term.meetingPatterns?.[0]?.timeZone ?? await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const { revisionsByTermActivityId = {} }: ListTermActivitiesResponse =
    await (await page.request.get(`/api/terms/${termId}/activities?include=revisions`)).json();

  // A meeting that introduces a Topic which an Activity assesses and no other Activity introduces.
  const revisions = Object.entries(revisionsByTermActivityId).flatMap(([id, { planned, delivered }]) => {
    const revision = delivered ?? planned;
    return revision ? [{ id, revision }] : [];
  });
  const actionsOf = (action: string) => revisions.flatMap(({ id, revision }) =>
    revision.topicActions.filter((entry) => entry.action === action).map((entry) => ({ id, topicVersionId: entry.topicVersionId })));
  const assessed = new Set(actionsOf("assessed").map(({ topicVersionId }) => topicVersionId));
  const introductions = actionsOf("introduced");
  const meetings = revisions.flatMap(({ id, revision }) =>
    !revisionsByTermActivityId[id].delivered && revision.detail.behaviorFamily === "meeting" && revision.detail.startsAt
      ? [{ id, startsAt: revision.detail.startsAt, title: revision.title }] : [])
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const index = meetings.findIndex(({ id }, position) => position < meetings.length - 1 && introductions.some(({ id: meetingId, topicVersionId }) =>
    meetingId === id && assessed.has(topicVersionId) && introductions.filter((entry) => entry.topicVersionId === topicVersionId).length === 1));
  expect(index, "the demo Term has a meeting that introduces an assessed Topic").toBeGreaterThanOrEqual(0);
  const meeting = meetings[index];

  // The next meeting is today, so the chosen one is past and awaits confirmation.
  await page.clock.setFixedTime(new Date(zonedInputToInstant(`${localDate(meetings[index + 1].startsAt, timeZone)}T12:00`, timeZone)!));
  await page.reload();
  await expect(today).toBeVisible();
  await today.getByLabel("Meeting to correct").selectOption(meeting.id);
  const introduced = today.getByRole("group", { name: / · I · Introduced$/ });
  const count = await introduced.count();
  expect(count).toBeGreaterThan(0);
  for (let row = 0; row < count; row++) await introduced.nth(row).getByRole("radio", { name: "Not covered", exact: true }).check();

  const previewed = page.waitForResponse((response) => response.url().includes("/revision-preview") && response.ok());
  await today.getByRole("button", { name: "Preview coverage" }).click();
  const { requiresPastConfirmation, affects }: TermActivityRevisionPreviewResponse = await (await previewed).json();
  const added = affects!.orderFindings.filter(({ sentence }) => NOT_COVERED.test(sentence));
  expect(added.length).toBeGreaterThan(0);

  // The preview adds the finding, names the Topic and both Activities with dates, links them, and leaves Apply available.
  const review = today.getByRole("heading", { name: "Review delivery correction" }).locator("..");
  const section = review.getByRole("region", { name: "Affects", exact: true });
  const item = section.getByRole("listitem").filter({ hasText: NOT_COVERED }).first();
  await expect(item).toBeVisible();
  await expect(item).toContainText(`Topic: ${added[0].topicTitle}`);
  await expect(item).toContainText(`${added[0].activityTitles[0]} (${added[0].dates[0]})`);
  await expect(item.getByRole("button", { name: added[0].activityTitles[0], exact: true })).toBeVisible();
  await expect(item.getByRole("button", { name: meeting.title, exact: true })).toBeVisible();
  const apply = review.getByRole("button", { name: "Apply correction" });
  if (requiresPastConfirmation) await review.getByRole("checkbox", { name: /already happened/ }).check();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page.getByText(/Topic coverage applied/)).toBeAttached();

  // The Term's findings panel now shows it, and each Activity name opens that Activity.
  const panel = page.getByRole("region", { name: "Date order checks", exact: true });
  const finding = panel.getByRole("listitem").filter({ hasText: NOT_COVERED }).first();
  await expect(finding).toBeVisible();
  const links = finding.getByRole("button");
  await expect(links).toHaveCount(2);
  const name = (await links.first().innerText()).trim();
  await links.first().click();
  await expect(page.getByRole("dialog").getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  // Recording the Topics as covered again removes the finding, and the preview says so.
  await today.getByLabel("Meeting to correct").selectOption(meeting.id);
  for (let row = 0; row < count; row++) await introduced.nth(row).getByRole("radio", { name: "Covered", exact: true }).check();
  await today.getByRole("button", { name: "Preview coverage" }).click();
  const resolved = today.getByRole("heading", { name: "Review delivery correction" }).locator("..").getByRole("region", { name: "Affects", exact: true });
  await expect(resolved).toContainText("No longer reported");
  await expect(resolved.getByRole("listitem").filter({ hasText: NOT_COVERED }).first()).toBeVisible();
});
