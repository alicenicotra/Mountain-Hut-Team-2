import { and, asc, eq } from "drizzle-orm";
import { db } from "../db/database.ts";
import {
  reservationAllergensTable,
  reservationsTable,
  timeSlotTable,
  waitingListTable,
} from "../db/schema.ts";
import { findWaitingListRequest, loadWaitingListFreeTables } from "./waiting-list-capacity.ts";
import { reconcileWaitingListSlot } from "./offer-engine.ts";
import {
  findActiveBooking,
  findBookingSlot,
  findBookingUser,
  loadConfiguredTables,
  reservationSeatProjection,
} from "../booking/repositories/booking-repository.ts";
import { allocateTables } from "../booking/rules/allocation.ts";
import { calculateFreeTables } from "../booking/rules/free-tables.ts";
import { hutSlotStartMs, isSlotBookable } from "../booking/rules/booking-rules.ts";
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

function toWaitingListResponse(
  entry: typeof waitingListTable.$inferSelect,
  slot: Pick<typeof timeSlotTable.$inferSelect, "date" | "from" | "to">,
  allergens: Array<{ id: number; name: string }>,
) {
  return {
    id: entry.id,
    slotId: entry.slotId,
    date: slot.date,
    from: slot.from,
    to: slot.to,
    partySize: entry.partySize,
    description: entry.description,
    allergens,
    status: entry.status,
    offerExpiresAt: entry.offerExpiresAt,
    createdAt: entry.createdAt,
  };
}

