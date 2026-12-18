import type { Client } from "@libsql/client";
import Fastify, { type FastifyRequest } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as schema from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";

vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return { db, __emergencyTestClient: client, __emergencyTestCleanup: cleanup };
});

const {
  db: testDb,
  __emergencyTestClient: client,
  __emergencyTestCleanup: cleanup,
} = (await import("#src/db/database")) as unknown as {
  db: (typeof import("#src/db/database"))["db"];
  __emergencyTestClient: Client;
  __emergencyTestCleanup: () => void;
};

import { hikeRoutes } from "#src/hikes/hike-routes";
import { getHikeEmergencyDetails } from "#src/hikes/emergency-details";

let app: ReturnType<typeof Fastify>;

function makeUser(
  id: number,
  email: string,
  type: "HIKER" | "EMPLOYEE" | "WARDEN",
): NonNullable<FastifyRequest["user"]> {
  return {
    id,
    email,
    name: "Test",
    surname: "User",
    phoneNumber: null,
    type,
  };
}

function buildApp(user: FastifyRequest["user"]) {
  const instance = Fastify();
  instance.setValidatorCompiler(validatorCompiler);
  instance.setSerializerCompiler(serializerCompiler);
  instance.decorateRequest("user", null);
  instance.addHook("onRequest", async (request) => {
    request.user = user;
  });
  instance.register(hikeRoutes, { prefix: "/api/v1/hikes" });
  return instance;
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T13:30:00.000Z"));
  await resetTestDatabase(client);

  await testDb.insert(schema.usersTable).values([
    {
      id: 1,
      email: "mario@example.com",
      passwordHash: "hash",
      name: "Mario",
      surname: "Rossi",
      phoneNumber: "+393331234567",
      type: "HIKER",
    },
    {
      id: 2,
      email: "employee@example.com",
      passwordHash: "hash",
      name: "Luca",
      surname: "Neri",
      phoneNumber: "+393335554433",
      type: "EMPLOYEE",
    },
    {
      id: 3,
      email: "warden@example.com",
      passwordHash: "hash",
      name: "Anna",
      surname: "Bianchi",
      phoneNumber: "+393339998877",
      type: "WARDEN",
    },
  ]);

  await testDb.insert(schema.hikesTable).values([
    {
      id: 10,
      userId: 1,
      departureAt: "2026-12-03T06:00:00.000Z",
      expectedReturnAt: "2026-12-03T10:00:00.000Z",
      completedAt: null,
      destination: "Monviso",
      routeDescription: "North ridge trail via Rifugio Sella",
      intermediatePoints: ["Pian del Re", "Colle delle Traversette"],
      emergencyContactPhone: "+393330001111",
      partySize: 3,
    },
    {
      id: 11,
      userId: 1,
      departureAt: "2026-12-03T11:00:00.000Z",
      expectedReturnAt: "2026-12-03T12:30:00.000Z",
      completedAt: null,
      destination: "Lake Loop",
      routeDescription: "Short valley loop",
      intermediatePoints: [],
      emergencyContactPhone: null,
      partySize: 1,
    },
    {
      id: 12,
      userId: 1,
      departureAt: "2026-12-02T06:00:00.000Z",
      expectedReturnAt: "2026-12-02T10:00:00.000Z",
      completedAt: "2026-12-02T13:00:00.000Z",
      destination: "Completed Peak",
      routeDescription: "East ridge",
      intermediatePoints: [],
      emergencyContactPhone: null,
      partySize: 1,
    },
    {
      id: 13,
      userId: 1,
      departureAt: "2026-12-04T08:00:00.000Z",
      expectedReturnAt: "2026-12-04T12:00:00.000Z",
      completedAt: "2026-12-03T09:00:00.000Z",
      destination: "Cancelled Trail",
      routeDescription: "West trail",
      intermediatePoints: [],
      emergencyContactPhone: null,
      partySize: 1,
    },
  ]);

  await testDb.insert(schema.hikePartyMembersTable).values([
    {
      id: 1,
      hikeId: 10,
      name: "Giulia",
      surname: "Verdi",
      phoneNumber: "+393332223344",
    },
    {
      id: 2,
      hikeId: 10,
      name: "Marco",
      surname: null,
      phoneNumber: null,
    },
  ]);

  await testDb.insert(schema.overdueNotificationsTable).values([
    {
      id: 1,
      hikeId: 10,
      sequenceNumber: 1,
      createdAt: "2026-12-03T12:00:00.000Z",
      read: true,
    },
    {
      id: 2,
      hikeId: 10,
      sequenceNumber: 2,
      createdAt: "2026-12-03T13:00:00.000Z",
      read: false,
    },
  ]);
});

