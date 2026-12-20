import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import argon2 from "argon2";
import {
  hikesTable,
  overdueNotificationsTable,
  usersTable,
} from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { getMockedDatabase } from "../helpers/db.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

const { db: testDb, client, cleanup } = await getMockedDatabase();
const { emailSender } = await import("#src/notifications/sender");
const { buildApp } = await import("#src/server");
const app = buildApp({ logger: false });

const PASSWORD = "emergency-details-password";
const HOUR_MS = 3_600_000;
const OWNER = "owner@example.com";
let passwordHash: string;
let ownerId: number;

const login = (email: string) => loginAndGetCookie(app, email, PASSWORD);
const hoursFromNow = (hours: number) =>
  new Date(Date.now() + hours * HOUR_MS).toISOString();

function getDetails(hikeId: number | string, cookie = "") {
  return app.inject({
    method: "GET",
    url: `/api/v1/hikes/${hikeId}/emergency-details`,
    headers: cookie ? { cookie } : {},
  });
}

/** Registers a hike through the API, as its owner. */
async function registerHike(body: object): Promise<number> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/hikes",
    headers: { cookie: await login(OWNER) },
    payload: body,
  });
  expect(res.statusCode).toBe(201);
  return res.json().id;
}

/**
 * A hike expected back 3.5 hours ago, with its first two alerts. Inserted in the
 * database, because the API rejects a departure in the past.
 */
async function insertOverdueHike() {
  const [hike] = await testDb
    .insert(hikesTable)
    .values({
      userId: ownerId,
      departureAt: hoursFromNow(-8),
      expectedReturnAt: hoursFromNow(-3.5),
      destination: "Monviso",
      routeDescription: "North ridge",
    })
    .returning();
  const latestNotifiedAt = hoursFromNow(-0.5);
  await testDb.insert(overdueNotificationsTable).values([
    { hikeId: hike.id, sequenceNumber: 1, createdAt: hoursFromNow(-1.5) },
    { hikeId: hike.id, sequenceNumber: 2, createdAt: latestNotifiedAt },
  ]);
  return { hike, latestNotifiedAt };
}

beforeAll(async () => {
  await app.ready();
  passwordHash = await argon2.hash(PASSWORD);
  // The login of a TEMPORARY user sends an email
  vi.spyOn(emailSender, "send").mockResolvedValue(undefined);
});

beforeEach(async () => {
  await resetTestDatabase(client);
  const account = { passwordHash, surname: "User" };
  const [owner] = await testDb
    .insert(usersTable)
    .values([
      {
        ...account,
        email: OWNER,
        name: "Mario",
        surname: "Rossi",
        phoneNumber: "+393331234567",
        type: "HIKER",
      },
      { ...account, email: "other@example.com", name: "Other", type: "HIKER" },
      {
        ...account,
        email: "employee@example.com",
        name: "Employee",
        type: "EMPLOYEE",
      },
      {
        ...account,
        email: "warden@example.com",
        name: "Warden",
        type: "WARDEN",
      },
      {
        ...account,
        email: "temporary@example.com",
        name: "Temporary",
        type: "TEMPORARY",
      },
      // Normally without credentials: they are here only to check the role
      {
        ...account,
        email: "throwaway@example.com",
        name: "Throwaway",
        type: "THROWAWAY",
      },
    ])
    .returning();
  ownerId = owner.id;
});

afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  await client.close();
  cleanup();
});

