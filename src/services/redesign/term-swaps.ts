// Teaching-day swaps that apply to a Term. The pinned academic calendar is the
// source: a swap date can have no class slot (the course skips that weekday) or
// a slot that carries another event (a holiday), so slots alone can miss it.
// Slots still supply swaps for a Term without a pinned calendar version.

import {
  collectTeachingDaySwaps,
  toIsoDate,
  type TeachingDaySwap,
} from "./calendar-day-map";
import type { RedesignTx } from "./types";

type TermForSwaps = {
  id: string;
  startDate: Date;
  endDate: Date;
  academicCalendarId: string;
  academicCalendarVersionId: string | null;
};

/** Swap by actual date (ISO). `effectiveWeekday` is 0=Sunday. */
export async function loadTermTeachingDaySwaps(
  tx: RedesignTx,
  term: TermForSwaps,
): Promise<Map<string, TeachingDaySwap>> {
  const swaps = new Map<string, TeachingDaySwap>();
  if (term.academicCalendarVersionId) {
    const events = await tx.academicCalendarEvent.findMany({
      where: {
        academicCalendarId: term.academicCalendarId,
        academicCalendarVersionId: term.academicCalendarVersionId,
        eventType: "teaching_day_swap",
        effectiveWeekday: { not: null },
        startsOn: { lte: term.endDate },
        endsOn: { gte: term.startDate },
      },
      orderBy: [{ startsOn: "asc" }, { id: "asc" }],
    });
    const collected = collectTeachingDaySwaps(events, { startDate: term.startDate, endDate: term.endDate });
    for (const [date, swap] of collected.swaps) swaps.set(date, swap);
    return swaps;
  }
  const slots = await tx.calendarSlot.findMany({
    where: { termId: term.id, academicCalendarEvent: { eventType: "teaching_day_swap", effectiveWeekday: { not: null } } },
    include: { academicCalendarEvent: true },
  });
  for (const slot of slots as Array<{ date: Date; academicCalendarEvent: { id: string; label: string; effectiveWeekday: number | null } | null }>) {
    const event = slot.academicCalendarEvent;
    if (!event || event.effectiveWeekday === null) continue;
    const date = toIsoDate(slot.date);
    swaps.set(date, {
      eventId: event.id,
      date,
      actualWeekday: slot.date.getUTCDay(),
      effectiveWeekday: event.effectiveWeekday,
      label: event.label,
    });
  }
  return swaps;
}
