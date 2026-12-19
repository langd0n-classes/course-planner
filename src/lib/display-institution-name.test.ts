import { describe, expect, it } from "vitest";
import { displayInstitutionName } from "./display-institution-name";

describe("displayInstitutionName", () => {
  const uuid = "550e8400-e29b-41d4-a716-446655440000";
  const demoName = `Demo Institution v2 (${uuid})`;

  it.each([demoName, `Demo Institution v2 (${uuid.toUpperCase()})`])("displays %s without the ID", (name) => {
    expect(displayInstitutionName(name)).toBe("Demo Institution");
  });

  it.each([
    "Example University",
    "Demo Institution",
    `Demo Institution (${uuid})`,
    "Demo Institution v2 (not-a-uuid)",
    ` ${demoName}`,
    `${demoName} Annex`,
    `${demoName}\n`,
  ])("preserves %j exactly", (name) => {
    expect(displayInstitutionName(name)).toBe(name);
  });
});
