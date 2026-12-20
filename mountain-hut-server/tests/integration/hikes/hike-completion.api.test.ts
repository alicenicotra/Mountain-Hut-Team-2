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
import { eq } from "drizzle-orm";
import { hikesTable, usersTable } from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { getMockedDatabase } from "../helpers/db.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

const { db: testDb, client, cleanup } = await getMockedDatabase();
const { buildApp } = await import("#src/server");
const app = buildApp({ logger: false });

const PASSWORD = "hike-completion-password";
let passwordHash: string;
let hikerCookie = "";
let otherCookie = "";
let staffCookie = "";

function request(
  method: "GET" | "POST" | "PATCH",
  url: string,
  cookie = "",
  body?: object,
) {
  return app.inject({
    method,
    url,
    headers: cookie ? { cookie } : {},
    ...(body ? { payload: body } : {}),
  });
}

async function login(email: string): Promise<string> {
  return loginAndGetCookie(app, email, PASSWORD);
}

async function insertHike(
  userId: number,
  offsetHoursFromNow: number,
  destination = "Monviso summit",
) {
  const departure = new Date(Date.now() + offsetHoursFromNow * 3_600_000);
  const expectedReturn = new Date(departure.getTime() + 6 * 3_600_000);
  const [hike] = await testDb
    .insert(hikesTable)
    .values({
      userId,
      departureAt: departure.toISOString(),
      expectedReturnAt: expectedReturn.toISOString(),
      destination,
      routeDescription: "Via the north valley",
      intermediatePoints: ["Lago Chiaretto"],
      emergencyContactPhone: "+393331234567",
    })
    .returning();
  return hike;
}

beforeAll(async () => {
  await app.ready();
  passwordHash = await argon2.hash(PASSWORD);
});

beforeEach(async () => {
  await resetTestDatabase(client);
  await testDb.insert(usersTable).values([
    {
      email: "hiker@example.com",
      passwordHash,
      name: "First",
      surname: "Hiker",
      type: "HIKER",
      phoneNumber: "+39000001",
    },
    {
      email: "other@example.com",
      passwordHash,
      name: "Other",
      surname: "Hiker",
      type: "HIKER",
      phoneNumber: "+39000002",
    },
    {
      email: "staff@example.com",
      passwordHash,
      name: "Hut",
      surname: "Employee",
      type: "EMPLOYEE",
    },
  ]);
  hikerCookie = await login("hiker@example.com");
  otherCookie = await login("other@example.com");
  staffCookie = await login("staff@example.com");
});

afterAll(async () => {
  await app.close();
  await client.close();
  cleanup();
});

