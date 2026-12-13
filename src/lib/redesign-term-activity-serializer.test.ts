import { describe, expect, it } from "vitest";
import { toTermActivityDto } from "./redesign-serializers";

const row = {
  id: "ta-1", termId: "t", courseId: "c", activityId: "a", plannedActivityVersionId: "av", activityTypeVersionId: "atv",
  adoptedLabel: "Lecture", termLearningModuleId: "tlm", ordinal: 3, lifecycleState: null,
  plannedRevisionId: "r1", deliveredRevisionId: null, archivedAt: null,
};

describe("toTermActivityDto series fields", () => {
  it("carries the series and number next to the module ordinal", () => {
    expect(toTermActivityDto({ ...row, meetingSeriesId: "series-1", seriesNumber: 7 })).toMatchObject({
      ordinal: 3, meetingSeriesId: "series-1", seriesNumber: 7,
    });
  });

  it("sends null for a Term Activity that has no series", () => {
    expect(toTermActivityDto(row)).toMatchObject({ meetingSeriesId: null, seriesNumber: null });
  });
});
