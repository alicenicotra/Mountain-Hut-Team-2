import { requireOwnedPlacedBooking } from "./booking-guards.ts";
import {
  findBookingUser,
  findReservation,
  findReservationAllergens,
  getReservationAllergenNames,
} from "../repositories/booking-repository.ts";
import { and, eq } from "drizzle-orm";
import {
  reservationsTable,
  timeSlotTable,
} from "../../db/schema.ts";
import { BookingError } from "./booking.ts";
import { hutSlotStartMs } from "../rules/booking-rules.ts";
import type { BookingListItem } from "../schemas/list-booking-schemas.ts";
import { withOfferTransaction } from "../../waiting-list/offer-engine.ts";
import {
  createReservationChangeNotification,
  type ReservationChangeEmailDelivery,
} from "../../notifications/reservation-change-notification.ts";

export interface CancelBookingInput {
  bookingId: number;
  /** Trusted user ID supplied by the authenticated HTTP session. */
  userId: number;
}

export interface CancelBookingResult {
  id: number;
  status: "CANCELED";
}

export interface CancelBookingByWardenInput {
  bookingId: number;
  /** Trusted WARDEN ID supplied by the authenticated HTTP session. */
  wardenId: number;
  reason?: string;
}

export interface CancelBookingByWardenResult {
  booking: BookingListItem;
  notificationEmail: ReservationChangeEmailDelivery | null;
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

  return withOfferTransaction(async (tx, reconcile) => {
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

    await reconcile(selected.slotId);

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
  });
}

/**
 * Cancels any placed booking for a WARDEN before its slot starts.
 * The returned booking uses the staff list shape, with no tables after cancellation.
 */
export async function cancelBookingByWardenWithDetails(
  input: CancelBookingByWardenInput,
): Promise<CancelBookingByWardenResult> {
  const { bookingId, wardenId, reason } = input;

  return withOfferTransaction(async (tx, reconcile) => {
    const warden = await findBookingUser(tx, wardenId);
    if (!warden) throw new BookingError(404, "User not found");
    if (warden.type !== "WARDEN") {
      throw new BookingError(403, "Only wardens can cancel bookings");
    }

    const selected = await findReservation(tx, bookingId);
    if (!selected) throw new BookingError(404, "Booking not found");
    if (selected.status !== "PLACED") {
      throw new BookingError(409, "Only placed bookings may be canceled");
    }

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
    if (Date.now() >= hutSlotStartMs(slot.date, slot.from)) {
      throw new BookingError(409, "Time slot has already started");
    }

    const bookingCondition = and(
      eq(reservationsTable.userId, selected.userId),
      eq(reservationsTable.slotId, selected.slotId),
      eq(reservationsTable.createdAt, selected.createdAt),
      eq(reservationsTable.status, "PLACED"),
    );
    const bookingRows = await tx
      .select()
      .from(reservationsTable)
      .where(bookingCondition);
    const hiker = await findBookingUser(tx, selected.userId);
    if (!hiker) throw new BookingError(404, "Hiker not found");

    const allergenRows = await findReservationAllergens(
      tx,
      bookingRows.map((row) => row.id),
    );
    const allergens = [
      ...new Map(
        allergenRows.map(({ id, name }) => [id, { id, name }]),
      ).values(),
    ];

    await tx
      .update(reservationsTable)
      .set({ status: "CANCELED" })
      .where(bookingCondition);

    await reconcile(selected.slotId);

    const notification = await createReservationChangeNotification(tx, {
      reservationId: bookingId,
      type: "CANCELLED",
      reason,
    });
    if (!notification) {
      throw new BookingError(500, "Reservation cancellation notification could not be created");
    }

    return {
      booking: {
        bookingId,
        status: "CANCELED",
        partySize: bookingRows.reduce((sum, row) => sum + row.partySize, 0),
        description: selected.description ?? null,
        allergens,
        date: slot.date,
        slot: {
          id: selected.slotId,
          from: slot.from,
          to: slot.to,
        },
        hiker: {
          id: hiker.id,
          name: hiker.name,
          surname: hiker.surname ?? null,
          phoneNumber: hiker.phoneNumber ?? null,
          email: hiker.email ?? null,
        },
        tables: [],
      },
      notificationEmail: notification.email,
    };
  });
}
