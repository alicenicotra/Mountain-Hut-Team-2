import { requireOwnedPlacedBooking } from "./booking-guards.ts";
import { findBookingSlot, findActiveBooking, loadConfiguredTables, nonCanceledReservation, reservationSeatProjection, getReservationAllergenNames } from "../repositories/booking-repository.ts";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/database.ts";
import {
  reservationsTable,
} from "../../db/schema.ts";
import { allocateTables } from "../rules/allocation.ts";
import { findWaitingListRequest, loadActiveOfferHolds } from "../../waiting-list/waiting-list-capacity.ts";
import { reconcileWaitingListSlot } from "../../waiting-list/offer-engine.ts";
import { calculateFreeTables } from "../rules/free-tables.ts";
import { BookingError } from "./booking.ts";
import { isBookingChangeAllowed } from "../rules/change-rules.ts";

export interface ChangeBookingInput {
  bookingId: number;
  /** Trusted identity supplied by the authenticated HTTP route. */
  userId: number;
  /** Select another already-configured date/time by its slot ID. */
  slotId?: number;
  partySize?: number;
  description?: string | null;
}

/**
 * Change the whole booking atomically, including all its table reservations.
 * MH-01 guarantees one active booking per hiker and slot, so these rows form
 * one booking even when the group occupies multiple tables.
 *
 * The original reservation ID remains valid; the original creation timestamp
 * is also preserved for booking history. The change deadline depends on the slot.
 */
export async function changeBooking(input: ChangeBookingInput) {
  const { booking } = await changeBookingWithDetails(input);
  return booking;
}

// Return the committed booking and its slot snapshot to the notification route.
// Keep the original public service/HTTP response unchanged.
export async function changeBookingWithDetails(input: ChangeBookingInput) {
  const { bookingId, userId } = input;

  return db.transaction(async (tx) => {
    const selected = await requireOwnedPlacedBooking(
      tx, userId, bookingId, "change",
    );

    const originalRows = await tx.select().from(reservationsTable)
      .where(and(
        eq(reservationsTable.userId, userId),
        eq(reservationsTable.slotId, selected.slotId),
        eq(reservationsTable.status, "PLACED"),
      ));

    const allergens = await getReservationAllergenNames(tx, originalRows.map((row) => row.id));

    const originalCreatedAt = originalRows
      .map((row) => row.createdAt)
      .sort()[0];
    const now = new Date();
    const originalSlot = await findBookingSlot(tx, selected.slotId);
    if (!originalSlot) throw new BookingError(404, "Original time slot not found");
    if (!isBookingChangeAllowed(originalSlot.date, originalSlot.from, now)) {
      throw new BookingError(409, "Changes require at least 48 hours before the original slot");
    }

    const slotId = input.slotId ?? selected.slotId;
    const partySize = input.partySize ?? originalRows.reduce(
      (sum, row) => sum + row.partySize, 0,
    );

    const slot = await findBookingSlot(tx, slotId);
    if (!slot) throw new BookingError(404, "Time slot not found");
    if (!isBookingChangeAllowed(slot.date, slot.from, now)) {
      throw new BookingError(409, "Changes require at least 48 hours before the new slot");
    }

    // A hiker must still have at most one active booking for the target slot.
    if (slotId !== selected.slotId) {
      const duplicate = await findActiveBooking(tx, userId, slotId);
      if (duplicate) {
        throw new BookingError(409, "You already have a booking for this time slot");
      }
    }

    await reconcileWaitingListSlot(tx, slotId, now);
    if (await findWaitingListRequest(tx, userId, slotId)) {
      throw new BookingError(409, "You already have a waiting list request for this time slot");
    }
    const configuredTables = await loadConfiguredTables(tx, slotId);

    const activeReservations = await tx.select({
      id: reservationsTable.id,
      tableId: reservationsTable.tableId,
      partySize: reservationsTable.partySize,
    })
      .from(reservationsTable)
      .where(and(
        eq(reservationsTable.slotId, slotId),
        nonCanceledReservation(),
      ));

    // Reallocate our own seats when editing the original slot; avoid counting
    // them as occupied while still counting everybody else's reservations.
    const originalIds = new Set(originalRows.map((row) => row.id));
    const holds = await loadActiveOfferHolds(tx, [slotId], now);
    const freeTables = calculateFreeTables(configuredTables, [
      ...activeReservations.filter((reservation) => slotId !== selected.slotId || !originalIds.has(reservation.id)),
      ...holds,
    ]);
    const allocation = allocateTables(freeTables, partySize);
    if (!allocation) {
      throw new BookingError(409, "Not enough available seats for this time slot");
    }

    const description = input.description === undefined
      ? selected.description
      : input.description?.trim() || null;

    // Preserve the ID used in the PATCH URL, and reuse other IDs if possible.
    const orderedRows = [
      selected,
      ...originalRows.filter((row) => row.id !== selected.id).sort((a, b) => a.id - b.id),
    ];
    const changed: Array<{ id: number; tableId: number; seats: number }> = [];

    for (let index = 0; index < allocation.length; index++) {
      const assignment = allocation[index];
      if (index < orderedRows.length) {
        const [row] = await tx.update(reservationsTable)
          .set({ slotId, tableId: assignment.tableId, partySize: assignment.seats, description })
          .where(eq(reservationsTable.id, orderedRows[index].id))
          .returning(reservationSeatProjection);
        changed.push(row);
      } else {
        const [row] = await tx.insert(reservationsTable)
          .values({
            userId,
            slotId,
            tableId: assignment.tableId,
            partySize: assignment.seats,
            createdAt: originalCreatedAt,
            status: "PLACED",
            description,
          })
          .returning(reservationSeatProjection);
        changed.push(row);
      }
    }

    for (const staleRow of orderedRows.slice(allocation.length)) {
      await tx.delete(reservationsTable).where(eq(reservationsTable.id, staleRow.id));
    }

    // A move or a smaller party can free seats in the original slot.
    await reconcileWaitingListSlot(tx, selected.slotId, new Date());

    const hasChanges = slotId !== selected.slotId ||
      partySize !== originalRows.reduce((sum, row) => sum + row.partySize, 0) ||
      description !== selected.description;

    return {
      hasChanges,
      slot: { date: slot.date, from: slot.from, to: slot.to },
      allergens,
      booking: {
        bookingId,
        status: "PLACED" as const,
        userId,
        slotId,
        partySize,
        description,
        reservations: changed.map((row) => ({
          reservationId: row.id,
          tableId: row.tableId,
          seats: row.seats,
        })),
      },
    };
  }, { behavior: "immediate" });
}
