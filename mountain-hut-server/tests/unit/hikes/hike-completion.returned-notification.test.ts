import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import {
  hikesTable,
  overdueNotificationsTable,
  overdueResolutionsTable,
} from "#src/db/schema";
import { getMockedDatabase } from "../../integration/helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { seedUser } from "../../utils.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } =
    await import("../../integration/helpers/db.ts");
  return createMockDatabaseModule();
});

const { db, client, cleanup } = await getMockedDatabase();
const { emailSender } = await import("#src/notifications/sender");
const { completeHike } = await import("#src/hikes/hike-completion");

const ANNA = 1;
const BRUNO = 2;
const DEPARTURE = "2030-06-15T08:00:00.000Z";
const RETURN = "2030-06-15T16:00:00.000Z";
const LATE = new Date("2030-06-15T19:30:00.000Z");

const hike = {
  userId: ANNA,
  departureAt: DEPARTURE,
  expectedReturnAt: RETURN,
  destination: "Monviso",
  routeDescription: "Via Lago Chiaretto",
  intermediatePoints: [],
};

const send = vi.spyOn(emailSender, "send");

async function addHike(overdue: boolean) {
  const [added] = await db.insert(hikesTable).values(hike).returning();
  if (overdue) {
    await db.insert(overdueNotificationsTable).values({
      hikeId: added.id,
      sequenceNumber: 1,
      createdAt: "2030-06-15T18:00:00.000Z",
    });
  }
  return added;
}

const resolutions = () => db.select().from(overdueResolutionsTable);

beforeEach(async () => {
  await resetTestDatabase(client);
  send.mockReset().mockResolvedValue(undefined);
  await seedUser(db, {
    id: ANNA,
    email: "anna@example.com",
    passwordHash: "hash",
    name: "Anna",
    surname: "Alpine",
    phoneNumber: "+39000001",
    type: "HIKER",
  });
  await seedUser(db, {
    id: BRUNO,
    email: "bruno@example.com",
    passwordHash: "hash",
    name: "Bruno",
    surname: "Neri",
    phoneNumber: "+39000002",
    type: "HIKER",
  });
  await seedUser(db, {
    id: 3,
    email: "warden@example.com",
    passwordHash: "hash",
    name: "Giulia",
    surname: "Bianchi",
    type: "WARDEN",
  });
});

afterAll(async () => {
  await client.close();
  cleanup();
});

describe("MH-24 safe arrival after an overdue alert", () => {
  it("emails the warden that the hiker returned and records a staff notice", async () => {
    const late = await addHike(true);

    const result = await completeHike(late.id, ANNA, LATE);

    expect(result.status).toBe("completed");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "warden@example.com",
        subject: `Hiker returned safely for hike #${late.id}`,
        text: expect.stringContaining("The emergency is solved."),
        html: expect.stringContaining("Anna Alpine"),
      }),
    );
    expect(await resolutions()).toEqual([
      expect.objectContaining({
        hikeId: late.id,
        resolvedAt: LATE.toISOString(),
        read: false,
      }),
    ]);
  });

  it("does nothing extra for a hike that was never overdue", async () => {
    const onTime = await addHike(false);

    await completeHike(onTime.id, ANNA, new Date(RETURN));

    expect(send).not.toHaveBeenCalled();
    expect(await resolutions()).toEqual([]);
  });

  it("sends no second email and creates no second notice on repeat completion", async () => {
    const late = await addHike(true);

    await completeHike(late.id, ANNA, LATE);
    const again = await completeHike(
      late.id,
      ANNA,
      new Date("2030-06-15T20:00:00.000Z"),
    );

    expect(again).toEqual({ status: "already-completed" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await resolutions()).toHaveLength(1);
  });

  it("notifies only once when two completion requests arrive together", async () => {
    const late = await addHike(true);

    const results = await Promise.all([
      completeHike(late.id, ANNA, LATE),
      completeHike(late.id, ANNA, LATE),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([
      "already-completed",
      "completed",
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await resolutions()).toHaveLength(1);
  });

  it("does not notify for another hiker's overdue hike", async () => {
    const late = await addHike(true);

    expect(await completeHike(late.id, BRUNO, LATE)).toEqual({
      status: "not-found",
    });
    expect(send).not.toHaveBeenCalled();
    expect(await resolutions()).toEqual([]);
    const [unchanged] = await db
      .select({ completedAt: hikesTable.completedAt })
      .from(hikesTable)
      .where(eq(hikesTable.id, late.id));
    expect(unchanged.completedAt).toBeNull();
  });

  it("still confirms the safe arrival when the returned email fails", async () => {
    const late = await addHike(true);
    send.mockRejectedValueOnce(new Error("SMTP offline"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await completeHike(late.id, ANNA, LATE);

    expect(result.status).toBe("completed");
    expect(log).toHaveBeenCalledWith(
      `Failed to send hiker returned email for hike ${late.id}`,
      expect.any(Error),
    );
    const [stored] = await db
      .select({ completedAt: hikesTable.completedAt })
      .from(hikesTable)
      .where(eq(hikesTable.id, late.id));
    expect(stored.completedAt).toBe(LATE.toISOString());
    expect(await resolutions()).toHaveLength(1);
    log.mockRestore();
  });
});
