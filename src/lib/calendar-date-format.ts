/** Formats a `YYYY-MM-DD` calendar date without any time-zone shift. */
export function formatDate(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}
export const formatShortDate = (date: string) => formatDate(date, { month: "short", day: "numeric" });

export function formatCalendarTime(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(instant));
}

export function formatCalendarDateTime(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone, timeZoneName: "short",
  }).format(new Date(instant));
}
