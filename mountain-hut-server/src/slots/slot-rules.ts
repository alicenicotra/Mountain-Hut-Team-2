import { HUT_TIME_ZONE, dateTimeParts } from "#src/shared/date-time";
// Pure rules for slots, no database access.
// Dates are "YYYY-MM-DD" and times "HH:MM": zero padded, so comparing
// the strings gives the same result as comparing the dates/times.

export interface TimeRange {
  from: string;
  to: string;
}

const hutDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: HUT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const hutTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: HUT_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// Date in the hut's timezone as "YYYY-MM-DD"
export function todayString(now: Date = new Date()): string {
  const parts = dateTimeParts(hutDateFormatter, now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Time in the hut's timezone as "HH:MM"
export function currentTimeString(now: Date = new Date()): string {
  const parts = dateTimeParts(hutTimeFormatter, now);
  return `${parts.hour}:${parts.minute}`;
}

export function isPastDate(date: string, today: string): boolean {
  return date < today;
}

export function isPastSlot(
  date: string,
  from: string,
  now: Date = new Date(),
): boolean {
  const today = todayString(now);
  if (date < today) return true;
  if (date === today && from <= currentTimeString(now)) return true;
  return false;
}

// Adjacent slots (12:00-13:00 and 13:00-14:00) do not overlap
export function slotsOverlap(a: TimeRange, b: TimeRange): boolean {
  return a.from < b.to && b.from < a.to;
}

export function totalSeats(tables: { seats: number }[]): number {
  return tables.reduce((sum, table) => sum + table.seats, 0);
}
