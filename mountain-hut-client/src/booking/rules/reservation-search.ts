import { formatDay } from "../../shared/utils/date.ts";
import type { StaffBooking } from "../types/booking.ts";

// MH-249: does a reservation match what staff typed in the search field?
// Case-insensitive, on the booking id, the hiker's name, the notes and the date.
// "#12" finds only booking 12; a plain "12" also finds the dates containing 12.
export function matchesReservation(booking: StaffBooking, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) return true;

  const id = String(booking.bookingId);
  if (text.startsWith("#")) return text.slice(1) === id;
  if (text === id) return true;

  const { name, surname } = booking.hiker;
  const searchable = [
    `${name} ${surname ?? ""}`,
    booking.description ?? "",
    booking.date, // "2026-12-11"
    formatDay(booking.date, "short"), // "Fri 11 Dec"
    formatDay(booking.date, "long"), // "Friday 11 December 2026"
  ];
  return searchable.some((value) => value.toLowerCase().includes(text));
}
