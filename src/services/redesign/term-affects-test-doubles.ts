/* eslint-disable @typescript-eslint/no-explicit-any -- structural Prisma fixtures */
// Previews read Topic, prerequisite, Learning Module and calendar rows to compute "Affects".
// A fixture that does not care about those rows gets empty delegates for them.
const EMPTY_ROWS = [
  "topicVersion", "topicPrerequisite", "termLearningModule", "termCalendarException", "calendarSlot",
  "termMeetingPattern", "termActivity", "academicCalendarEvent", "academicCalendarPeriod",
];

export function withEmptyAffectsRows<T extends Record<string, any>>(target: T): T {
  const tx: Record<string, any> = target;
  for (const model of EMPTY_ROWS) {
    const delegate = (tx[model] ??= {});
    delegate.findMany ??= async () => [];
  }
  tx.institution ??= { findUnique: async () => null };
  return target;
}
