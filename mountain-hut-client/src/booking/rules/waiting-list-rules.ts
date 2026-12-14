import type { WaitingListEntry } from "../types/waiting-list.ts";
import { HUT_TIME_ZONE } from "./booking-rules.ts";

// MH-269 (story MH-16): an offer that can still be accepted
export function isLiveOffer(entry: WaitingListEntry, now = Date.now()): boolean {
  return (
    entry.status === "OFFERED" && entry.offerExpiresAt !== null && new Date(entry.offerExpiresAt).getTime() > now
  );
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
