// Dates are "YYYY-MM-DD", the format of <input type="date"> and of the API.
// Always built from the local date: toISOString() is UTC and right after
// midnight would give yesterday.
export function toDateString(d: Date): string {
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

export function todayString(): string {
  return toDateString(new Date());
}

// "YYYY-MM-DD" -> Date at local midnight (new Date("YYYY-MM-DD") would use UTC)
export function parseDate(date: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day);
}

// True for a real "YYYY-MM-DD" day: "2026-02-30" or "tomorrow" are not (e.g. a ?date= typed in the URL)
export function isDateString(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return toDateString(parseDate(value)) === value;
}

// "" when date is not a valid day
export function shiftDate(date: string, days: number): string {
  const d = parseDate(date);
  if (Number.isNaN(d.getTime())) return "";
  d.setDate(d.getDate() + days);
  return toDateString(d);
}

// Monday of the week of date (weeks start on Monday); "" for an invalid date
export function startOfWeek(date: string): string {
  const weekday = parseDate(date).getDay(); // 0 = Sunday
  return shiftDate(date, -((weekday + 6) % 7));
}

// "long": "Monday 2 November 2026", "short": "Mon 2 Nov"
export function formatDay(date: string, style: "long" | "short" = "long"): string {
  return parseDate(date).toLocaleDateString(
    "en-GB",
    style === "long"
      ? { weekday: "long", day: "numeric", month: "long", year: "numeric" }
      : { weekday: "short", day: "numeric", month: "short" },
  );
}

// Slots starting from 16:00 get the moon icon, the others the sun
export function isEvening(from: string): boolean {
  return Number(from.slice(0, 2)) >= 16;
}

// Accepts what people type ("12:30", "12.30", "1230", "930", "9") and returns
// "HH:MM", or null when it is not a valid time
export function normalizeTime(input: string): string | null {
  const text = input.trim();
  const match =
    /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(text) ?? /^(\d{1,2})(\d{2})$/.exec(text);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (hours > 23 || minutes > 59) return null;

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

// Opens the browser's date/time picker when the field is clicked anywhere,
// not only on its small icon
export function openPicker(input: HTMLInputElement) {
  try {
    input.showPicker();
  } catch {
    // Unsupported or already open: typing in the field still works
  }
}