afterEach(async () => {
  vi.useRealTimers();
  if (app) await app.close();
});

afterAll(() => {
  cleanup();
});

describe("GET /api/v1/hikes/:id/emergency-details (MH-258 / MH-261)", () => {
  it("rejects unauthenticated callers with 401 and hikers with 403", async () => {
    app = buildApp(null);
    const unauth = await app.inject({
      method: "GET",
      url: "/api/v1/hikes/10/emergency-details",
    });
    expect(unauth.statusCode).toBe(401);
    await app.close();

    app = buildApp(makeUser(1, "mario@example.com", "HIKER"));
    const hikerRes = await app.inject({
      method: "GET",
      url: "/api/v1/hikes/10/emergency-details",
    });
    expect(hikerRes.statusCode).toBe(403);
  });

  it("returns 400 for an invalid id and 404 when the hike does not exist", async () => {
    app = buildApp(makeUser(3, "warden@example.com", "WARDEN"));

    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/hikes/abc/emergency-details",
    });
    expect(invalid.statusCode).toBe(400);

    const missing = await app.inject({
      method: "GET",
      url: "/api/v1/hikes/9999/emergency-details",
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: "Hike not found" });
  });

  it("returns full route, party members, contacts, and overdue status for an overdue hike (WARDEN & EMPLOYEE)", async () => {
    for (const user of [
      makeUser(3, "warden@example.com", "WARDEN"),
      makeUser(2, "employee@example.com", "EMPLOYEE"),
    ]) {
      app = buildApp(user);
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/hikes/10/emergency-details",
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        id: 10,
        destination: "Monviso",
        routeDescription: "North ridge trail via Rifugio Sella",
        intermediatePoints: ["Pian del Re", "Colle delle Traversette"],
        departureAt: "2026-12-03T06:00:00.000Z",
        expectedReturnAt: "2026-12-03T10:00:00.000Z",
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
            id: 1,
            name: "Giulia",
            surname: "Verdi",
            phoneNumber: "+393332223344",
          },
          {
            id: 2,
            name: "Marco",
            surname: null,
            phoneNumber: null,
          },
        ],
        overdue: {
          isOverdue: true,
          hoursOverdue: 3,
          alertCount: 2,
          latestSequenceNumber: 2,
          latestNotifiedAt: "2026-12-03T13:00:00.000Z",
        },
      });
      await app.close();
    }
  });

  it("reports isOverdue=false when less than 2 hours past expected return", async () => {
    app = buildApp(makeUser(3, "warden@example.com", "WARDEN"));
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/hikes/11/emergency-details",
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: 11,
      partySize: 1,
      partyMembers: [],
      emergencyContactPhone: null,
      overdue: {
        isOverdue: false,
        hoursOverdue: null,
        alertCount: 0,
        latestSequenceNumber: null,
        latestNotifiedAt: null,
      },
    });
  });

  it("never marks completed or cancelled hikes as overdue", async () => {
    const completed = await getHikeEmergencyDetails(
      12,
      new Date("2026-12-03T13:30:00.000Z"),
    );
    expect(completed?.outcome).toBe("COMPLETED");
    expect(completed?.overdue.isOverdue).toBe(false);
    expect(completed?.overdue.hoursOverdue).toBeNull();

    const cancelled = await getHikeEmergencyDetails(
      13,
      new Date("2026-12-05T13:30:00.000Z"),
    );
    expect(cancelled?.outcome).toBe("CANCELLED");
    expect(cancelled?.overdue.isOverdue).toBe(false);
    expect(cancelled?.overdue.hoursOverdue).toBeNull();
  });
});
