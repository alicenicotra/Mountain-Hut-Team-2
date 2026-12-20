import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import { db } from "#src/db/database";
import {
  hikesTable,
  overdueNotificationsTable,
  overdueResolutionsTable,
  scheduledNotificationsTable,
} from "#src/db/schema";
import { sendHikerReturnedEmail } from "#src/notifications/hiker-returned-email";

/**
 * MH-22: a hiker marks their hike as completed.
 * Completing it before the planned departure means the hike was cancelled
 * (course clarification of 25 Nov 2026), so no extra column is needed.
 */
export type HikeOutcome = "COMPLETED" | "CANCELLED";

type HikeRow = typeof hikesTable.$inferSelect;

export function hikeOutcome(
  hike: Pick<HikeRow, "departureAt" | "completedAt">,
): HikeOutcome | null {
  if (hike.completedAt === null) return null;
  // Both are UTC ISO 8601 instants, so comparing the strings compares the times
  return hike.completedAt < hike.departureAt ? "CANCELLED" : "COMPLETED";
}

export function withOutcome<
  T extends Pick<HikeRow, "departureAt" | "completedAt">,
>(hike: T) {
  return { ...hike, outcome: hikeOutcome(hike) };
}

export type CompleteHikeResult =
  | { status: "completed"; hike: HikeRow & { outcome: HikeOutcome | null } }
  // Missing, or owned by another hiker: the route answers 404 in both cases
  | { status: "not-found" }
  | { status: "already-completed" };

/** Only the authenticated user's id may be used; never trust a client userId. */
export async function completeHike(
  hikeId: number,
  userId: number,
  now: Date = new Date(),
): Promise<CompleteHikeResult> {
  const completedAt = now.toISOString();
  // Together, so that a completed hike never keeps alerts to send and,
  // when an overdue alert was sent, staff get a single "hiker returned" notice
  const [updatedRows, , insertedResolutions] = await db.batch([
    db
      .update(hikesTable)
      .set({ completedAt })
      .where(and(
        eq(hikesTable.id, hikeId),
        eq(hikesTable.userId, userId),
        isNull(hikesTable.completedAt),
      ))
      .returning(),
    // MH-202: no more overdue alerts, only for the owner of the hike
    db
      .update(scheduledNotificationsTable)
      .set({ status: "CANCELLED" })
      .where(and(
        eq(scheduledNotificationsTable.status, "PENDING"),
        inArray(
          scheduledNotificationsTable.hikeId,
          db
            .select({ id: hikesTable.id })
            .from(hikesTable)
            .where(and(
              eq(hikesTable.id, hikeId),
              eq(hikesTable.userId, userId),
            )),
        ),
      )),
    // MH-24: only a hike that already alerted the staff has an overdue alert
    db
      .insert(overdueResolutionsTable)
      .select(
        db
          .select({
            hikeId: hikesTable.id,
            resolvedAt: sql<string>`${completedAt}`.as("resolved_at"),
          })
          .from(hikesTable)
          .where(and(
            eq(hikesTable.id, hikeId),
            eq(hikesTable.userId, userId),
            eq(hikesTable.completedAt, completedAt),
            exists(
              db
                .select({ id: overdueNotificationsTable.id })
                .from(overdueNotificationsTable)
                .where(eq(overdueNotificationsTable.hikeId, hikeId)),
            ),
          )),
      )
      .onConflictDoNothing()
      .returning({ id: overdueResolutionsTable.id }),
  ]);

  const updated = updatedRows[0];
  if (updated) {
    if (insertedResolutions.length > 0) {
      // The safe arrival is already saved: a failed email must not undo it
      try {
        await sendHikerReturnedEmail(hikeId, completedAt);
      } catch (error) {
        console.error(
          `Failed to send hiker returned email for hike ${hikeId}`,
          error,
        );
      }
    }
    return { status: "completed", hike: withOutcome(updated) };
  }

  const [hike] = await db
    .select({ userId: hikesTable.userId })
    .from(hikesTable)
    .where(eq(hikesTable.id, hikeId))
    .limit(1);
  if (!hike || hike.userId !== userId) return { status: "not-found" };
  return { status: "already-completed" };
}
