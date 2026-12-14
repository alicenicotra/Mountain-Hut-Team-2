import { requireOwnedPlacedBooking } from "./booking-guards.ts";
import { getReservationAllergenNames } from "../repositories/booking-repository.ts";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/database.ts";
import {
  reservationsTable,
  timeSlotTable,
} from "../../db/schema.ts";
import { BookingError } from "./booking.ts";
import { reconcileWaitingListSlot } from "../../waiting-list/offer-engine.ts";

export interface CancelBookingInput {
  bookingId: number;
  /** Trusted user ID supplied by the authenticated HTTP session. */
  userId: number;
}

export interface CancelBookingResult {
  id: number;
  status: "CANCELED";
}

/**
 * Cancels a booking atomically, updating all associated table reservation rows
 * to status "CANCELED".
 *
 * Enforces:
 * - Only registered HIKERs can cancel bookings.
 * - Only the owner of the booking can cancel it (404 otherwise to prevent enumeration).
 * - Only PLACED bookings can be canceled (409 if already CANCELED or FULFILLED).
 * - Hikers can cancel PLACED bookings at any time.
 */
export async function cancelBooking(
  input: CancelBookingInput,
): Promise<CancelBookingResult> {
  const { cancellation } = await cancelBookingWithDetails(input);
  return cancellation;
}

export async function cancelBookingWithDetails(input: CancelBookingInput) {
  const { bookingId, userId } = input;

  return db.transaction(async (tx) => {
    const selected = await requireOwnedPlacedBooking(
      tx, userId, bookingId, "cancel",
    );

    const bookingCondition = and(
      eq(reservationsTable.userId, userId),
      eq(reservationsTable.slotId, selected.slotId),
      eq(reservationsTable.createdAt, selected.createdAt),
      eq(reservationsTable.status, "PLACED"),
    );
    const bookingRows = await tx
      .select()
      .from(reservationsTable)
      .where(
        bookingCondition,
      );
    const [slot] = await tx
      .select({
        date: timeSlotTable.date,
        from: timeSlotTable.from,
        to: timeSlotTable.to,
      })
      .from(timeSlotTable)
      .where(eq(timeSlotTable.id, selected.slotId))
      .limit(1);
    if (!slot) throw new BookingError(404, "Time slot not found");

    const allergens = await getReservationAllergenNames(tx, bookingRows.map((row) => row.id));

    // A booking may span multiple rows across tables.
    // In list-bookings and change-booking, rows belonging to the same logical booking
    // share userId, slotId, createdAt, and status "PLACED".
    await tx
      .update(reservationsTable)
      .set({ status: "CANCELED" })
      .where(
        bookingCondition,
      );

    await reconcileWaitingListSlot(tx, selected.slotId);

    return {
      cancellation: {
        id: bookingId,
        status: "CANCELED" as const,
      },
      slot,
      partySize: bookingRows.reduce((sum, row) => sum + row.partySize, 0),
      description: selected.description,
      allergens,
    };
  }, { behavior: "immediate" });
}
