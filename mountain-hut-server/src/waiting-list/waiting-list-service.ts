import { and, eq } from "drizzle-orm";
import { db } from "../db/database.ts";
import { waitingListTable } from "../db/schema.ts";
import { findWaitingListRequest, loadWaitingListFreeTables } from "./waiting-list-capacity.ts";
import { reconcileWaitingListSlot } from "./offer-engine.ts";
import { findActiveBooking, findBookingSlot, findBookingUser, loadConfiguredTables } from "../booking/repositories/booking-repository.ts";
import { allocateTables } from "../booking/rules/allocation.ts";
import { calculateFreeTables } from "../booking/rules/free-tables.ts";
import { hutSlotStartMs } from "../booking/rules/booking-rules.ts";
import { AllergenRepository } from "#src/menus/allergens/allergen-repository";
import { AppError } from "#src/shared/errors";

export class WaitingListError extends AppError<400 | 403 | 404 | 409> {}

export interface JoinWaitingListInput {
  userId: number;
  slotId: number;
  partySize: number;
  description?: string;
  allergenIds?: number[];
}

export { loadWaitingListFreeTables } from "./waiting-list-capacity.ts";

export async function joinWaitingList(input: JoinWaitingListInput) {
  return db.transaction(async (tx) => {
    const now = new Date();
    if (!Number.isSafeInteger(input.partySize) || input.partySize < 1 || input.partySize > 1000) {
      throw new WaitingListError(400, "Invalid party size");
    }
    const user = await findBookingUser(tx, input.userId);
    if (!user) throw new WaitingListError(404, "User not found");
    if (user.type !== "HIKER") throw new WaitingListError(403, "Only hikers can join the waiting list");
    const slot = await findBookingSlot(tx, input.slotId);
    if (!slot) throw new WaitingListError(404, "Time slot not found");
    if (now.getTime() >= hutSlotStartMs(slot.date, slot.from)) {
      throw new WaitingListError(409, "Time slot has already started");
    }
    if (await findActiveBooking(tx, input.userId, input.slotId)) {
      throw new WaitingListError(409, "You already have a booking for this time slot");
    }
    await reconcileWaitingListSlot(tx, input.slotId, now);
    const existing = await findWaitingListRequest(tx, input.userId, input.slotId);
    if (existing) throw new WaitingListError(409, "You already have a waiting list request for this time slot");
    const configured = await loadConfiguredTables(tx, input.slotId);
    if (!allocateTables(calculateFreeTables(configured, []), input.partySize)) {
      throw new WaitingListError(409, "Party exceeds the capacity of this time slot");
    }
    const freeTables = await loadWaitingListFreeTables(tx, input.slotId, now);
    if (allocateTables(freeTables, input.partySize)) {
      throw new WaitingListError(409, "Enough seats are already available for this party");
    }
    const allergenIds = [...new Set(input.allergenIds ?? [])];
    if (allergenIds.length > 0) {
      const matching = await AllergenRepository.findByIds(allergenIds, tx);
      if (matching.length !== allergenIds.length) throw new WaitingListError(400, "One or more allergen IDs are invalid");
    }
    const [entry] = await tx.insert(waitingListTable).values({
      userId: input.userId, slotId: input.slotId, partySize: input.partySize,
      description: input.description?.trim() || null, allergenIds,
      createdAt: now.toISOString(),
    }).returning();
    return entry;
  }, { behavior: "immediate" });
}

export async function withdrawWaitingList(userId: number, entryId: number) {
  return db.transaction(async (tx) => {
    const user = await findBookingUser(tx, userId);
    if (!user) throw new WaitingListError(404, "User not found");
    if (user.type !== "HIKER") throw new WaitingListError(403, "Only hikers can withdraw waiting list requests");
    const [entry] = await tx.delete(waitingListTable)
      .where(and(eq(waitingListTable.id, entryId), eq(waitingListTable.userId, userId))).returning();
    if (!entry) throw new WaitingListError(404, "Waiting list request not found");
    await reconcileWaitingListSlot(tx, entry.slotId);
    return { id: entry.id, status: "WITHDRAWN" as const };
  }, { behavior: "immediate" });
}
