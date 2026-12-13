import { formatDay } from "../../shared/utils/date.ts";
import type { ReservationChange, ReservationNotification } from "../types/booking.ts";

// MH-245: human labels for the change fields. The backend has no fixed list yet
// (proposed: timeSlot, table, partySize, menu); unknown fields show their raw name.
const FIELD_LABELS: Record<string, string> = {
  timeSlot: "Time slot",
  slot: "Time slot",
  table: "Table",
  tableCode: "Table",
  partySize: "Party size",
  menu: "Menu",
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

function isTimeSlotChange(change: ReservationChange) {
  return fieldLabel(change.field) === "Time slot";
}

// "old → new", with "—" for a missing side
export function formatChangeValue(change: ReservationChange): string {
  return `${change.before ?? "—"} → ${change.after ?? "—"}`;
}

// One sentence for the popup, e.g.
// "Your reservation on Thu 18 Dec, 12:00–14:00 was moved to 13:00–15:00."
export function describeNotification(n: ReservationNotification): string {
  const { date, from, to } = n.reservation;
  const slotChange = n.changes.find(isTimeSlotChange);
  // the reservation data is the state after the change: use the old slot when we know it
  const when = `${formatDay(date, "short")}, ${slotChange?.before ?? `${from}–${to}`}`;

  if (n.type === "CANCELLED") {
    return `Your reservation on ${when} was cancelled by the hut staff.`;
  }

  const others = n.changes.filter((c) => c !== slotChange);
  const otherText = others.map((c) => `${fieldLabel(c.field).toLowerCase()} ${formatChangeValue(c)}`).join(", ");

  if (slotChange && others.length === 0) {
    return `Your reservation on ${when} was moved to ${slotChange.after ?? "another time"}.`;
  }
  if (slotChange) {
    return `Your reservation on ${when} was moved to ${slotChange.after ?? "another time"} (${otherText}).`;
  }
  if (others.length > 0) {
    return `Your reservation on ${when} was changed: ${otherText}.`;
  }
  return `Your reservation on ${when} was changed by the hut staff.`;
}
