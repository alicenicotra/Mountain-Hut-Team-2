import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@libsql/client";
import { asc, eq } from "drizzle-orm";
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
const { HikeRepository } = await import("#src/hikes/hike-repository");

const base = {
  destination: "Monviso",
  routeDescription: "Via Lago Chiaretto",
  intermediatePoints: [],
};

beforeEach(async () => {
  await resetTestDatabase(client);
  await db.insert(usersTable).values([
    {
      id: 1,
      email: "anna@example.com",
      passwordHash: "hash",
      name: "Anna",
      surname: "Alpine",
      type: "HIKER",
      phoneNumber: "+39000001",
    },
    {
      id: 2,
      email: "luca@example.com",
      passwordHash: "hash",
      name: "Luca",
      surname: "Neri",
      type: "HIKER",
      phoneNumber: "+39000002",
    },
  ]);
  // Anna is out from 08:00 to 16:00 UTC
  await db.insert(hikesTable).values({
    ...base,
    userId: 1,
    departureAt: "2030-06-15T08:00:00.000Z",
    expectedReturnAt: "2030-06-15T16:00:00.000Z",
  });
});

afterAll(async () => {
  await client.close();
  cleanup();
});

describe("MH-183 overlapping hikes", () => {
  it.each([
    [
      "inside the existing hike",
      "2030-06-15T10:00:00Z",
      "2030-06-15T12:00:00Z",
    ],
    [
      "starting before and ending during it",
      "2030-06-15T06:00:00Z",
      "2030-06-15T09:00:00Z",
    ],
    ["covering it completely", "2030-06-15T07:00:00Z", "2030-06-15T18:00:00Z"],
    [
      "with a time-zone offset",
      "2030-06-15T17:30:00+02:00",
      "2030-06-15T19:00:00+02:00",
    ],
  ])("finds an overlap %s", async (_case, from, to) => {
    expect(
      await HikeRepository.findOverlappingHike(1, from, to),
    ).not.toBeNull();
  });

  it.each([
    ["right after it ends", "2030-06-15T16:00:00Z", "2030-06-15T18:00:00Z"],
    ["later the same day", "2030-06-15T17:00:00Z", "2030-06-15T19:00:00Z"],
    [
      "ending right when it starts",
      "2030-06-15T06:00:00Z",
      "2030-06-15T08:00:00Z",
    ],
  ])("allows a hike %s", async (_case, from, to) => {
    expect(await HikeRepository.findOverlappingHike(1, from, to)).toBeNull();
  });

  it("does not compare with another hiker's hikes", async () => {
    expect(
      await HikeRepository.findOverlappingHike(
        2,
        "2030-06-15T10:00:00Z",
        "2030-06-15T12:00:00Z",
      ),
    ).toBeNull();
  });
  it("does not let a cancelled hike block a new overlapping hike", async () => {
    const [existing] = await db.select({ id: hikesTable.id }).from(hikesTable);
    await db
      .update(hikesTable)
      .set({ completedAt: "2030-06-14T18:00:00.000Z" })
      .where(eq(hikesTable.id, existing.id));

    expect(
      await HikeRepository.findOverlappingHike(
        1,
        "2030-06-15T10:00:00Z",
        "2030-06-15T12:00:00Z",
      ),
    ).toBeNull();
  });
});

describe("overdue notification scheduling", () => {
  it("rejects an invalid expected return time", () => {
    expect(() => buildOverdueNotificationJobs(1, "not-a-date")).toThrow(
      RangeError,
    );
  });

  it("creates five pending jobs at hourly thresholds from expected return", async () => {
    const hike = await HikeRepository.registerHike(2, {
      ...base,
      departureAt: "2030-06-15T08:00:00-03:00",
      expectedReturnAt: "2030-06-15T16:00:00-03:00",
    });
    const jobs = await db
      .select()
      .from(scheduledNotificationsTable)
      .where(eq(scheduledNotificationsTable.hikeId, hike.id))
      .orderBy(asc(scheduledNotificationsTable.sequenceNumber));

    expect(jobs).toHaveLength(5);
    expect(
      jobs.map(({ sequenceNumber, fireAt, status }) => ({
        sequenceNumber,
        fireAt,
        status,
      })),
    ).toEqual([
      {
        sequenceNumber: 1,
        fireAt: "2030-06-15T21:00:00.000Z",
        status: "PENDING",
      },
      {
        sequenceNumber: 2,
        fireAt: "2030-06-15T22:00:00.000Z",
        status: "PENDING",
      },
      {
        sequenceNumber: 3,
        fireAt: "2030-06-15T23:00:00.000Z",
        status: "PENDING",
      },
      {
        sequenceNumber: 4,
        fireAt: "2030-06-16T00:00:00.000Z",
        status: "PENDING",
      },
      {
        sequenceNumber: 5,
        fireAt: "2030-06-16T01:00:00.000Z",
        status: "PENDING",
      },
    ]);
  });

  it("does not create duplicate jobs for the same hike and threshold", async () => {
    const jobs = buildOverdueNotificationJobs(1, "2030-06-15T16:00:00.000Z");
    await db.insert(scheduledNotificationsTable).values(jobs);
    await db
      .insert(scheduledNotificationsTable)
      .values(jobs)
      .onConflictDoNothing();

    const storedJobs = await db
      .select()
      .from(scheduledNotificationsTable)
      .where(eq(scheduledNotificationsTable.hikeId, 1));
    expect(storedJobs).toHaveLength(5);
  });

  it("rolls back the hike if its notification jobs cannot be persisted", async () => {
    await client.execute(`
        CREATE TRIGGER reject_scheduled_notification
        BEFORE INSERT ON scheduled_notifications
        BEGIN
          SELECT RAISE(ABORT, 'notification scheduling failed');
        END;
      `);

    try {
      await expect(
        HikeRepository.registerHike(2, {
          ...base,
          departureAt: "2030-06-16T08:00:00Z",
          expectedReturnAt: "2030-06-16T16:00:00Z",
        }),
      ).rejects.toThrow();

      const hikes = await db
        .select()
        .from(hikesTable)
        .where(eq(hikesTable.userId, 2));
      expect(hikes).toHaveLength(0);
    } finally {
      await client.execute("DROP TRIGGER reject_scheduled_notification");
    }
  });

  it("rejects unsupported statuses and threshold sequence numbers", async () => {
    await expect(
      client.execute({
        sql: `INSERT INTO scheduled_notifications
            (hike_id, fire_at, sequence_number, status)
            VALUES (1, ?, 1, ?)`,
        args: ["2030-06-15T18:00:00.000Z", "QUEUED"],
      }),
    ).rejects.toThrow();

    await expect(
      client.execute({
        sql: `INSERT INTO scheduled_notifications
            (hike_id, fire_at, sequence_number, status)
            VALUES (1, ?, 6, 'PENDING')`,
        args: ["2030-06-15T18:00:00.000Z"],
      }),
    ).rejects.toThrow();
  });
});
