import { formatDay } from "../../shared/utils/date.ts";
import type { ReservationChange, ReservationNotification } from "../types/booking.ts";

// MH-245: human labels for the change fields. Staff edits send date, timeSlot, table,
// partySize, description and allergens; unknown fields show their raw name.
const FIELD_LABELS: Record<string, string> = {
  date: "Date",
  timeSlot: "Time slot",
  slot: "Time slot",
  table: "Table",
  tableCode: "Table",
  partySize: "Party size",
  menu: "Menu",
  description: "Notes",
  allergens: "Allergens",
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

function isTimeSlotChange(change: ReservationChange) {
  return fieldLabel(change.field) === "Time slot";
}

// One side of a change as shown to the hiker, with "—" when it is missing
export function changeValue(field: string, value: string | null): string {
  if (value === null) return "—";
  return field === "date" ? formatDay(value, "short") : value;
}

// "old → new", with "—" for a missing side
export function formatChangeValue(change: ReservationChange): string {
  return `${changeValue(change.field, change.before)} → ${changeValue(change.field, change.after)}`;
}

// One change inside the popup sentence. Notes can be long: My bookings shows their text
function shortChange(change: ReservationChange): string {
  if (change.field === "description") return "notes updated";
  return `${fieldLabel(change.field).toLowerCase()} ${formatChangeValue(change)}`;
}

// One sentence for the popup, e.g.
// "Your reservation on Thu 18 Dec, 12:00–14:00 was moved to 13:00–15:00."
export function describeNotification(n: ReservationNotification): string {
  const { date, from, to } = n.reservation;
  const slotChange = n.changes.find(isTimeSlotChange);
  const dateChange = n.changes.find((c) => c.field === "date");
  // the reservation data is the state after the change: use the old day and slot when we know them
  const when = `${formatDay(dateChange?.before ?? date, "short")}, ${slotChange?.before ?? `${from}–${to}`}`;

  if (n.type === "CANCELLED") {
    return `Your reservation on ${when} was cancelled by the hut staff.`;
  }

  const others = n.changes.filter((c) => c !== slotChange && c !== dateChange);
  const otherText = others.map(shortChange).join(", ");

  if (slotChange || dateChange) {
    const newTime = slotChange ? (slotChange.after ?? "another time") : `${from}–${to}`;
    const movedTo = dateChange?.after ? `${formatDay(dateChange.after, "short")}, ${newTime}` : newTime;
    return `Your reservation on ${when} was moved to ${movedTo}${otherText ? ` (${otherText})` : ""}.`;
  }
  if (others.length > 0) {
    return `Your reservation on ${when} was changed: ${otherText}.`;
  }
  return `Your reservation on ${when} was changed by the hut staff.`;
}
