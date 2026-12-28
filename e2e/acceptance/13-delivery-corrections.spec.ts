import { expect, test } from "@playwright/test";
import type { GetTermResponse, ListTermActivitiesResponse, TermActivityRevisionPreviewResponse, TermBulkConfirmPreviewResponse } from "../../src/lib/redesign-contract";
import { carriedFrom, isNotCovered } from "../../src/lib/topic-action-delivery";
import { localDate } from "../../src/lib/term-revision-rules";
import { zonedInputToInstant } from "../../src/lib/zoned-time";
import { demoTermCard, loadDemo } from "./workspace";

test("record a Topic action as not covered and carry it, then confirm the other past meetings as planned", async ({ page }, info) => {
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
  const activities = async () => {
    const response = await page.request.get(`/api/terms/${termId}/activities?include=revisions`);
    expect(response.ok()).toBeTruthy();
    return (await response.json()) as ListTermActivitiesResponse;
  };
  const upcoming = Object.entries((await activities()).revisionsByTermActivityId ?? {}).flatMap(([id, { planned, delivered }]) =>
    !delivered && planned?.detail.behaviorFamily === "meeting" && planned.detail.startsAt && planned.topicActions.length
      ? [{ id, startsAt: planned.detail.startsAt }] : []).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  // The third meeting is today, so the first two are past and await confirmation.
  const [first, , third] = upcoming;
  const todayDate = localDate(third.startsAt, timeZone)!;
  await page.clock.setFixedTime(new Date(zonedInputToInstant(`${todayDate}T12:00`, timeZone)!));
  await page.reload();
  await expect(today).toBeVisible();

  // Choose a past meeting, not the next one.
  const chooser = today.getByLabel("Meeting to correct");
  await expect(chooser).toHaveValue(third.id);
  await chooser.selectOption(first.id);
  await expect(chooser.locator("option:checked")).toContainText("awaiting confirmation");
  const row = today.getByRole("group", { name: /· [IPA] · (Introduced|Practiced|Assessed)$/ }).first();
  await row.getByRole("radio", { name: "Not covered" }).check();
  const rowName = (await row.locator("legend").innerText()).split(" · ")[0];
  await today.getByLabel(`Carry ${rowName} to`).selectOption(third.id);
  const previewed = page.waitForResponse((response) => response.url().includes("/revision-preview") && response.ok());
  await today.getByRole("button", { name: "Preview coverage" }).click();
  // The server decides from its own clock whether the meeting is past, so the spec follows its answer.
  const { requiresPastConfirmation, affects }: TermActivityRevisionPreviewResponse = await (await previewed).json();
  expect(affects).toBeDefined();

  // The preview shows what it affects and holds Apply until a past change is confirmed.
  const review = today.getByRole("heading", { name: "Review delivery correction" }).locator("..");
  await expect(review.getByRole("region", { name: "Affects", exact: true })).toBeVisible();
  await expect(review).toContainText(`${rowName}`);
  await expect(review).toContainText("will be planned on");
  const apply = review.getByRole("button", { name: "Apply correction" });
  const confirmPast = review.getByRole("checkbox", { name: /already happened/ });
  if (requiresPastConfirmation) {
    await expect(apply).toBeDisabled();
    await confirmPast.check();
  } else {
    await expect(confirmPast).toHaveCount(0);
  }
  await expect(apply).toBeEnabled();
  const before = (await activities()).revisionsByTermActivityId!;
  await apply.click();
  await expect(page.getByText(/Topic coverage applied/)).toBeAttached();

  const after = (await activities()).revisionsByTermActivityId!;
  const source = after[first.id];
  const missed = source.delivered!.topicActions.filter(isNotCovered);
  expect(missed).toHaveLength(1);
  // The planned record is unchanged; the target has a new planned action that names its source.
  expect(source.planned!.id).toBe(before[first.id].planned!.id);
  expect(source.planned!.topicActions.some(isNotCovered)).toBe(false);
  expect(after[third.id].planned!.id).not.toBe(before[third.id].planned!.id);
  const carried = after[third.id].planned!.topicActions.find((action) => carriedFrom(action));
  expect(carried).toMatchObject({ topicVersionId: missed[0].topicVersionId, action: missed[0].action });
  expect(carriedFrom(carried!)).toMatchObject({ termActivityId: first.id, revisionId: source.delivered!.id });

  // Confirm the remaining past meetings as planned. The server reads its own clock, so the spec
  // follows the meetings it reports: the demo Term can lie in the server's future.
  await today.getByLabel("Confirm from").fill(localDate(upcoming[0].startsAt, timeZone)!);
  await today.getByLabel("Confirm to").fill(todayDate);
  const bulkPreviewed = page.waitForResponse((response) => response.url().includes("/bulk-confirm/preview") && response.ok());
  await today.getByRole("button", { name: "Preview confirm as planned" }).click();
  const bulkPreview: TermBulkConfirmPreviewResponse = await (await bulkPreviewed).json();
  const bulk = today.getByRole("group", { name: "Review confirmation" });
  await expect(bulk.getByRole("region", { name: "Affects", exact: true })).toBeVisible();
  for (const { label, date, reason } of bulkPreview.skipped) {
    const text = { cancelled: "cancelled", already_delivered: "already confirmed", not_yet_held: "not held yet" }[reason];
    await expect(bulk).toContainText(`${label} · ${date} · ${text}`);
  }
  const confirm = bulk.getByRole("button", { name: "Confirm meetings" });
  if (!bulkPreview.meetings.length) {
    await expect(bulk).toContainText("No meeting in this range needs confirmation.");
    await expect(confirm).toBeDisabled();
    return;
  }
  await confirm.click();
  await expect(page.getByText(/Confirmed \d+ meetings? as planned\./)).toBeAttached();
  const confirmed = (await activities()).revisionsByTermActivityId!;
  for (const { termActivityId } of bulkPreview.meetings) {
    const { planned, delivered } = confirmed[termActivityId];
    expect(delivered, `meeting ${termActivityId} is delivered`).toBeTruthy();
    expect(delivered!.topicActions.map(({ topicVersionId, action }) => [topicVersionId, action]))
      .toEqual(planned!.topicActions.map(({ topicVersionId, action }) => [topicVersionId, action]));
  }
  expect(confirmed[third.id].delivered).toBeNull();
});
