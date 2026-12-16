import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { DbExecutor } from "../../db/types.ts";
import {
  allergensTable, reservationAllergensTable, reservationsTable,
  tableAvailabilityTable, tablesTable, timeSlotTable, usersTable,
} from "../../db/schema.ts";

export function nonCanceledReservation() {
  return ne(reservationsTable.status, "CANCELED");
}

export function loadConfiguredTables(tx: DbExecutor, slotId: number) {
  return tx.select({ tableId: tablesTable.id, code: tablesTable.code, seats: tablesTable.seats })
    .from(tableAvailabilityTable)
    .innerJoin(tablesTable, eq(tableAvailabilityTable.tableId, tablesTable.id))
    .where(eq(tableAvailabilityTable.slotId, slotId));
}

export async function findBookingUser(tx: DbExecutor, userId: number) {
  const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return user;
}

export async function findBookingSlot(tx: DbExecutor, slotId: number) {
  const [slot] = await tx.select().from(timeSlotTable).where(eq(timeSlotTable.id, slotId)).limit(1);
  return slot;
}

export async function findReservation(tx: DbExecutor, bookingId: number) {
  const [reservation] = await tx.select().from(reservationsTable)
    .where(eq(reservationsTable.id, bookingId)).limit(1);
  return reservation;
}

export async function findActiveBooking(tx: DbExecutor, userId: number, slotId: number) {
  const [booking] = await tx.select({ id: reservationsTable.id }).from(reservationsTable)
    .where(and(eq(reservationsTable.userId, userId), eq(reservationsTable.slotId, slotId),
      nonCanceledReservation())).limit(1);
  return booking;
}

/** One row per reservation/allergen pair, sorted by allergen ID. */
export async function findReservationAllergens(tx: DbExecutor, ids: number[]) {
  if (ids.length === 0) return [];
  return tx.select({
    reservationId: reservationAllergensTable.reservationId,
    id: allergensTable.id,
    name: allergensTable.name,
  })
    .from(reservationAllergensTable)
    .innerJoin(allergensTable, eq(reservationAllergensTable.allergenId, allergensTable.id))
    .where(inArray(reservationAllergensTable.reservationId, ids))
    .orderBy(asc(allergensTable.id));
}

export async function getReservationAllergenNames(tx: DbExecutor, ids: number[]) {
  const rows = await tx.select({ name: allergensTable.name }).from(reservationAllergensTable)
    .innerJoin(allergensTable, eq(reservationAllergensTable.allergenId, allergensTable.id))
    .where(inArray(reservationAllergensTable.reservationId, ids));
  return [...new Set(rows.map((row) => row.name))];
}

export const reservationSeatProjection = {
  id: reservationsTable.id, tableId: reservationsTable.tableId, seats: reservationsTable.partySize,
};
