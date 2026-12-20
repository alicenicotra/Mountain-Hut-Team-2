import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";

import { hikesTable, scheduledNotificationsTable } from "#src/db/schema";
import { buildOverdueNotificationJobs } from "#src/hikes/overdue-notifications";
import { getMockedDatabase } from "../../integration/helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { seedUser } from "../../utils.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } =
    await import("../../integration/helpers/db.ts");
  return createMockDatabaseModule();
});

const { db, client, cleanup } = await getMockedDatabase();
const { HikeRepository } = await import("#src/hikes/hike-repository");

const HIKERS = 8;
const HOUR = 60 * 60 * 1000;

// A different time for each hiker, so that every hike has its own jobs
function input(i: number) {
  const departure = Date.parse("2030-06-15T06:00:00.000Z") + i * HOUR;
  return {
    departureAt: new Date(departure).toISOString(),
    expectedReturnAt: new Date(departure + 8 * HOUR).toISOString(),
    destination: `Peak ${i}`,
    routeDescription: "North ridge",
    intermediatePoints: [],
  };
}

beforeEach(async () => {
  await resetTestDatabase(client);
  for (let i = 0; i < HIKERS; i++) {
    await seedUser(db, {
      id: i + 1,
      email: `hiker${i}@example.com`,
      passwordHash: "hash",
      name: `Hiker${i}`,
      surname: "Test",
      type: "HIKER",
      phoneNumber: `+3900000${i}`,
    });
  }
});

afterAll(async () => {
  await client.close();
  cleanup();
});

async function jobsOf(hikeId: number) {
  return db
    .select({
      sequenceNumber: scheduledNotificationsTable.sequenceNumber,
      fireAt: scheduledNotificationsTable.fireAt,
      status: scheduledNotificationsTable.status,
    })
    .from(scheduledNotificationsTable)
    .where(eq(scheduledNotificationsTable.hikeId, hikeId))
    .orderBy(asc(scheduledNotificationsTable.sequenceNumber));
}

// MH-198/MH-202: registering a hike must not fail because another write runs
// at the same moment (with db.transaction one of them got SQLITE_BUSY)
describe("registering hikes at the same moment", () => {
  it("saves every hike, each with its own five overdue jobs", async () => {
    const hikes = await Promise.all(
      Array.from({ length: HIKERS }, (_, i) =>
        HikeRepository.registerHike(i + 1, input(i)),
      ),
    );

    expect(await db.select().from(hikesTable)).toHaveLength(HIKERS);
    for (const [i, hike] of hikes.entries()) {
      expect(hike).toMatchObject({ userId: i + 1, destination: `Peak ${i}` });
      expect(await jobsOf(hike.id)).toEqual(
        buildOverdueNotificationJobs(hike.id, input(i).expectedReturnAt).map(
          ({ sequenceNumber, fireAt, status }) => ({
            sequenceNumber,
            fireAt,
            status,
          }),
        ),
      );
    }
  });

  it("saves a hike while the overdue scheduler updates a job", async () => {
    const first = await HikeRepository.registerHike(1, input(0));

    const [second] = await Promise.all([
      HikeRepository.registerHike(2, input(1)),
      db
        .update(scheduledNotificationsTable)
        .set({ status: "SENT" })
        .where(eq(scheduledNotificationsTable.hikeId, first.id)),
    ]);

    expect((await jobsOf(second.id)).map((job) => job.status)).toEqual(
      Array(5).fill("PENDING"),
    );
    expect((await jobsOf(first.id)).map((job) => job.status)).toEqual(
      Array(5).fill("SENT"),
    );
  });
});
