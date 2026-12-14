// Conversion between an instant and the `YYYY-MM-DDTHH:mm` text of a
// datetime-local input, read in a named IANA zone instead of the browser's
// zone. A meeting runs on the Term's clock whoever is looking at it.

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Wall-clock parts of the instant in the zone, as the number of milliseconds since the epoch if those parts were UTC. */
function wallClockAsUtc(ms: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

/** Offset of the zone from UTC at the instant, in milliseconds (positive east of UTC). */
function offsetAt(ms: number, timeZone: string): number {
  const whole = Math.floor(ms / 1000) * 1000;
  return wallClockAsUtc(whole, timeZone) - whole;
}

/** `YYYY-MM-DDTHH:mm` for a datetime-local input, read in the zone. Empty for a missing or invalid instant. */
export function instantToZonedInput(value: string | null | undefined, timeZone: string): string {
  if (!value) return "";
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) return "";
  return new Date(wallClockAsUtc(ms, timeZone)).toISOString().slice(0, 16);
}

/**
 * The instant for a datetime-local value read in the zone, as an ISO string.
 * Returns null for text that is not a date and time, and for a time the zone
 * skips (the hour that spring-forward removes). A time the zone repeats (the
 * hour that fall-back doubles) resolves to its first occurrence; callers that
 * hold the original instant keep it when the text has not changed.
 */
export function zonedInputToInstant(value: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  if (new Date(wall).toISOString().slice(0, 16) !== value) return null;
  const candidates = new Set<number>();
  for (const probe of [wall - 36 * 3_600_000, wall + 36 * 3_600_000]) {
    const candidate = wall - offsetAt(probe, timeZone);
    if (instantToZonedInput(new Date(candidate).toISOString(), timeZone) === value) candidates.add(candidate);
  }
  if (candidates.size === 0) return null;
  return new Date(Math.min(...candidates)).toISOString();
}

/** Short zone name at the instant, such as `EST` or `GMT+1`. */
export function zoneAbbreviation(value: string | null | undefined, timeZone: string): string {
  const instant = value ? new Date(value) : new Date();
  const when = Number.isNaN(instant.getTime()) ? new Date() : instant;
  return new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
    .formatToParts(when)
    .find((part) => part.type === "timeZoneName")?.value ?? timeZone;
}

/** Text shown beside a time input, such as `America/New York (EDT)`. */
export function zoneLabel(timeZone: string, value?: string | null): string {
  return `${timeZone.replace(/_/g, " ")} (${zoneAbbreviation(value, timeZone)})`;
}

/**
 * Reads an input that started as `original` (an instant). An unchanged input
 * returns the original instant exactly, which keeps the second pass through a
 * repeated hour; any edit is read in the zone.
 */
export function readZonedInput(text: string, original: string | null | undefined, timeZone: string): string | null {
  if (original && text === instantToZonedInput(original, timeZone)) return new Date(original).toISOString();
  return zonedInputToInstant(text, timeZone);
}
