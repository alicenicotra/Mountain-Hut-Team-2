import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@libsql/client";
import { eq } from "drizzle-orm";
import { hikesTable, usersTable } from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";

vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return { db, __client: client, __cleanup: cleanup };
});
const {
  db,
  __client: client,
  __cleanup: cleanup,
} = (await import("#src/db/database")) as unknown as {
  db: (typeof import("#src/db/database"))["db"];
  __client: Client;
  __cleanup: () => void;
};
const { listHikeParty, replaceHikeParty } =
  await import("#src/hikes/party-members");
const { HikeRepository } = await import("#src/hikes/hike-repository");
let ownerId: number, otherId: number, hikeId: number;

// Unwraps a successful replacement so the assertions stay about the party itself
function partyOf(result: Awaited<ReturnType<typeof replaceHikeParty>>) {
  expect(result.status).toBe("replaced");
  return result.status === "replaced" ? result.party : null;
}

const planned = {
  departureAt: "2030-07-01T08:00:00Z",
  expectedReturnAt: "2030-07-01T16:00:00Z",
  destination: "Monviso",
  routeDescription: "Via Lago Chiaretto",
};
beforeEach(async () => {
  await resetTestDatabase(client);
  const users = await db
    .insert(usersTable)
    .values([
      {
        name: "Owner",
        surname: "One",
        email: "owner@example.test",
        passwordHash: "hash",
        type: "HIKER",
      },
      {
        name: "Other",
        surname: "Two",
        email: "other@example.test",
        passwordHash: "hash",
        type: "HIKER",
      },
    ])
    .returning();
  ownerId = users[0].id;
  otherId = users[1].id;
  const [hike] = await db
    .insert(hikesTable)
    .values({ ...planned, userId: ownerId })
    .returning();
  hikeId = hike.id;
});
afterAll(async () => {
  client.close();
  cleanup();
});

describe("MH-221 party member persistence", () => {
  it("defaults an existing hike to one person", async () => {
    expect(await listHikeParty(hikeId, ownerId)).toEqual({
      partySize: 1,
      members: [],
    });
  });
  it("stores and reads members including optional fields", async () => {
    const result = partyOf(await replaceHikeParty(hikeId, ownerId, {
      partySize: 3,
      members: [
        { name: "Anna" },
        { name: "Luca", surname: "Rossi", phoneNumber: "123456" },
      ],
    }));
    expect(result?.partySize).toBe(3);
    expect(await listHikeParty(hikeId, ownerId)).toEqual(result);
    expect(await listHikeParty(hikeId)).toEqual(result);
    expect(result?.members[0]).toMatchObject({
      name: "Anna",
      surname: null,
      phoneNumber: null,
    });
  });
  it("replaces a party and allows returning to a solo hike", async () => {
    await replaceHikeParty(hikeId, ownerId, {
      partySize: 2,
      members: [{ name: "Anna" }],
    });
    const updated = partyOf(await replaceHikeParty(hikeId, ownerId, {
      partySize: 2,
      members: [{ name: "Luca" }],
    }));
    expect(updated?.members.map((m) => m.name)).toEqual(["Luca"]);
    expect(
      partyOf(await replaceHikeParty(hikeId, ownerId, { partySize: 1, members: [] })),
    ).toEqual({ partySize: 1, members: [] });
    expect(await listHikeParty(hikeId, ownerId)).toEqual({
      partySize: 1,
      members: [],
    });
  });
  it("does not allow another hiker to read or alter the party", async () => {
    expect(await listHikeParty(hikeId, otherId)).toBeNull();
    expect(
      await replaceHikeParty(hikeId, otherId, {
        partySize: 2,
        members: [{ name: "Anna" }],
      }),
    ).toEqual({ status: "not-found" });
    expect(await listHikeParty(hikeId, ownerId)).toEqual({
      partySize: 1,
      members: [],
    });
  });
  it("preserves the total size when updating with partial or no member details", async () => {
    const partial = partyOf(await replaceHikeParty(hikeId, ownerId, {
      partySize: 4,
      members: [{ name: "Anna" }],
    }));
    expect(partial).toMatchObject({
      partySize: 4,
      members: [{ name: "Anna" }],
    });
    expect(await listHikeParty(hikeId, ownerId)).toEqual(partial);
    expect(await listHikeParty(hikeId)).toEqual(partial);
    expect(
      partyOf(await replaceHikeParty(hikeId, ownerId, { partySize: 5, members: [] })),
    ).toEqual({ partySize: 5, members: [] });
    expect(await listHikeParty(hikeId, ownerId)).toEqual({
      partySize: 5,
      members: [],
    });
  });
  it("stores the total size at registration and exposes it in staff lists", async () => {
    const partial = await HikeRepository.registerHike(ownerId, {
      ...planned,
      party: { partySize: 4, members: [{ name: "Anna" }] },
    });
    const unnamed = await HikeRepository.registerHike(ownerId, {
      ...planned,
      party: { partySize: 3, members: [] },
    });
    const solo = await HikeRepository.registerHike(ownerId, planned);
    expect(partial.partySize).toBe(4);
    expect(await listHikeParty(partial.id, ownerId)).toMatchObject({
      partySize: 4,
      members: [{ name: "Anna" }],
    });
    expect(await listHikeParty(unnamed.id, ownerId)).toEqual({
      partySize: 3,
      members: [],
    });
    expect(await listHikeParty(solo.id, ownerId)).toEqual({
      partySize: 1,
      members: [],
    });
    expect(await HikeRepository.listRegisteredHikes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: partial.id, partySize: 4 }),
        expect.objectContaining({ id: unnamed.id, partySize: 3 }),
      ]),
    );
  });
  it("returns null for a missing hike", async () => {
    expect(await listHikeParty(999999)).toBeNull();
    expect(
      await replaceHikeParty(999999, ownerId, { partySize: 1, members: [] }),
    ).toEqual({ status: "not-found" });
  });
  it("refuses changes once the hike has started (MH-23)", async () => {
    const started = await replaceHikeParty(hikeId, ownerId, {
      partySize: 2,
      members: [{ name: "Anna" }],
    });
    expect(started.status).toBe("replaced");

    // Move the departure into the past, as if the hike were already under way
    await db
      .update(hikesTable)
      .set({ departureAt: new Date(Date.now() - 60_000).toISOString() })
      .where(eq(hikesTable.id, hikeId));

    expect(
      await replaceHikeParty(hikeId, ownerId, { partySize: 1, members: [] }),
    ).toEqual({ status: "closed" });
    expect(await listHikeParty(hikeId, ownerId)).toMatchObject({
      partySize: 2,
      members: [{ name: "Anna" }],
    });
  });
  it("refuses changes after the hike was completed or cancelled (MH-23)", async () => {
    await db
      .update(hikesTable)
      .set({ completedAt: new Date().toISOString() })
      .where(eq(hikesTable.id, hikeId));

    expect(
      await replaceHikeParty(hikeId, ownerId, {
        partySize: 2,
        members: [{ name: "Anna" }],
      }),
    ).toEqual({ status: "closed" });
  });
  it("persists a party when registering a new hike", async () => {
    const hike = await HikeRepository.registerHike(ownerId, {
      ...planned,
      party: { partySize: 2, members: [{ name: "Anna" }] },
    });
    expect(await listHikeParty(hike.id, ownerId)).toMatchObject({
      partySize: 2,
      members: [{ name: "Anna" }],
    });
  });
});
