import { appendToGroup } from "#src/shared/collections";
import { and, asc, eq, inArray, lte } from "drizzle-orm";

import { db } from "#src/db/database";
import {
  hikesTable,
  overdueNotificationsTable,
  scheduledNotificationsTable,
} from "#src/db/schema";
import { sendOverdueHikeEmail } from "#src/notifications/overdue-hike-email";

/**
 * MH-202: sends the overdue alerts of story MH-24.
 * The jobs are created with the hike (MH-198), the email is MH-203.
 *
 * - A completed or cancelled hike sends nothing: its jobs become CANCELLED.
 * - If more jobs of a hike are due (the server was down), only the latest is
 *   sent (course issue #52): the earlier ones become CANCELLED.
 * - An alert is a record for the in-app pop-up (read by MH-204) and an email.
 *   The record comes first: staff see the alert even when the email fails.
 * - SENT means that both are done. If the email fails, the job stays PENDING and
 *   is tried again after RETRY_DELAY_MS.
 */
export const CHECK_INTERVAL_MS = 60 * 1000;
// Not at every check, so that a mail server in trouble is not flooded. A retry
// skips the wardens who already received the email (MH-203)
export const RETRY_DELAY_MS = 10 * 60 * 1000;

type Job = typeof scheduledNotificationsTable.$inferSelect;

export interface OverdueSchedulerLog {
  info(details: object, message: string): void;
  error(details: object, message: string): void;
}

export interface OverdueSchedulerOptions {
  log: OverdueSchedulerLog;
  sendEmail?: (hikeId: number, sequenceNumber: number) => Promise<void>;
  now?: () => Date;
}

// The message only: an SMTP error can contain the addresses of the recipients
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createOverdueScheduler({
  log,
  sendEmail = sendOverdueHikeEmail,
  now = () => new Date(),
}: OverdueSchedulerOptions) {
  // Job id -> when a failed job can be tried again. Lost at restart: the job is
  // then tried immediately
  const retryAt = new Map<number, number>();
  let timer: NodeJS.Timeout | undefined;
  let currentCheck: Promise<void> | undefined;
  let stopped = false;

  async function findDueJobs(): Promise<Map<number, Job[]>> {
    const jobs = await db
      .select()
      .from(scheduledNotificationsTable)
      .where(
        and(
          eq(scheduledNotificationsTable.status, "PENDING"),
          // Both are UTC ISO 8601 instants, so comparing the strings compares the times
          lte(scheduledNotificationsTable.fireAt, now().toISOString()),
        ),
      )
      .orderBy(asc(scheduledNotificationsTable.sequenceNumber));

    const byHike = new Map<number, Job[]>();
    for (const job of jobs) {
      appendToGroup(byHike, job.hikeId, job);
    }
    return byHike;
  }

  async function handleHike(hikeId: number, dueJobs: Job[]): Promise<void> {
    // Read here and not with the jobs: sending the emails of the other hikes
    // takes time, and meanwhile this hiker may have confirmed the arrival
    const [hike] = await db
      .select({ completedAt: hikesTable.completedAt })
      .from(hikesTable)
      .where(eq(hikesTable.id, hikeId))
      .limit(1);

    if (!hike || hike.completedAt !== null) {
      // Also the jobs of the next hours
      await db
        .update(scheduledNotificationsTable)
        .set({ status: "CANCELLED" })
        .where(
          and(
            eq(scheduledNotificationsTable.hikeId, hikeId),
            eq(scheduledNotificationsTable.status, "PENDING"),
          ),
        );
      for (const job of dueJobs) retryAt.delete(job.id);
      return;
    }

    const latest = dueJobs[dueJobs.length - 1];
    const missed = dueJobs.slice(0, -1);
    if (missed.length > 0) {
      const ids = missed.map((job) => job.id);
      await db
        .update(scheduledNotificationsTable)
        .set({ status: "CANCELLED" })
        .where(inArray(scheduledNotificationsTable.id, ids));
      for (const id of ids) retryAt.delete(id);
    }

    if ((retryAt.get(latest.id) ?? 0) > now().getTime()) return;

    await db
      .insert(overdueNotificationsTable)
      .values({
        hikeId,
        sequenceNumber: latest.sequenceNumber,
        createdAt: now().toISOString(),
      })
      .onConflictDoNothing();

    try {
      await sendEmail(hikeId, latest.sequenceNumber);
      await db
        .update(scheduledNotificationsTable)
        .set({ status: "SENT" })
        .where(eq(scheduledNotificationsTable.id, latest.id));
      retryAt.delete(latest.id);
      log.info(
        { hikeId, sequenceNumber: latest.sequenceNumber },
        "Overdue hike alert sent",
      );
    } catch (error) {
      // Counted from the end of the attempt, which can be slow
      retryAt.set(latest.id, now().getTime() + RETRY_DELAY_MS);
      throw error;
    }
  }

  async function check(): Promise<void> {
    for (const [hikeId, dueJobs] of await findDueJobs()) {
      if (stopped) return;
      try {
        await handleHike(hikeId, dueJobs);
      } catch (error) {
        // The other hikes must still be alerted
        log.error(
          { hikeId, reason: errorMessage(error) },
          "Overdue hike alert failed",
        );
      }
    }
  }

  /** Runs a check, or joins the one already running: they never overlap. */
  function runOnce(): Promise<void> {
    currentCheck ??= check()
      .catch((error: unknown) => {
        log.error({ reason: errorMessage(error) }, "Overdue hikes check failed");
      })
      .finally(() => {
        currentCheck = undefined;
      });
    return currentCheck;
  }

  return {
    runOnce,

    /** Checks now, then every CHECK_INTERVAL_MS. */
    start(): void {
      if (timer) return;
      stopped = false;
      void runOnce();
      timer = setInterval(() => void runOnce(), CHECK_INTERVAL_MS);
    },

    /** No new checks or emails; waits for the email being sent. */
    async stop(): Promise<void> {
      stopped = true;
      clearInterval(timer);
      timer = undefined;
      await currentCheck;
    },
  };
}
