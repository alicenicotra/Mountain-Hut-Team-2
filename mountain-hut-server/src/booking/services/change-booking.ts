import { requirePlacedBookingForActor } from "./booking-guards.ts";
import {
  findBookingSlot,
  findBookingUser,
  findActiveBooking,
  loadConfiguredTables,
  nonCanceledReservation,
  findReservationAllergens,
} from "../repositories/booking-repository.ts";
import { AllergenRepository } from "#src/menus/allergens/allergen-repository";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../db/database.ts";
import {
  reservationAllergensTable,
  reservationsTable,
  tablesTable,
} from "../../db/schema.ts";
import { describeBookingChanges } from "../rules/booking-changes.ts";
import { allocateTables } from "../rules/allocation.ts";
import {
  findWaitingListRequest,
  loadActiveOfferHolds,
} from "../../waiting-list/waiting-list-capacity.ts";
import { reconcileWaitingListSlot } from "../../waiting-list/offer-engine.ts";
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
  /** Replaces the booking's allergens; [] clears them, undefined keeps them. */
  allergenIds?: number[];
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

      // Every table row repeats the booking's allergens: keep each one once.
      const originalAllergens = [
        ...new Map(
          (
            await findReservationAllergens(
              tx,
              originalRows.map((row) => row.id),
            )
          ).map(({ id, name }) => [id, { id, name }]),
        ).values(),
      ];

      const originalTables = await tx
        .select({ code: tablesTable.code })
        .from(tablesTable)
        .where(
          inArray(
            tablesTable.id,
            originalRows.map((row) => row.tableId),
          ),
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

      await reconcileWaitingListSlot(tx, slotId, now);

      const waitingRequest = await findWaitingListRequest(
        tx, ownerId, slotId,
      );

      if (waitingRequest) {
        const message = waitingRequest.status === "OFFERED"
          ? (isStaff
            ? "This hiker already has a pending waiting list offer for this time slot"
            : "You already have a waiting list offer for this time slot. Accept it in My bookings")
          : (isStaff
            ? "This hiker already has a waiting list request for this time slot"
            : "You already have a waiting list request for this time slot");

        throw new BookingError(409, message);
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
      const holds = await loadActiveOfferHolds(tx, [slotId], now);
      const freeTables = calculateFreeTables(configuredTables, [
        ...activeReservations.filter(
          (reservation) =>
            slotId !== selected.slotId || !originalIds.has(reservation.id),
        ),
        ...holds,
      ]);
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

      let allergens = originalAllergens;
      if (input.allergenIds !== undefined) {
        const allergenIds = [...new Set(input.allergenIds)];
        allergens =
          allergenIds.length > 0
            ? await AllergenRepository.findByIds(allergenIds, tx)
            : [];
        if (allergens.length !== allergenIds.length) {
          throw new BookingError(400, "One or more allergen IDs are invalid");
        }
        allergens.sort((a, b) => a.id - b.id);
      }

      // Preserve the ID used in the PATCH URL, and reuse other IDs if possible.
      const orderedRows = [
        selected,
        ...originalRows
          .filter((row) => row.id !== selected.id)
          .sort((a, b) => a.id - b.id),
      ];

      const bookingRowIds: number[] = [];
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
          bookingRowIds.push(orderedRows[index].id);
        } else {
          const [inserted] = await tx
            .insert(reservationsTable)
            .values({
              userId: ownerId,
              slotId,
              tableId: assignment.tableId,
              partySize: assignment.seats,
              createdAt: originalCreatedAt,
              status: "PLACED",
              description,
            })
            .returning({ id: reservationsTable.id });
          bookingRowIds.push(inserted.id);
        }
      }

      for (const staleRow of orderedRows.slice(allocation.length)) {
        await tx
          .delete(reservationsTable)
          .where(eq(reservationsTable.id, staleRow.id));
      }

      // Keep the same allergens on every table row, including new ones.
      await tx
        .delete(reservationAllergensTable)
        .where(inArray(reservationAllergensTable.reservationId, bookingRowIds));
      if (allergens.length > 0) {
        await tx.insert(reservationAllergensTable).values(
          bookingRowIds.flatMap((reservationId) =>
            allergens.map(({ id }) => ({ reservationId, allergenId: id })),
          ),
        );
      }

      // Moving a booking or reducing its party can release seats.
      await reconcileWaitingListSlot(tx, selected.slotId, new Date());

      const allergensChanged =
        allergens.length !== originalAllergens.length ||
        allergens.some(({ id }) => !originalAllergens.some((a) => a.id === id));

      const hasChanges =
        slotId !== selected.slotId ||
        partySize !==
          originalRows.reduce((sum, row) => sum + row.partySize, 0) ||
        description !== selected.description ||
        allergensChanged;

      const booking: BookingListItem = {
        bookingId,
        status: "PLACED",
        partySize,
        description,
        allergens,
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

      const changes = describeBookingChanges(
        {
          date: originalSlot.date,
          from: originalSlot.from,
          to: originalSlot.to,
          partySize: originalRows.reduce((sum, row) => sum + row.partySize, 0),
          tableCodes: originalTables.map((table) => table.code),
          description: selected.description,
          allergens: originalAllergens.map((allergen) => allergen.name),
        },
        {
          date: slot.date,
          from: slot.from,
          to: slot.to,
          partySize,
          tableCodes: allocation.map((assignment) => assignment.code),
          description,
          allergens: allergens.map((allergen) => allergen.name),
        },
      );

      return {
        hasChanges,
        changes,
        slot: { date: slot.date, from: slot.from, to: slot.to },
        allergens: allergens.map((allergen) => allergen.name),
        booking,
      };
    },
    { behavior: "immediate" },
  );
}
