import { requirePlacedBookingForActor } from "./booking-guards.ts";
import {
  findBookingSlot,
  findBookingUser,
  findActiveBooking,
  loadConfiguredTables,
  nonCanceledReservation,
  getReservationAllergenNames,
} from "../repositories/booking-repository.ts";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/database.ts";
import { reservationsTable } from "../../db/schema.ts";
import { allocateTables } from "../rules/allocation.ts";
import { calculateFreeTables } from "../rules/free-tables.ts";
import { BookingError } from "./booking.ts";
import { hutSlotStartMs } from "../rules/booking-rules.ts";
import { isBookingChangeAllowed } from "../rules/change-rules.ts";
import type { BookingListItem } from "../schemas/list-booking-schemas.ts";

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
export async function changeBookingWithDetails(input: ChangeBookingInput) {
  const { bookingId, userId } = input;

  return db.transaction(
    async (tx) => {
      const { isStaff, selected } = await requirePlacedBookingForActor(
        tx,
        userId,
        bookingId,
      );
      const ownerId = selected.userId;
      const owner = await findBookingUser(tx, ownerId);
      if (!owner) throw new BookingError(404, "User not found");

      const originalRows = await tx
        .select()
        .from(reservationsTable)
        .where(
          and(
            eq(reservationsTable.userId, ownerId),
            eq(reservationsTable.slotId, selected.slotId),
            eq(reservationsTable.status, "PLACED"),
          ),
        );

      const allergens = await getReservationAllergenNames(
        tx,
        originalRows.map((row) => row.id),
      );

      const originalCreatedAt = originalRows
        .map((row) => row.createdAt)
        .sort()[0];
      const now = new Date();
      const originalSlot = await findBookingSlot(tx, selected.slotId);
      if (!originalSlot)
        throw new BookingError(404, "Original time slot not found");
      if (isStaff) {
        if (
          now.getTime() >= hutSlotStartMs(originalSlot.date, originalSlot.from)
        ) {
          throw new BookingError(409, "Time slot has already started");
        }
      } else if (
        !isBookingChangeAllowed(originalSlot.date, originalSlot.from, now)
      ) {
        throw new BookingError(
          409,
          "Changes require at least 48 hours before the original slot",
        );
      }

      const slotId = input.slotId ?? selected.slotId;
      const partySize =
        input.partySize ??
        originalRows.reduce((sum, row) => sum + row.partySize, 0);

      const slot = await findBookingSlot(tx, slotId);
      if (!slot) throw new BookingError(404, "Time slot not found");
      if (isStaff) {
        if (now.getTime() >= hutSlotStartMs(slot.date, slot.from)) {
          throw new BookingError(409, "Time slot has already started");
        }
      } else if (!isBookingChangeAllowed(slot.date, slot.from, now)) {
        throw new BookingError(
          409,
          "Changes require at least 48 hours before the new slot",
        );
      }

      // A hiker must still have at most one active booking for the target slot.
      if (slotId !== selected.slotId) {
        const duplicate = await findActiveBooking(tx, ownerId, slotId);
        if (duplicate) {
          throw new BookingError(
            409,
            isStaff
              ? "Hiker already has a booking for this time slot"
              : "You already have a booking for this time slot",
          );
        }
      }

      const configuredTables = await loadConfiguredTables(tx, slotId);

      const activeReservations = await tx
        .select({
          id: reservationsTable.id,
          tableId: reservationsTable.tableId,
          partySize: reservationsTable.partySize,
        })
        .from(reservationsTable)
        .where(
          and(eq(reservationsTable.slotId, slotId), nonCanceledReservation()),
        );

      // Reallocate our own seats when editing the original slot; avoid counting
      // them as occupied while still counting everybody else's reservations.
      const originalIds = new Set(originalRows.map((row) => row.id));
      const freeTables = calculateFreeTables(
        configuredTables,
        activeReservations.filter(
          (reservation) =>
            slotId !== selected.slotId || !originalIds.has(reservation.id),
        ),
      );
      const allocation = allocateTables(freeTables, partySize);
      if (!allocation) {
        throw new BookingError(
          409,
          "Not enough available seats for this time slot",
        );
      }

      const description =
        input.description === undefined
          ? selected.description
          : input.description?.trim() || null;

      // Preserve the ID used in the PATCH URL, and reuse other IDs if possible.
      const orderedRows = [
        selected,
        ...originalRows
          .filter((row) => row.id !== selected.id)
          .sort((a, b) => a.id - b.id),
      ];

      for (let index = 0; index < allocation.length; index++) {
        const assignment = allocation[index];
        if (index < orderedRows.length) {
          await tx
            .update(reservationsTable)
            .set({
              slotId,
              tableId: assignment.tableId,
              partySize: assignment.seats,
              description,
            })
            .where(eq(reservationsTable.id, orderedRows[index].id));
        } else {
          await tx.insert(reservationsTable).values({
            userId: ownerId,
            slotId,
            tableId: assignment.tableId,
            partySize: assignment.seats,
            createdAt: originalCreatedAt,
            status: "PLACED",
            description,
          });
        }
      }

      for (const staleRow of orderedRows.slice(allocation.length)) {
        await tx
          .delete(reservationsTable)
          .where(eq(reservationsTable.id, staleRow.id));
      }

      const hasChanges =
        slotId !== selected.slotId ||
        partySize !==
          originalRows.reduce((sum, row) => sum + row.partySize, 0) ||
        description !== selected.description;

      const booking: BookingListItem = {
        bookingId,
        status: "PLACED",
        partySize,
        description,
        date: slot.date,
        slot: {
          id: slot.id,
          from: slot.from,
          to: slot.to,
        },
        hiker: {
          id: owner.id,
          name: owner.name,
          surname: owner.surname ?? null,
          phoneNumber: owner.phoneNumber ?? null,
          email: owner.email ?? null,
        },
        tables: allocation.map((assignment) => ({
          id: assignment.tableId,
          code: assignment.code,
          seats: assignment.seats,
        })),
      };

      return {
        hasChanges,
        slot: { date: slot.date, from: slot.from, to: slot.to },
        allergens,
        booking,
      };
    },
    { behavior: "immediate" },
  );
}
