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
  return { db, __overdueTestClient: client, __overdueTestCleanup: cleanup };
});

const {
  db: testDb,
  __overdueTestClient: client,
  __overdueTestCleanup: cleanup,
} = (await import("#src/db/database")) as unknown as {
  db: (typeof import("#src/db/database"))["db"];
  __overdueTestClient: Client;
  __overdueTestCleanup: () => void;
};
import { hikeRoutes } from "#src/hikes/hike-routes";

let app: ReturnType<typeof Fastify>;

beforeEach(async () => {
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
      email: "staff@example.com",
      passwordHash: "hash",
      name: "Luca",
      surname: "Neri",
      phoneNumber: "+393335554433",
      type: "EMPLOYEE",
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
      routeDescription: "North trail",
      intermediatePoints: [],
      emergencyContactPhone: "+393330001111",
    },
    {
      id: 11,
      userId: 1,
      departureAt: "2026-12-02T06:00:00.000Z",
      expectedReturnAt: "2026-12-02T10:00:00.000Z",
      completedAt: "2026-12-02T13:00:00.000Z",
      destination: "Finished Peak",
      routeDescription: "South trail",
      intermediatePoints: [],
      emergencyContactPhone: null,
    },
  ]);

  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addHook("preHandler", async (request: FastifyRequest) => {
    const role = request.headers["x-test-role"];
    if (typeof role === "string") {
      request.user = { id: 2, type: role } as FastifyRequest["user"];
    }
  });
  await app.register(hikeRoutes, { prefix: "/hikes" });
  await app.ready();
});

afterEach(async () => {
  await app.close();
});

afterAll(() => {
  client.close();
  cleanup();
});

