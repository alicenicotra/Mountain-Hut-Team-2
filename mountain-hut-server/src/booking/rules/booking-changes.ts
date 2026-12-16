import type { ReservationChangeItem } from "#src/db/schema";

/** What a hiker sees of a booking, used to tell them what staff changed. */
export interface BookingSnapshot {
  date: string;
  from: string;
  to: string;
  partySize: number;
  tableCodes: readonly string[];
  description: string | null;
  allergens: readonly string[];
}

const joinNames = (names: readonly string[]) =>
  names.length > 0
    ? [...names].sort((a, b) => a.localeCompare(b)).join(", ")
    : null;

/** MH-14: the field names are part of the contract with the client. */
function displayValues(booking: BookingSnapshot): Record<string, string | null> {
  return {
    date: booking.date,
    timeSlot: `${booking.from}–${booking.to}`,
    partySize: String(booking.partySize),
    table: joinNames(booking.tableCodes),
    description: booking.description,
    allergens: joinNames(booking.allergens),
  };
}

/** The fields that differ, with their old and new value as display strings. */
export function describeBookingChanges(
  before: BookingSnapshot,
  after: BookingSnapshot,
): ReservationChangeItem[] {
  const oldValues = displayValues(before);
  const newValues = displayValues(after);
  return Object.keys(oldValues)
    .filter((field) => oldValues[field] !== newValues[field])
    .map((field) => ({
      field,
      before: oldValues[field],
      after: newValues[field],
    }));
}
