import { allocateTables, type FreeTable, type SeatAssignment } from "../booking/rules/allocation.ts";

export const OFFER_DURATION_MS = 6 * 60 * 60 * 1000;
export interface WaitingRequest { id: number; partySize: number; createdAt: string }
export interface PlannedOffer { entryId: number; expiresAt: string; allocation: SeatAssignment[] }

export function offerExpiry(nowMs: number, slotStartMs: number): string | null {
  if (nowMs >= slotStartMs) return null;
  return new Date(Math.min(nowMs + OFFER_DURATION_MS, slotStartMs)).toISOString();
}

/** Largest fitting request first; chronological order then ID break ties. */
export function planOffers(requests: readonly WaitingRequest[], freeTables: readonly FreeTable[], nowMs: number, slotStartMs: number): PlannedOffer[] {
  const expiresAt = offerExpiry(nowMs, slotStartMs);
  if (expiresAt === null) return [];
  const remaining = freeTables.map((table) => ({ ...table }));
  const sorted = [...requests].sort((a, b) => b.partySize - a.partySize || a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
  const offers: PlannedOffer[] = [];
  for (const request of sorted) {
    const allocation = allocateTables(remaining, request.partySize);
    if (!allocation) continue;
    for (const seat of allocation) {
      const table = remaining.find((candidate) => candidate.tableId === seat.tableId)!;
      table.freeSeats -= seat.seats;
    }
    offers.push({ entryId: request.id, expiresAt, allocation });
  }
  return offers;
}
