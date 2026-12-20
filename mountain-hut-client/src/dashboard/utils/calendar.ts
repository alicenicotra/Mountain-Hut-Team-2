import { parseDate, shiftDate, startOfWeek, toDateString } from "../../shared/utils/date.ts";
import type { CalendarView } from "../types/occupancy.ts";

// All dates are local "YYYY-MM-DD" strings, like the rest of the client.
// Weeks start on Monday.

export const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function weekDays(date: string): string[] {
  const monday = startOfWeek(date);
  return Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
}

export function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

// First day of the month `months` away from the month of `date`
export function shiftMonth(date: string, months: number): string {
  const d = parseDate(firstOfMonth(date));
  d.setMonth(d.getMonth() + months);
  return toDateString(d);
}

export function isSameMonth(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

// The weeks shown by a month calendar: from the Monday before the 1st
// to the Sunday after the last day (4 to 6 weeks)
export function monthWeeks(date: string): string[][] {
  const weeks: string[][] = [];
  const nextMonth = shiftMonth(date, 1);
  for (let monday = startOfWeek(firstOfMonth(date)); monday < nextMonth; monday = shiftDate(monday, 7)) {
    weeks.push(weekDays(monday));
  }
  return weeks;
}

// First and last day the calendar shows, used to ask the server for one range only
export function visibleRange(view: CalendarView, date: string): { from: string; to: string } {
  if (view === "week") {
    const days = weekDays(date);
    return { from: days[0], to: days[6] };
  }
  const weeks = monthWeeks(date);
  return { from: weeks[0][0], to: weeks[weeks.length - 1][6] };
}

// "December 2026"
export function formatMonth(date: string): string {
  return parseDate(date).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

// "30 Nov – 6 Dec 2026"
export function formatWeek(date: string): string {
  const days = weekDays(date);
  const start = parseDate(days[0]).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const end = parseDate(days[6]).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return `${start} – ${end}`;
}

// Day of the month as a number: "2026-12-05" -> 5
export function dayOfMonth(date: string): number {
  return Number(date.slice(8, 10));
}