describe("MH-204: overdue notifications API", () => {
  it("GET /hikes/overdue-notifications enforces staff-only access (401/403, allows EMPLOYEE and WARDEN)", async () => {
    expect(
      (await app.inject({ method: "GET", url: "/hikes/overdue-notifications" }))
        .statusCode,
    ).toBe(401);

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/hikes/overdue-notifications",
          headers: { "x-test-role": "HIKER" },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/hikes/overdue-notifications",
          headers: { "x-test-role": "EMPLOYEE" },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/hikes/overdue-notifications",
          headers: { "x-test-role": "WARDEN" },
        })
      ).statusCode,
    ).toBe(200);
  });

  it("GET /hikes/overdue-notifications returns only unread alerts for uncompleted hikes, newest first", async () => {
    await testDb.insert(schema.overdueNotificationsTable).values([
      {
        id: 1,
        hikeId: 10,
        sequenceNumber: 1,
        createdAt: "2026-12-03T12:00:00.000Z",
        read: false,
      },
      {
        id: 2,
        hikeId: 10,
        sequenceNumber: 2,
        createdAt: "2026-12-03T13:00:00.000Z",
        read: false,
      },
      {
        id: 3,
        hikeId: 10,
        sequenceNumber: 3,
        createdAt: "2026-12-03T14:00:00.000Z",
        read: true, // already read -> excluded
      },
      {
        id: 4,
        hikeId: 11, // completed hike -> excluded
        sequenceNumber: 1,
        createdAt: "2026-12-02T12:00:00.000Z",
        read: false,
      },
    ]);

    const res = await app.inject({
      method: "GET",
      url: "/hikes/overdue-notifications",
      headers: { "x-test-role": "EMPLOYEE" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        id: 2,
        hikeId: 10,
        sequenceNumber: 2,
        createdAt: "2026-12-03T13:00:00.000Z",
        hike: {
          id: 10,
          destination: "Monviso",
          expectedReturnAt: "2026-12-03T10:00:00.000Z",
          emergencyContactPhone: "+393330001111",
          hiker: {
            name: "Mario",
            surname: "Rossi",
            phoneNumber: "+393331234567",
          },
        },
      },
      {
        id: 1,
        hikeId: 10,
        sequenceNumber: 1,
        createdAt: "2026-12-03T12:00:00.000Z",
        hike: {
          id: 10,
          destination: "Monviso",
          expectedReturnAt: "2026-12-03T10:00:00.000Z",
          emergencyContactPhone: "+393330001111",
          hiker: {
            name: "Mario",
            surname: "Rossi",
            phoneNumber: "+393331234567",
          },
        },
      },
    ]);
  });

  it("PATCH /hikes/overdue-notifications/:id/read validates auth, id, 404, and marks alert as read", async () => {
    await testDb.insert(schema.overdueNotificationsTable).values({
      id: 7,
      hikeId: 10,
      sequenceNumber: 1,
      createdAt: "2026-12-03T12:00:00.000Z",
      read: false,
    });

    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/hikes/overdue-notifications/7/read",
        })
      ).statusCode,
    ).toBe(401);

    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/hikes/overdue-notifications/7/read",
          headers: { "x-test-role": "HIKER" },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/hikes/overdue-notifications/abc/read",
          headers: { "x-test-role": "EMPLOYEE" },
        })
      ).statusCode,
    ).toBe(400);

    const missing = await app.inject({
      method: "PATCH",
      url: "/hikes/overdue-notifications/999/read",
      headers: { "x-test-role": "WARDEN" },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: "Overdue notification not found" });

    const ok = await app.inject({
      method: "PATCH",
      url: "/hikes/overdue-notifications/7/read",
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ id: 7, read: true });

    // Now excluded from unread list
    const listAfter = await app.inject({
      method: "GET",
      url: "/hikes/overdue-notifications",
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(listAfter.json()).toEqual([]);
  });

  it("GET /hikes/overdue-notifications/resolved lists unread safe-return notices for completed hikes only", async () => {
    await testDb.insert(schema.overdueResolutionsTable).values([
      {
        id: 1,
        hikeId: 10, // not completed -> excluded
        resolvedAt: "2026-12-03T16:00:00.000Z",
        read: false,
      },
      {
        id: 2,
        hikeId: 11,
        resolvedAt: "2026-12-02T13:00:00.000Z",
        read: false,
      },
    ]);

    for (const role of ["EMPLOYEE", "WARDEN"]) {
      const res = await app.inject({
        method: "GET",
        url: "/hikes/overdue-notifications/resolved",
        headers: { "x-test-role": role },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([
        {
          id: 2,
          hikeId: 11,
          resolvedAt: "2026-12-02T13:00:00.000Z",
          hike: {
            id: 11,
            destination: "Finished Peak",
            expectedReturnAt: "2026-12-02T10:00:00.000Z",
            completedAt: "2026-12-02T13:00:00.000Z",
            emergencyContactPhone: null,
            hiker: {
              name: "Mario",
              surname: "Rossi",
              phoneNumber: "+393331234567",
            },
          },
        },
      ]);
    }

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/hikes/overdue-notifications/resolved",
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/hikes/overdue-notifications/resolved",
          headers: { "x-test-role": "HIKER" },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("PATCH /hikes/overdue-notifications/resolved/:id/read validates auth, id, 404, and marks the notice as read", async () => {
    await testDb.insert(schema.overdueResolutionsTable).values({
      id: 9,
      hikeId: 11,
      resolvedAt: "2026-12-02T13:00:00.000Z",
      read: false,
    });

    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/hikes/overdue-notifications/resolved/9/read",
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/hikes/overdue-notifications/resolved/9/read",
          headers: { "x-test-role": "HIKER" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/hikes/overdue-notifications/resolved/abc/read",
          headers: { "x-test-role": "EMPLOYEE" },
        })
      ).statusCode,
    ).toBe(400);

    const missing = await app.inject({
      method: "PATCH",
      url: "/hikes/overdue-notifications/resolved/999/read",
      headers: { "x-test-role": "WARDEN" },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({
      error: "Overdue resolution notification not found",
    });

    const ok = await app.inject({
      method: "PATCH",
      url: "/hikes/overdue-notifications/resolved/9/read",
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ id: 9, read: true });

    const listAfter = await app.inject({
      method: "GET",
      url: "/hikes/overdue-notifications/resolved",
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(listAfter.json()).toEqual([]);
  });
});
