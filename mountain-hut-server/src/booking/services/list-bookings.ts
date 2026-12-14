import { appendToGroup } from "#src/shared/collections";
import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";

import { db } from "#src/db/database";
import {
  allergensTable,
  reservationAllergensTable,
  reservationsTable,
  tablesTable,
  timeSlotTable,
  usersTable,
  type ReservationStatusType,
} from "#src/db/schema";

export interface BookingListItem {
  bookingId: number;
  status: ReservationStatusType;
  partySize: number;
  description: string | null;
  date: string;
  slot: {
    id: number;
    from: string;
    to: string;
  };
  hiker: {
    id: number;
    name: string;
    surname: string | null;
    phoneNumber: string | null;
    email: string | null;
  };
  tables: Array<{
    id: number;
    code: string;
    seats: number;
  }>;
}

/** One logical booking may span several reservation rows (one per table). */
export async function listBookingsForUser(userId: number) {
  const rows = await db
    .select({
      reservationId: reservationsTable.id,
      slotId: reservationsTable.slotId,
      tableId: reservationsTable.tableId,
      seats: reservationsTable.partySize,
      status: reservationsTable.status,
      description: reservationsTable.description,
      createdAt: reservationsTable.createdAt,
      date: timeSlotTable.date,
      from: timeSlotTable.from,
      to: timeSlotTable.to,
    })
    .from(reservationsTable)
    .innerJoin(timeSlotTable, eq(reservationsTable.slotId, timeSlotTable.id))
    .where(eq(reservationsTable.userId, userId))
    .orderBy(
      desc(timeSlotTable.date),
      desc(timeSlotTable.from),
      asc(reservationsTable.id),
    );

  const reservationIds = rows.map((r) => r.reservationId);
  const allergensByReservation = new Map<
    number,
    Array<{ id: number; name: string }>
  >();
  if (reservationIds.length > 0) {
    const allergenRows = await db
      .select({
        reservationId: reservationAllergensTable.reservationId,
        allergenId: allergensTable.id,
        name: allergensTable.name,
      })
      .from(reservationAllergensTable)
      .innerJoin(
        allergensTable,
        eq(reservationAllergensTable.allergenId, allergensTable.id),
      )
      .where(inArray(reservationAllergensTable.reservationId, reservationIds))
      .orderBy(asc(allergensTable.id));

    for (const a of allergenRows) {
      appendToGroup(allergensByReservation, a.reservationId, {
        id: a.allergenId,
        name: a.name,
      });
    }
  }

  const bookings = new Map<
    string,
    {
      id: number;
      date: string;
      slotId: number;
      from: string;
      to: string;
      partySize: number;
      status: (typeof rows)[number]["status"];
      description: string | null;
      allergens: Array<{ id: number; name: string }>;
      createdAt: string;
      reservations: Array<{
        reservationId: number;
        tableId: number;
        seats: number;
      }>;
    }
  >();

  // Matches the grouping used by changeBooking for a hiker/slot; the
  // creation timestamp also distinguishes older canceled bookings.
  for (const row of rows) {
    const key = `${row.slotId}:${row.status}:${row.createdAt}`;
    let booking = bookings.get(key);
    if (!booking) {
      booking = {
        id: row.reservationId,
        date: row.date,
        slotId: row.slotId,
        from: row.from,
        to: row.to,
        partySize: 0,
        status: row.status,
        description: row.description ?? null,
        allergens: [],
        createdAt: row.createdAt,
        reservations: [],
      };
      bookings.set(key, booking);
    }
    booking.partySize += row.seats;
    booking.reservations.push({
      reservationId: row.reservationId,
      tableId: row.tableId,
      seats: row.seats,
    });
    const resAllergens = allergensByReservation.get(row.reservationId) ?? [];
    for (const allergen of resAllergens) {
      if (!booking.allergens.some((a) => a.id === allergen.id)) {
        booking.allergens.push(allergen);
      }
    }
  }
  return Array.from(bookings.values());
}

/**
 * List all bookings in an inclusive hut-local date range, sorted by date then
 * slot start time. Returns an empty array if no bookings match.
 */
export async function listBookingsInRange(
  from: string,
  to: string,
): Promise<BookingListItem[]> {
  const rows = await db
    .select({
      reservationId: reservationsTable.id,
      userId: reservationsTable.userId,
      slotId: reservationsTable.slotId,
      tableId: reservationsTable.tableId,
      tableCode: tablesTable.code,
      seats: reservationsTable.partySize,
      status: reservationsTable.status,
      description: reservationsTable.description,
      createdAt: reservationsTable.createdAt,
      date: timeSlotTable.date,
      from: timeSlotTable.from,
      to: timeSlotTable.to,
      hikerName: usersTable.name,
      hikerSurname: usersTable.surname,
      hikerPhoneNumber: usersTable.phoneNumber,
      hikerEmail: usersTable.email,
    })
    .from(reservationsTable)
    .innerJoin(timeSlotTable, eq(reservationsTable.slotId, timeSlotTable.id))
    .innerJoin(usersTable, eq(reservationsTable.userId, usersTable.id))
    .innerJoin(tablesTable, eq(reservationsTable.tableId, tablesTable.id))
    .where(and(gte(timeSlotTable.date, from), lte(timeSlotTable.date, to)))
    .orderBy(
      asc(timeSlotTable.date),
      asc(timeSlotTable.from),
      asc(reservationsTable.id),
    );

  const bookings = new Map<string, BookingListItem>();

  for (const row of rows) {
    const key = `${row.userId}:${row.slotId}:${row.status}:${row.createdAt}`;
    let booking = bookings.get(key);
    if (!booking) {
      booking = {
        bookingId: row.reservationId,
        status: row.status,
        partySize: 0,
        description: row.description ?? null,
        date: row.date,
        slot: {
          id: row.slotId,
          from: row.from,
          to: row.to,
        },
        hiker: {
          id: row.userId,
          name: row.hikerName,
          surname: row.hikerSurname ?? null,
          phoneNumber: row.hikerPhoneNumber ?? null,
          email: row.hikerEmail ?? null,
        },
        tables: [],
      };
      bookings.set(key, booking);
    }

    booking.partySize += row.seats;
    if (row.status !== "CANCELED") {
      booking.tables.push({
        id: row.tableId,
        code: row.tableCode,
        seats: row.seats,
      });
    }
  }

  return Array.from(bookings.values());
}