describe("MH-262: GET /api/v1/hikes/:id/emergency-details", () => {
  it.each(["employee@example.com", "warden@example.com"])(
    "200: %s gets all the details of a hike",
    async (staffEmail) => {
      const departureAt = hoursFromNow(2);
      const expectedReturnAt = hoursFromNow(8);
      const hikeId = await registerHike({
        departureAt,
        expectedReturnAt,
        destination: "Monviso",
        routeDescription: "North ridge via Rifugio Sella",
        intermediatePoints: ["Pian del Re", "Colle delle Traversette"],
        emergencyContactPhone: "+393330001111",
        party: {
          partySize: 3,
          members: [
            { name: "Giulia", surname: "Verdi", phoneNumber: "+393332223344" },
            { name: "Marco" },
          ],
        },
      });

      const res = await getDetails(hikeId, await login(staffEmail));

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        id: hikeId,
        destination: "Monviso",
        routeDescription: "North ridge via Rifugio Sella",
        intermediatePoints: ["Pian del Re", "Colle delle Traversette"],
        departureAt,
        expectedReturnAt,
        completedAt: null,
        outcome: null,
        emergencyContactPhone: "+393330001111",
        hiker: {
          name: "Mario",
          surname: "Rossi",
          phoneNumber: "+393331234567",
        },
        partySize: 3,
        partyMembers: [
          {
            id: expect.any(Number),
            name: "Giulia",
            surname: "Verdi",
            phoneNumber: "+393332223344",
          },
          {
            id: expect.any(Number),
            name: "Marco",
            surname: null,
            phoneNumber: null,
          },
        ],
        overdue: {
          isOverdue: false,
          hoursOverdue: null,
          alertCount: 0,
          latestSequenceNumber: null,
          latestNotifiedAt: null,
        },
      });
    },
  );

  it("200: returns missing optional fields as null or empty", async () => {
    const hikeId = await registerHike({
      departureAt: hoursFromNow(2),
      expectedReturnAt: hoursFromNow(8),
      destination: "Lake loop",
      routeDescription: "Valley path",
    });

    const res = await getDetails(hikeId, await login("employee@example.com"));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: hikeId,
      emergencyContactPhone: null,
      intermediatePoints: [],
      partySize: 1,
      partyMembers: [],
    });
  });

  it("401: rejects guests", async () => {
    const { hike } = await insertOverdueHike();

    const res = await getDetails(hike.id);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "Authentication required" });
  });

  it.each([
    ["the hiker who owns the hike", OWNER],
    ["another hiker", "other@example.com"],
    ["a temporary user", "temporary@example.com"],
    ["a throwaway user", "throwaway@example.com"],
  ])("403: rejects %s", async (_who, email) => {
    const { hike } = await insertOverdueHike();

    const res = await getDetails(hike.id, await login(email));

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "Insufficient permissions" });
  });

  it("404: unknown hike id", async () => {
    const res = await getDetails(99999, await login("employee@example.com"));

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Hike not found" });
  });

  it.each(["abc", "0", "-1", "1.5"])("400: invalid hike id %s", async (id) => {
    const res = await getDetails(id, await login("employee@example.com"));

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: expect.any(String) });
  });

  it("200: an overdue hike has the hours overdue and its latest alert", async () => {
    const { hike, latestNotifiedAt } = await insertOverdueHike();

    const res = await getDetails(hike.id, await login("employee@example.com"));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: hike.id,
      departureAt: hike.departureAt,
      expectedReturnAt: hike.expectedReturnAt,
      completedAt: null,
      outcome: null,
      overdue: {
        isOverdue: true,
        hoursOverdue: 3,
        alertCount: 2,
        latestSequenceNumber: 2,
        latestNotifiedAt,
      },
    });
  });

  it("200: a hike completed late is no longer overdue but keeps its alerts", async () => {
    const { hike, latestNotifiedAt } = await insertOverdueHike();
    const completion = await app.inject({
      method: "PATCH",
      url: `/api/v1/hikes/${hike.id}/complete`,
      headers: { cookie: await login(OWNER) },
    });
    expect(completion.statusCode).toBe(200);

    const res = await getDetails(hike.id, await login("employee@example.com"));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: hike.id,
      completedAt: completion.json().completedAt,
      outcome: "COMPLETED",
      overdue: {
        isOverdue: false,
        hoursOverdue: null,
        alertCount: 2,
        latestSequenceNumber: 2,
        latestNotifiedAt,
      },
    });
  });
});
