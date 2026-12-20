import type { Table } from "../../slots/types/slot.ts";
import type { SlotAvailability } from "../types/availability.ts";
import type { WaitingListEntry } from "../types/waiting-list.ts";
import { HUT_TIME_ZONE } from "./booking-rules.ts";

// MH-269 (story MH-16): an offer that can still be accepted
export function isLiveOffer(entry: WaitingListEntry, now = Date.now()): boolean {
  return (
    entry.status === "OFFERED" && entry.offerExpiresAt !== null && new Date(entry.offerExpiresAt).getTime() > now
  );
}

// Whether the slot could seat the party with no bookings at all: if not, waiting is useless.
// A table missing from `tables` (e.g. they could not be loaded) counts as enough: the server decides
export function couldEverFit(slot: SlotAvailability, partySize: number, tables: Table[]): boolean {
  const seats = new Map(tables.map((t) => [t.id, t.seats]));
  return slot.tables.reduce((sum, t) => sum + (seats.get(t.tableId) ?? Infinity), 0) >= partySize;
}

// When the held seats are released, at the hut: "Thu 18 Dec, 14:30"
export function formatOfferExpiry(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: HUT_TIME_ZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Offers first (they expire), then by date and time
export function byUrgency(a: WaitingListEntry, b: WaitingListEntry): number {
  return (
    Number(b.status === "OFFERED") - Number(a.status === "OFFERED") ||
    `${a.date} ${a.from}`.localeCompare(`${b.date} ${b.from}`)
  );
}
