import { db } from "../db/database.ts";
import { waitingListTable } from "../db/schema.ts";
import type { DbTransaction } from "../db/types.ts";
import { reconcileWaitingListSlot } from "./offer-reconciliation.ts";
import { publishOffers, type CommittedOffer } from "./offer-events.ts";
import type { PlannedOffer } from "./offer-rules.ts";

type Reconcile = (slotId: number, now?: Date) => Promise<PlannedOffer[]>;

/** One local batch per write, including both slots when a reservation moves. */
export async function withOfferTransaction<T>(
  work: (tx: DbTransaction, reconcile: Reconcile) => Promise<T>,
): Promise<T> {
  const pending: CommittedOffer[] = [];
  const result = await db.transaction(async (tx) => {
    const reconcile: Reconcile = async (slotId, ...args) => {
      const offers = await reconcileWaitingListSlot(tx, slotId, ...args);
      for (const { entryId, expiresAt } of offers) {
        pending.push({ slotId, entryId, expiresAt });
      }
      return offers;
    };
    return work(tx, reconcile);
  }, { behavior: "immediate" });
  await publishOffers(pending);
  return result;
}

/** Explicit single-slot entry point for integrations that change capacity. */
export async function processWaitingListSlot(slotId: number, now?: Date) {
  return withOfferTransaction((_tx, reconcile) => reconcile(slotId, now));
}

/** Periodic recovery: expired offers, slot starts, capacity changes and restarts. */
export async function processWaitingLists(now?: Date) {
  const rows = await db.select({ slotId: waitingListTable.slotId }).from(waitingListTable);
  const offers: PlannedOffer[] = [];
  for (const slotId of new Set(rows.map((row) => row.slotId))) {
    offers.push(...await processWaitingListSlot(slotId, now));
  }
  return offers;
}
