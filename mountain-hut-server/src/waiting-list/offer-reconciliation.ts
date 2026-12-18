import { and, eq, inArray } from "drizzle-orm";
import { waitingListTable } from "../db/schema.ts";
import type { DbTransaction } from "../db/types.ts";
import { findBookingSlot } from "../booking/repositories/booking-repository.ts";
import { hutSlotStartMs } from "../booking/rules/booking-rules.ts";
import { loadWaitingListFreeTables } from "./waiting-list-capacity.ts";
import { planOffers, type PlannedOffer } from "./offer-rules.ts";

/**
 * Call inside the same immediate transaction that releases or consumes seats.
 * Persist concrete table holds before releasing the write lock.
 * Returns newly created offers only; notification delivery belongs outside the transaction.
 */
export async function reconcileWaitingListSlot(tx: DbTransaction, slotId: number, now = new Date()): Promise<PlannedOffer[]> {
  const entries = await tx.select().from(waitingListTable).where(eq(waitingListTable.slotId, slotId));
  if (entries.length === 0) return [];
  const slot = await findBookingSlot(tx, slotId);
  const start = slot ? hutSlotStartMs(slot.date, slot.from) : now.getTime();
  if (now.getTime() >= start) {
    await tx.delete(waitingListTable).where(eq(waitingListTable.slotId, slotId));
    return [];
  }
  const expiredIds = entries.filter((entry) => entry.status === "OFFERED" &&
    entry.offerExpiresAt !== null && entry.offerExpiresAt <= now.toISOString()).map((entry) => entry.id);
  if (expiredIds.length > 0) {
    await tx.delete(waitingListTable).where(inArray(waitingListTable.id, expiredIds));
  }
  const waiting = entries.filter((entry) => entry.status === "WAITING");
  if (waiting.length === 0) return [];
  const free = await loadWaitingListFreeTables(tx, slotId, now);
  const offers = planOffers(waiting, free, now.getTime(), start);
  for (const offer of offers) {
    await tx.update(waitingListTable).set({
      status: "OFFERED", offerExpiresAt: offer.expiresAt,
      offerEmailSentAt: null,
      allocation: offer.allocation.map(({ tableId, seats }) => ({ tableId, seats })),
    }).where(and(eq(waitingListTable.id, offer.entryId), eq(waitingListTable.status, "WAITING")));
  }
  return offers;
}
