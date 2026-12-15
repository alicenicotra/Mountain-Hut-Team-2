import { and, desc, eq } from "drizzle-orm";

import { db } from "#src/db/database";
import {
  reservationNotificationsTable,
  reservationsTable,
  tablesTable,
  timeSlotTable,
} from "#src/db/schema";

export class ReservationNotificationRepository {
  /**
   * Lists reservation change/cancellation notifications for a hiker, newest first.
   */
  static async listForHiker(
    userId: number,
    options: { unreadOnly?: boolean } = {},
  ) {
    const conditions = [eq(reservationNotificationsTable.userId, userId)];
    if (options.unreadOnly) {
      conditions.push(eq(reservationNotificationsTable.read, false));
    }

    const rows = await db
      .select({
        id: reservationNotificationsTable.id,
        reservationId: reservationNotificationsTable.reservationId,
        type: reservationNotificationsTable.type,
        changes: reservationNotificationsTable.changes,
        reason: reservationNotificationsTable.reason,
        read: reservationNotificationsTable.read,
        createdAt: reservationNotificationsTable.createdAt,
        slotDate: timeSlotTable.date,
        slotFrom: timeSlotTable.from,
        slotTo: timeSlotTable.to,
        tableCode: tablesTable.code,
        partySize: reservationsTable.partySize,
        reservationStatus: reservationsTable.status,
      })
      .from(reservationNotificationsTable)
      .innerJoin(
        reservationsTable,
        eq(reservationNotificationsTable.reservationId, reservationsTable.id),
      )
      .innerJoin(timeSlotTable, eq(reservationsTable.slotId, timeSlotTable.id))
      .innerJoin(tablesTable, eq(reservationsTable.tableId, tablesTable.id))
      .where(and(...conditions))
      .orderBy(
        desc(reservationNotificationsTable.createdAt),
        desc(reservationNotificationsTable.id),
      );

    return rows.map((row) => ({
      id: row.id,
      reservationId: row.reservationId,
      type: row.type,
      changes: row.changes,
      reason: row.reason,
      read: row.read,
      createdAt: row.createdAt,
      reservation: {
        id: row.reservationId,
        date: row.slotDate,
        from: row.slotFrom,
        to: row.slotTo,
        tableCode: row.tableCode,
        partySize: row.partySize,
        status: row.reservationStatus,
      },
    }));
  }

  /**
   * Marks a single notification owned by the hiker as read.
   * Returns false if it does not exist or belongs to another user.
   */
  static async markAsRead(id: number, userId: number): Promise<boolean> {
    const updated = await db
      .update(reservationNotificationsTable)
      .set({ read: true })
      .where(
        and(
          eq(reservationNotificationsTable.id, id),
          eq(reservationNotificationsTable.userId, userId),
        ),
      )
      .returning({ id: reservationNotificationsTable.id });

    return updated.length > 0;
  }
}
