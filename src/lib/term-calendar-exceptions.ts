import type { CalendarSlotDto, TermActivityDto, TermActivityRevisionDto, TermCalendarExceptionDto } from "@/lib/redesign-contract";
import { localDate } from "@/lib/term-revision-rules";
import { instantToZonedInput, zonedInputToInstant } from "@/lib/zoned-time";

// The calendar matches the rule to the meeting's current local date and type
// in schedule order. A saved cancellation can itself be a delivery correction.
export function isTermMeetingCancelled(
  activity: TermActivityDto,
  revision: TermActivityRevisionDto,
  match?: { exception: TermCalendarExceptionDto; delivered: boolean },
): boolean {
  if (revision.detail.behaviorFamily !== "meeting") return false;
  const cancelled = /^(canceled|cancelled)$/i;
  if (cancelled.test(revision.detail.status ?? "") || cancelled.test(activity.lifecycleState ?? "")) return true;
  return Boolean(match && !match.delivered && revision.detail.status !== "delivered" &&
    match.exception.action === "cancel" && exceptionScheduleProvenance(match.exception.provenance));
}

export function exceptionDates(exception: TermCalendarExceptionDto, slotDate: string | null, timeZone: string) {
  const startDate = localDate(exception.startsAt, timeZone);
  const target = exception.targetDate ?? startDate ?? slotDate;
  const source = exception.action === "replace" || exception.action === "modify" ? slotDate ?? target : target;
  return { source, target };
}

export function shiftCalendarInstant(instant: string | null, days: number, timeZone: string) {
  if (!instant || days === 0) return instant;
  const local = instantToZonedInput(instant, timeZone);
  const date = new Date(local.slice(0, 10) + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + days);
  const shifted = zonedInputToInstant(date.toISOString().slice(0, 10) + local.slice(10), timeZone);
  if (!shifted) return null;
  // Preserve sub-minute precision even though the scheduling inputs use minutes.
  const original = new Date(instant).getTime();
  return new Date(new Date(shifted).getTime() + ((original % 60_000) + 60_000) % 60_000).toISOString();
}

export function calendarDateDifference(before: string, after: string) {
  return (Date.parse(after) - Date.parse(before)) / 86_400_000;
}

export type ExceptionSlotFields = Pick<CalendarSlotDto, "academicCalendarEventId" | "slotType" | "label" | "source" |
  "instructionalCapacity" | "capacitySource" | "capacityReason">;

type ExceptionScheduleProvenance = { version: 1; baseSlots: Record<string, ExceptionSlotFields | null>; timeZone: string };

export function hasExceptionScheduleProvenance(value: unknown): value is { termCalendarExceptionPreview: unknown } {
  return value !== null && typeof value === "object" && "termCalendarExceptionPreview" in value;
}

export function exceptionScheduleProvenance(value: unknown): ExceptionScheduleProvenance | null {
  if (!hasExceptionScheduleProvenance(value)) return null;
  const schedule = value.termCalendarExceptionPreview as ExceptionScheduleProvenance | undefined;
  return schedule?.version === 1 && schedule.baseSlots && typeof schedule.timeZone === "string" ? schedule : null;
}

export function applyCalendarExceptionToSlot(
  slot: ExceptionSlotFields | null,
  rule: Pick<TermCalendarExceptionDto, "id" | "action" | "label" | "reason">,
  position: { date: string; source: string | null; target: string | null; swapEventId: string | null },
): ExceptionSlotFields | null {
  const { date, source, target, swapEventId } = position;
  if (source !== date && target !== date) return slot;
  const sourceTag = `term_calendar_exception:${rule.action}:${rule.id}`;
  if (rule.action === "modify") {
    return source === date && slot && rule.label !== null ? { ...slot, label: rule.label, source: sourceTag } : slot;
  }
  if (rule.action === "add" && slot?.slotType === "class_day") return slot;
  const blocks = rule.action === "cancel" || (rule.action === "replace" && source === date && target !== date);
  return {
    academicCalendarEventId: swapEventId,
    instructionalCapacity: "normal", capacitySource: "baseline", capacityReason: null,
    ...slot,
    slotType: blocks ? "break_day" : "class_day",
    label: rule.label ?? (blocks ? rule.reason ?? "Cancelled meeting" : "Additional meeting"),
    source: sourceTag,
  };
}
