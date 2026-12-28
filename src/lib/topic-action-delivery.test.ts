import { describe, expect, it } from "vitest";
import {
  carriedProvenance,
  carriedFrom,
  isNotCovered,
  withCoverage,
} from "./topic-action-delivery";

describe("topic action delivery coverage", () => {
  it("treats an action without a marker as covered", () => {
    expect(isNotCovered({ provenance: null })).toBe(false);
    expect(isNotCovered({ provenance: { other: 1 } })).toBe(false);
    expect(isNotCovered({ provenance: "not_covered" })).toBe(false);
  });

  it("marks an action not covered and keeps other provenance", () => {
    const marked = withCoverage({ source: "template" }, false);
    expect(marked).toEqual({ source: "template", delivery: { coverage: "not_covered" } });
    expect(isNotCovered({ provenance: marked })).toBe(true);
  });

  it("clears the marker and drops empty provenance", () => {
    expect(withCoverage(withCoverage(null, false), true)).toBeNull();
    expect(withCoverage({ source: "x", delivery: { coverage: "not_covered" } }, true)).toEqual({ source: "x" });
  });

  it("records where a not covered action was carried", () => {
    const marked = withCoverage(null, false, "target");
    expect(marked).toEqual({ delivery: { coverage: "not_covered", carriedTo: "target" } });
  });

  it("writes and reads carry provenance on the new planned action", () => {
    const provenance = carriedProvenance("source", "rev");
    expect(carriedFrom({ provenance })).toEqual({ termActivityId: "source", revisionId: "rev" });
    expect(carriedFrom({ provenance: null })).toBeNull();
  });
});
