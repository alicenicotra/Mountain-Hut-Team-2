import { hikerContact, hikerContactProjection } from "./hiker-contact.ts";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "#src/db/database";
import {
  hikesTable,
  overdueNotificationsTable,
  usersTable,
} from "#src/db/schema";

export interface UnreadOverdueNotification {
  id: number;
  hikeId: number;
  sequenceNumber: number;
  createdAt: string;
  hike: {
    id: number;
    destination: string;
    expectedReturnAt: string;
    emergencyContactPhone: string | null;
    hiker: {
      name: string;
      surname: string | null;
      phoneNumber: string | null;
    };
  };
}

export class OverdueNotificationRepository {
  /**
   * Returns all unread overdue notifications for hikes that have not been
   * completed or cancelled yet, newest first.
   */
  static async listUnread(): Promise<UnreadOverdueNotification[]> {
    const rows = await db
      .select({
        id: overdueNotificationsTable.id,
        hikeId: overdueNotificationsTable.hikeId,
        sequenceNumber: overdueNotificationsTable.sequenceNumber,
        createdAt: overdueNotificationsTable.createdAt,
        destination: hikesTable.destination,
        expectedReturnAt: hikesTable.expectedReturnAt,
        emergencyContactPhone: hikesTable.emergencyContactPhone,
        ...hikerContactProjection,
      })
      .from(overdueNotificationsTable)
      .innerJoin(
        hikesTable,
        eq(overdueNotificationsTable.hikeId, hikesTable.id),
      )
      .innerJoin(usersTable, eq(hikesTable.userId, usersTable.id))
      .where(
        and(
          eq(overdueNotificationsTable.read, false),
          isNull(hikesTable.completedAt),
        ),
      )
      .orderBy(
        desc(overdueNotificationsTable.createdAt),
        desc(overdueNotificationsTable.id),
      );

    return rows.map((row) => ({
      id: row.id,
      hikeId: row.hikeId,
      sequenceNumber: row.sequenceNumber,
      createdAt: row.createdAt,
      hike: {
        id: row.hikeId,
        destination: row.destination,
        expectedReturnAt: row.expectedReturnAt,
        emergencyContactPhone: row.emergencyContactPhone,
        hiker: hikerContact(row),
      },
    }));
  }

  /**
   * Marks an overdue notification as read.
   * Returns true if the notification exists, false otherwise.
   */
  static async markAsRead(id: number): Promise<boolean> {
    const updated = await db
      .update(overdueNotificationsTable)
      .set({ read: true })
      .where(eq(overdueNotificationsTable.id, id))
      .returning({ id: overdueNotificationsTable.id });

    return updated.length > 0;
  }
}