describe("MH-196: PATCH /api/v1/hikes/:id/complete — integration tests", () => {
  it("401 / 403 / 400: enforces authentication, hiker role, and valid hike id", async () => {
    const hike = await insertHike(1, -2);

    expect(
      (await request("PATCH", `/api/v1/hikes/${hike.id}/complete`)).statusCode,
    ).toBe(401);
    expect(
      (await request("PATCH", `/api/v1/hikes/${hike.id}/complete`, staffCookie))
        .statusCode,
    ).toBe(403);
    expect(
      (await request("PATCH", "/api/v1/hikes/not-an-id/complete", hikerCookie))
        .statusCode,
    ).toBe(400);
    expect(
      (await request("PATCH", "/api/v1/hikes/0/complete", hikerCookie))
        .statusCode,
    ).toBe(400);
  });

  it("200: persists completion timestamp and outcome for a started hike", async () => {
    const hike = await insertHike(1, -2);

    const res = await request(
      "PATCH",
      `/api/v1/hikes/${hike.id}/complete`,
      hikerCookie,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: hike.id,
      userId: 1,
      outcome: "COMPLETED",
      completedAt: expect.any(String),
    });

    const [persisted] = await testDb
      .select()
      .from(hikesTable)
      .where(eq(hikesTable.id, hike.id));
    expect(persisted.completedAt).toBe(res.json().completedAt);
  });

  it("200: marks completion before planned departure as CANCELLED", async () => {
    const upcomingHike = await insertHike(1, 24);

    const res = await request(
      "PATCH",
      `/api/v1/hikes/${upcomingHike.id}/complete`,
      hikerCookie,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: upcomingHike.id,
      outcome: "CANCELLED",
      completedAt: expect.any(String),
    });
  });

  it("404: enforces ownership and returns 404 for another hiker's or missing hike", async () => {
    const hike = await insertHike(1, -2);

    const otherRes = await request(
      "PATCH",
      `/api/v1/hikes/${hike.id}/complete`,
      otherCookie,
    );
    expect(otherRes.statusCode).toBe(404);
    expect(otherRes.json()).toEqual({ error: "Hike not found" });

    // Original hike remains uncompleted
    const [persisted] = await testDb
      .select()
      .from(hikesTable)
      .where(eq(hikesTable.id, hike.id));
    expect(persisted.completedAt).toBeNull();

    const missingRes = await request(
      "PATCH",
      "/api/v1/hikes/99999/complete",
      hikerCookie,
    );
    expect(missingRes.statusCode).toBe(404);
  });

  it("409: rejects repeated completion requests and preserves original completedAt", async () => {
    const hike = await insertHike(1, -2);

    const first = await request(
      "PATCH",
      `/api/v1/hikes/${hike.id}/complete`,
      hikerCookie,
    );
    expect(first.statusCode).toBe(200);
    const originalCompletedAt = first.json().completedAt;

    const second = await request(
      "PATCH",
      `/api/v1/hikes/${hike.id}/complete`,
      hikerCookie,
    );
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({
      error: "Hike already completed or cancelled",
    });

    const [persisted] = await testDb
      .select()
      .from(hikesTable)
      .where(eq(hikesTable.id, hike.id));
    expect(persisted.completedAt).toBe(originalCompletedAt);
  });

  it("409: allows only one request to succeed on concurrent double-click", async () => {
    const hike = await insertHike(1, -2);

    const [r1, r2] = await Promise.all([
      request("PATCH", `/api/v1/hikes/${hike.id}/complete`, hikerCookie),
      request("PATCH", `/api/v1/hikes/${hike.id}/complete`, hikerCookie),
    ]);

    const statuses = [r1.statusCode, r2.statusCode].sort();
    expect(statuses).toEqual([200, 409]);
  });

  it("removes completed hike from the active hikes list while keeping uncompleted hikes active", async () => {
    const activeBefore = await insertHike(1, -3, "Active Peak");
    const toComplete = await insertHike(1, -2, "Finished Peak");

    const beforeList = await request("GET", "/api/v1/hikes/mine", hikerCookie);
    expect(beforeList.statusCode).toBe(200);
    const activeIdsBefore = (
      beforeList.json() as Array<{ id: number; completedAt: string | null }>
    )
      .filter((h) => h.completedAt === null)
      .map((h) => h.id);
    expect(activeIdsBefore).toEqual(
      expect.arrayContaining([activeBefore.id, toComplete.id]),
    );

    const completeRes = await request(
      "PATCH",
      `/api/v1/hikes/${toComplete.id}/complete`,
      hikerCookie,
    );
    expect(completeRes.statusCode).toBe(200);

    const afterList = await request("GET", "/api/v1/hikes/mine", hikerCookie);
    expect(afterList.statusCode).toBe(200);
    const hikesAfter = afterList.json() as Array<{
      id: number;
      completedAt: string | null;
      outcome: string | null;
    }>;

    const activeIdsAfter = hikesAfter
      .filter((h) => h.completedAt === null)
      .map((h) => h.id);
    expect(activeIdsAfter).toEqual([activeBefore.id]);

    const completedEntry = hikesAfter.find((h) => h.id === toComplete.id);
    expect(completedEntry).toMatchObject({
      id: toComplete.id,
      outcome: "COMPLETED",
      completedAt: expect.any(String),
    });
  });
});
