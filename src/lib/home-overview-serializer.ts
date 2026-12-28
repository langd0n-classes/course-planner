import type { OverviewAttentionGroup, OverviewTermDetails } from "./redesign-contract";
import {
  buildTermWorkspaceModel, meetingSeriesLabel, summarizeTermPlanning, todayOrNextMeetings,
} from "./term-calendar";
import { coveredActions } from "./topic-action-delivery";
import { formatShortDate } from "./calendar-date-format";

function examples<T>(rows: readonly T[], label: (row: T) => string): OverviewAttentionGroup {
  return { count: rows.length, items: rows.slice(0, 3).map(label) };
}

export function toOverviewTermDetails(
  input: Parameters<typeof buildTermWorkspaceModel>[0],
  topicTitles: ReadonlyMap<string, string>,
): OverviewTermDetails {
  const model = buildTermWorkspaceModel(input);
  const planning = summarizeTermPlanning(model, input.calendarSlots, input.exceptions);
  const { meetings, isToday } = todayOrNextMeetings(model, input.today);
  const placedMeetings = model.meetings.length - planning.cancelledMeetings.length;
  return {
    isToday,
    meetings: (isToday ? meetings : meetings.slice(0, 1)).map((meeting) => ({
      id: meeting.activity.id,
      date: meeting.date,
      startsAt: meeting.startsAt,
      endsAt: meeting.endsAt,
      timeZone: meeting.timeZone,
      seriesLabel: meetingSeriesLabel(meeting),
      title: meeting.title,
      topics: [...new Set(coveredActions(meeting.revision.topicActions).map(({ topicVersionId }) => topicTitles.get(topicVersionId) ?? "Topic"))],
    })),
    attention: {
      awaitingConfirmation: examples(planning.awaitingConfirmation, (meeting) => `${meetingSeriesLabel(meeting)} · ${meeting.title}`),
      gaps: examples(planning.gaps, (gap) => `${formatShortDate(gap.date)} (${gap.typeLabel})`),
      undatedMeetings: examples(planning.undatedMeetings, ({ activity, revision }) => revision.title || activity.adoptedLabel),
      undatedMilestones: examples(model.undatedMilestones, ({ activity, label }) => `${label} · ${activity.adoptedLabel}`),
    },
    setup: {
      classDays: input.calendarSlots.filter((slot) => slot.slotType === "class_day").length,
      activities: input.termActivities.length,
      placedMeetings,
      totalMeetings: placedMeetings + planning.undatedMeetings.length,
      undatedMilestones: model.undatedMilestones.length,
    },
  };
}
