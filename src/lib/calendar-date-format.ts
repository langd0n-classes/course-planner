/** Formats a `YYYY-MM-DD` calendar date without any time-zone shift. */
export function formatDate(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}
export const formatShortDate = (date: string) => formatDate(date, { month: "short", day: "numeric" });
