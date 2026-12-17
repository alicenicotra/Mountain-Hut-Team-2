import { AllergenRepository } from "#src/menus/allergens/allergen-repository";
import { AppError } from "#src/shared/errors";
import { findBookingUser, findBookingSlot, findActiveBooking, reservationSeatProjection } from "../repositories/booking-repository.ts";
import { db } from "../../db/database.ts";
import {
  reservationsTable,
  reservationAllergensTable,
} from "../../db/schema.ts";
import { allocateTables } from "../rules/allocation.ts";
import { findWaitingListRequest, loadWaitingListFreeTables } from "../../waiting-list/waiting-list-capacity.ts";
import { reconcileWaitingListSlot } from "../../waiting-list/offer-engine.ts";
import { hutSlotStartMs, isSlotBookable } from "../rules/booking-rules.ts";

export interface CreateBookingInput {
  /** Trusted user ID, supplied by the authenticated HTTP route. */
  userId: number;
  slotId: number;
  partySize: number;
  /** Trusted option set only by the authenticated staff route. */
  allowStaffLateBooking?: boolean;
  description?: string | null;
  allergenIds?: number[];
}

export class BookingError extends AppError<400 | 403 | 404 | 409> {}

export async function createBooking(input: CreateBookingInput) {
  const { userId, slotId, partySize, allowStaffLateBooking = false } = input;

  // Ensure the read/check/write sequence is contained in one transaction.
  return db.transaction(
    async (tx) => {
      const user = await findBookingUser(tx, userId);
      if (!user) throw new BookingError(404, "User not found");

      const allowedTypes = ["HIKER", "TEMPORARY", "THROWAWAY"];
      if (!allowedTypes.includes(user.type)) {
        throw new BookingError(403, `${user.type}s can't book tables.`);
      }

      const slot = await findBookingSlot(tx, slotId);
      if (!slot) throw new BookingError(404, "Time slot not found");

      // MH-01: hikers retain the two-hour cutoff; authenticated staff can book
      // until the start of the slot, using the hut-local Europe/Rome clock.
      if (allowStaffLateBooking) {
        if (Date.now() >= hutSlotStartMs(slot.date, slot.from)) {
          throw new BookingError(409, "Time slot has already started");
        }
      } else if (!isSlotBookable(slot.date, slot.from)) {
        throw new BookingError(
          409,
          "Booking deadline has passed (2 hours before the slot)",
        );
      }

      // MH-01: one active booking per hiker for each slot on a given date.
      const existingBooking = await findActiveBooking(tx, userId, slotId);
      if (existingBooking) {
        throw new BookingError(
          409,
          "You already have a booking for this time slot",
        );
      }

      const rawAllergenIds = input.allergenIds ?? [];
      const uniqueAllergenIds = Array.from(new Set(rawAllergenIds));
      let matchingAllergens: Array<{ id: number; name: string }> = [];

      if (uniqueAllergenIds.length > 0) {
        matchingAllergens = await AllergenRepository.findByIds(uniqueAllergenIds, tx);

        if (matchingAllergens.length !== uniqueAllergenIds.length) {
          throw new BookingError(400, "One or more allergen IDs are invalid");
        }
      }

      const now = new Date();
      await reconcileWaitingListSlot(tx, slotId, now);
      const waitingRequest = await findWaitingListRequest(tx, userId, slotId);
      if (waitingRequest) {
        const message = waitingRequest.status === "OFFERED"
          ? (allowStaffLateBooking
            ? "This hiker already has a pending waiting list offer for this time slot"
            : "You already have a waiting list offer for this time slot. Accept it in My bookings")
          : (allowStaffLateBooking
            ? "This hiker already has a waiting list request for this time slot"
            : "You already have a waiting list request for this time slot");
        throw new BookingError(409, message);
      }
      const freeTables = await loadWaitingListFreeTables(tx, slotId, now);

      const allocation = allocateTables(freeTables, partySize);
      if (!allocation) {
        throw new BookingError(
          409,
          "Not enough available seats for this time slot",
        );
      }

      const description = input.description?.trim()
        ? input.description.trim()
        : null;

      const created = await tx
        .insert(reservationsTable)
        .values(
          allocation.map((assignment) => ({
            userId,
            slotId,
            tableId: assignment.tableId,
            partySize: assignment.seats,
            status: "PLACED" as const,
            description,
          })),
        )
        .returning(reservationSeatProjection);

      if (uniqueAllergenIds.length > 0) {
        const allergenRows = created.flatMap((reservation) =>
          uniqueAllergenIds.map((allergenId) => ({
            reservationId: reservation.id,
            allergenId,
          })),
        );
        await tx.insert(reservationAllergensTable).values(allergenRows);
      }

      return {
        status: "PLACED" as const,
        userId,
        slotId,
        date: slot.date,
        from: slot.from,
        to: slot.to,
        partySize,
        description,
        allergenIds: uniqueAllergenIds,
        allergens: matchingAllergens,
        reservations: created.map((reservation) => ({
          reservationId: reservation.id,
          tableId: reservation.tableId,
          seats: reservation.seats,
        })),
      };
    },
    { behavior: "immediate" },
  );
}
