import { hikerContact, hikerContactProjection } from "./hiker-contact.ts";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "#src/db/database";
import {
  hikesTable,
  overdueNotificationsTable,
  overdueResolutionsTable,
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

export interface UnreadOverdueResolution {
  id: number;
  hikeId: number;
  resolvedAt: string;
  hike: {
    id: number;
    destination: string;
    expectedReturnAt: string;
    completedAt: string;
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

  /**
   * Returns unread "hiker returned safely" notices for hikes whose overdue
   * emergency was solved, newest first.
   */
  static async listUnreadResolved(): Promise<UnreadOverdueResolution[]> {
    const rows = await db
      .select({
        id: overdueResolutionsTable.id,
        hikeId: overdueResolutionsTable.hikeId,
        resolvedAt: overdueResolutionsTable.resolvedAt,
        destination: hikesTable.destination,
        expectedReturnAt: hikesTable.expectedReturnAt,
        completedAt: hikesTable.completedAt,
        emergencyContactPhone: hikesTable.emergencyContactPhone,
        ...hikerContactProjection,
      })
      .from(overdueResolutionsTable)
      .innerJoin(hikesTable, eq(overdueResolutionsTable.hikeId, hikesTable.id))
      .innerJoin(usersTable, eq(hikesTable.userId, usersTable.id))
      .where(eq(overdueResolutionsTable.read, false))
      .orderBy(
        desc(overdueResolutionsTable.resolvedAt),
        desc(overdueResolutionsTable.id),
      );

    return rows.flatMap((row) =>
      row.completedAt === null
        ? []
        : [{
            id: row.id,
            hikeId: row.hikeId,
            resolvedAt: row.resolvedAt,
            hike: {
              id: row.hikeId,
              destination: row.destination,
              expectedReturnAt: row.expectedReturnAt,
              completedAt: row.completedAt,
              emergencyContactPhone: row.emergencyContactPhone,
              hiker: hikerContact(row),
            },
          }],
    );
  }

  static async markResolutionAsRead(id: number): Promise<boolean> {
    const updated = await db
      .update(overdueResolutionsTable)
      .set({ read: true })
      .where(eq(overdueResolutionsTable.id, id))
      .returning({ id: overdueResolutionsTable.id });

    return updated.length > 0;
  }
}
