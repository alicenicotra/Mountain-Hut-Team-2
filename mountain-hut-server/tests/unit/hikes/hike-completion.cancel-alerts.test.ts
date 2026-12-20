import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@libsql/client";
import { and, asc, eq } from "drizzle-orm";

import {
  hikesTable,
  scheduledNotificationsTable,
  usersTable,
} from "#src/db/schema";
import { buildOverdueNotificationJobs } from "#src/hikes/overdue-notifications";
import { resetTestDatabase } from "../../test-database.ts";

vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return { db, __testClient: client, __testCleanup: cleanup };
});

const {
  db,
  __testClient: client,
  __testCleanup: cleanup,
} = (await import("#src/db/database")) as unknown as {
  db: (typeof import("#src/db/database"))["db"];
  __testClient: Client;
  __testCleanup: () => void;
};
const { completeHike } = await import("#src/hikes/hike-completion");

const ANNA = 1;
const BRUNO = 2;
const DEPARTURE = "2030-06-15T08:00:00.000Z";
const RETURN = "2030-06-15T16:00:00.000Z";
const PENDING = Array(5).fill("PENDING");
const CANCELLED = Array(5).fill("CANCELLED");

async function addHike(id: number, userId: number) {
  await db.insert(hikesTable).values({
    id,
    userId,
    departureAt: DEPARTURE,
    expectedReturnAt: RETURN,
    destination: "Monviso",
    routeDescription: "Via Lago Chiaretto",
    intermediatePoints: [],
  });
  await db
    .insert(scheduledNotificationsTable)
    .values(buildOverdueNotificationJobs(id, RETURN));
}

async function statuses(hikeId: number) {
  const jobs = await db
    .select({ status: scheduledNotificationsTable.status })
    .from(scheduledNotificationsTable)
    .where(eq(scheduledNotificationsTable.hikeId, hikeId))
    .orderBy(asc(scheduledNotificationsTable.sequenceNumber));
  return jobs.map((job) => job.status);
}

beforeEach(async () => {
  await resetTestDatabase(client);
  await db.insert(usersTable).values([
    {
      id: ANNA,
      email: "anna@example.com",
      passwordHash: "hash",
      name: "Anna",
      surname: "Alpine",
      type: "HIKER",
      phoneNumber: "+39000001",
    },
    {
      id: BRUNO,
      email: "bruno@example.com",
      passwordHash: "hash",
      name: "Bruno",
      surname: "Neri",
      type: "HIKER",
      phoneNumber: "+39000002",
    },
  ]);
  await addHike(10, ANNA);
  await addHike(11, ANNA);
  await addHike(12, BRUNO);
});

afterAll(async () => {
  await client.close();
  cleanup();
});

describe("MH-202 the end of a hike cancels its overdue alerts", () => {
  it("cancels them as soon as the arrival is confirmed", async () => {
    await completeHike(10, ANNA, new Date("2030-06-15T15:00:00.000Z"));

    expect(await statuses(10)).toEqual(CANCELLED);
  });

  it("cancels them also when the hike is cancelled before the departure", async () => {
    await completeHike(10, ANNA, new Date("2030-06-14T18:00:00.000Z"));

    expect(await statuses(10)).toEqual(CANCELLED);
  });

  it("does not touch the alerts of other hikes, of the same hiker or of others", async () => {
    await completeHike(10, ANNA, new Date("2030-06-15T15:00:00.000Z"));

    expect(await statuses(11)).toEqual(PENDING);
    expect(await statuses(12)).toEqual(PENDING);
  });

  it("keeps the alerts that were already sent", async () => {
    await db
      .update(scheduledNotificationsTable)
      .set({ status: "SENT" })
      .where(
        and(
          eq(scheduledNotificationsTable.hikeId, 10),
          eq(scheduledNotificationsTable.sequenceNumber, 1),
        ),
      );

    await completeHike(10, ANNA, new Date("2030-06-15T18:30:00.000Z"));

    expect(await statuses(10)).toEqual(["SENT", ...CANCELLED.slice(1)]);
  });

  it("keeps the alerts when somebody else tries to complete the hike", async () => {
    expect(await completeHike(10, BRUNO)).toEqual({ status: "not-found" });

    expect(await statuses(10)).toEqual(PENDING);
  });

  it("does not touch a completed hike of somebody else", async () => {
    await db
      .update(hikesTable)
      .set({ completedAt: RETURN })
      .where(eq(hikesTable.id, 12));

    expect(await completeHike(12, ANNA)).toEqual({ status: "not-found" });

    expect(await statuses(12)).toEqual(PENDING);
  });

  it("does not complete the hike if the alerts cannot be cancelled", async () => {
    await client.execute(`
      CREATE TRIGGER fail_cancel BEFORE UPDATE ON scheduled_notifications
      BEGIN SELECT RAISE(ABORT, 'forced failure'); END
    `);
    try {
      await expect(completeHike(10, ANNA)).rejects.toThrow();
    } finally {
      await client.execute("DROP TRIGGER fail_cancel");
    }

    const [hike] = await db
      .select()
      .from(hikesTable)
      .where(eq(hikesTable.id, 10));
    expect(hike.completedAt).toBeNull();
    expect(await statuses(10)).toEqual(PENDING);
  });
});
