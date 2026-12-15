import { and, eq, gt, inArray } from "drizzle-orm";
import type { DbExecutor } from "../db/types.ts";
import { reservationsTable, waitingListTable } from "../db/schema.ts";
import { loadConfiguredTables, nonCanceledReservation } from "../booking/repositories/booking-repository.ts";
import { calculateFreeTables } from "../booking/rules/free-tables.ts";

/** An unexpired offer consumes capacity at its assigned tables, not just at slot level. */
export async function loadActiveOfferHolds(tx: DbExecutor, slotIds: number[], now: Date) {
  if (slotIds.length === 0) return [];
  const offers = await tx.select({ slotId: waitingListTable.slotId, allocation: waitingListTable.allocation })
    .from(waitingListTable)
    .where(and(inArray(waitingListTable.slotId, slotIds), eq(waitingListTable.status, "OFFERED"),
      gt(waitingListTable.offerExpiresAt, now.toISOString())));
  return offers.flatMap((offer) => offer.allocation.map((seat) => ({
    slotId: offer.slotId, tableId: seat.tableId, partySize: seat.seats,
  })));
}

export async function loadWaitingListFreeTables(tx: DbExecutor, slotId: number, now: Date) {
  const configured = await loadConfiguredTables(tx, slotId);
  const reservations = await tx.select({ tableId: reservationsTable.tableId, partySize: reservationsTable.partySize })
    .from(reservationsTable)
    .where(and(eq(reservationsTable.slotId, slotId), nonCanceledReservation()));
  const holds = await loadActiveOfferHolds(tx, [slotId], now);
  return calculateFreeTables(configured, [...reservations, ...holds]);
}

export async function findWaitingListRequest(tx: DbExecutor, userId: number, slotId: number) {
  const [entry] = await tx.select({ id: waitingListTable.id, status: waitingListTable.status }).from(waitingListTable)
    .where(and(eq(waitingListTable.userId, userId), eq(waitingListTable.slotId, slotId))).limit(1);
  return entry;
}
