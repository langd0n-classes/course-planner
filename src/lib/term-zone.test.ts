import { expect, it } from "vitest";
import { workspaceTermZone } from "./term-zone";

it("uses the zone the server resolved for the Term before any browser zone", () => {
  expect(workspaceTermZone({ timeZone: "Pacific/Auckland", meetingPatterns: [] }, "America/Chicago")).toBe("Pacific/Auckland");
});
it("falls back to the first meeting pattern, then to the browser zone only while the Term loads", () => {
  expect(workspaceTermZone({ meetingPatterns: [{ timeZone: "America/New_York" }] }, "America/Chicago")).toBe("America/New_York");
  expect(workspaceTermZone(null, "America/Chicago")).toBe("America/Chicago");
});