export async function listMyWaitingList(userId: number, now = new Date()) {
  const rows = await db.select({
    entry: waitingListTable,
    slot: {
      date: timeSlotTable.date,
      from: timeSlotTable.from,
      to: timeSlotTable.to,
    },
  })
    .from(waitingListTable)
    .innerJoin(timeSlotTable, eq(waitingListTable.slotId, timeSlotTable.id))
    .where(eq(waitingListTable.userId, userId))
    .orderBy(asc(timeSlotTable.date), asc(timeSlotTable.from), asc(waitingListTable.id));

  const active = rows.filter(({ entry, slot }) =>
    hutSlotStartMs(slot.date, slot.from) > now.getTime() &&
    (entry.status === "WAITING" ||
      (entry.offerExpiresAt !== null && entry.offerExpiresAt > now.toISOString()))
  );

  const ids = [...new Set(active.flatMap(({ entry }) => entry.allergenIds))];
  const allergens = await AllergenRepository.findByIds(ids);

  return active.map(({ entry, slot }) =>
    toWaitingListResponse(
      entry,
      slot,
      allergens.filter((allergen) => entry.allergenIds.includes(allergen.id)),
    )
  );
}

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
    if (!isSlotBookable(slot.date, slot.from, now)) {
      throw new WaitingListError(409, "Waiting list joining deadline has passed (2 hours before the slot)");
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
    const matching = await AllergenRepository.findByIds(allergenIds, tx);
    if (matching.length !== allergenIds.length) {
      throw new WaitingListError(400, "One or more allergen IDs are invalid");
    }
    const [entry] = await tx.insert(waitingListTable).values({
      userId: input.userId, slotId: input.slotId, partySize: input.partySize,
      description: input.description?.trim() || null, allergenIds,
      createdAt: now.toISOString(),
    }).returning();
    return toWaitingListResponse(entry, slot, matching);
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

export async function acceptWaitingListOffer(
  userId: number,
  entryId: number,
  now = new Date(),
) {
  const result = await db.transaction(async (tx) => {
    const user = await findBookingUser(tx, userId);
    if (!user) throw new WaitingListError(404, "User not found");
    if (user.type !== "HIKER") {
      throw new WaitingListError(403, "Only hikers can accept waiting list offers");
    }

    const [entry] = await tx
      .select()
      .from(waitingListTable)
      .where(
        and(
          eq(waitingListTable.id, entryId),
          eq(waitingListTable.userId, userId),
        ),
      )
      .limit(1);
    if (!entry) {
      throw new WaitingListError(404, "Waiting list offer not found");
    }
    if (entry.status !== "OFFERED") {
      throw new WaitingListError(409, "Waiting list request has no active offer");
    }

    const slot = await findBookingSlot(tx, entry.slotId);
    if (!slot) throw new WaitingListError(404, "Time slot not found");
    const isExpired =
      entry.offerExpiresAt === null ||
      entry.offerExpiresAt <= now.toISOString() ||
      hutSlotStartMs(slot.date, slot.from) <= now.getTime();
    if (isExpired) {
      await reconcileWaitingListSlot(tx, entry.slotId, now);
      return { error: new WaitingListError(409, "Waiting list offer has expired") };
    }
    if (await findActiveBooking(tx, userId, entry.slotId)) {
      throw new WaitingListError(409, "You already have a booking for this time slot");
    }

    const configured = await loadConfiguredTables(tx, entry.slotId);
    const freeTables = await loadWaitingListFreeTables(tx, entry.slotId, now);
    const ownHoldByTable = new Map<number, number>();
    for (const assignment of entry.allocation) {
      ownHoldByTable.set(
        assignment.tableId,
        (ownHoldByTable.get(assignment.tableId) ?? 0) + assignment.seats,
      );
    }
    const validAllocation = entry.allocation.length > 0 &&
      ownHoldByTable.size === entry.allocation.length &&
      entry.allocation.every((assignment) => {
        const table = configured.find(({ tableId }) => tableId === assignment.tableId);
        const freeTable = freeTables.find(({ tableId }) => tableId === assignment.tableId);
        const freeSeats = Math.min(
          table?.seats ?? 0,
          (freeTable?.freeSeats ?? 0) +
            (ownHoldByTable.get(assignment.tableId) ?? 0),
        );
        return table !== undefined &&
          Number.isSafeInteger(assignment.seats) &&
          assignment.seats > 0 &&
          assignment.seats <= freeSeats;
      }) &&
      entry.allocation.reduce((sum, assignment) => sum + assignment.seats, 0) ===
        entry.partySize;
    if (!validAllocation) {
      throw new WaitingListError(409, "The held seats are no longer available");
    }

    const allergens = await AllergenRepository.findByIds(entry.allergenIds, tx);
    if (allergens.length !== entry.allergenIds.length) {
      throw new WaitingListError(409, "One or more requested allergens are no longer available");
    }

    const created = await tx
      .insert(reservationsTable)
      .values(
        entry.allocation.map(({ tableId, seats }) => ({
          userId,
          slotId: entry.slotId,
          tableId,
          partySize: seats,
          status: "PLACED" as const,
          description: entry.description,
        })),
      )
      .returning(reservationSeatProjection);
    if (entry.allergenIds.length > 0) {
      await tx.insert(reservationAllergensTable).values(
        created.flatMap(({ id }) =>
          entry.allergenIds.map((allergenId) => ({
            reservationId: id,
            allergenId,
          })),
        ),
      );
    }
    await tx
      .delete(waitingListTable)
      .where(eq(waitingListTable.id, entry.id));

    return {
      booking: {
        status: "PLACED" as const,
        userId,
        slotId: entry.slotId,
        date: slot.date,
        from: slot.from,
        to: slot.to,
        partySize: entry.partySize,
        description: entry.description,
        allergenIds: entry.allergenIds,
        allergens,
        reservations: created.map(({ id, tableId, seats }) => ({
          reservationId: id,
          tableId,
          seats,
        })),
      },
    };
  }, { behavior: "immediate" });

  if ("error" in result) throw result.error;
  return result.booking;
}

export async function declineWaitingListOffer(
  userId: number,
  entryId: number,
  now = new Date(),
) {
  return db.transaction(async (tx) => {
    const user = await findBookingUser(tx, userId);
    if (!user) throw new WaitingListError(404, "User not found");
    if (user.type !== "HIKER") {
      throw new WaitingListError(403, "Only hikers can decline waiting list offers");
    }

    const [entry] = await tx
      .select()
      .from(waitingListTable)
      .where(
        and(
          eq(waitingListTable.id, entryId),
          eq(waitingListTable.userId, userId),
        ),
      )
      .limit(1);
    if (!entry) {
      throw new WaitingListError(404, "Waiting list offer not found");
    }
    if (entry.status !== "OFFERED") {
      throw new WaitingListError(409, "Waiting list request has no active offer");
    }

    const slot = await findBookingSlot(tx, entry.slotId);
    if (!slot) throw new WaitingListError(404, "Time slot not found");
    if (
      entry.offerExpiresAt === null ||
      entry.offerExpiresAt <= now.toISOString() ||
      hutSlotStartMs(slot.date, slot.from) <= now.getTime()
    ) {
      await reconcileWaitingListSlot(tx, entry.slotId, now);
      return { error: new WaitingListError(409, "Waiting list offer has expired") };
    }

    await tx.delete(waitingListTable).where(eq(waitingListTable.id, entry.id));
    await reconcileWaitingListSlot(tx, entry.slotId, now);
    return { id: entry.id, status: "DECLINED" as const };
  }, { behavior: "immediate" }).then((result) => {
    if ("error" in result) throw result.error;
    return result;
  });
}
