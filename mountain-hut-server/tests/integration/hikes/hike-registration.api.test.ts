import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { count } from "drizzle-orm";
import { buildApp } from "#src/server";
import { hikesTable } from "#src/db/schema";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { getMockedDatabase } from "../helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { seedUser, TEST_PASSWORD } from "../../utils.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

const { db: testDb, client, cleanup } = await getMockedDatabase();
const app = await buildApp({ logger: false });
let hikerCookie = "";
let otherCookie = "";
let staffCookie = "";
let wardenCookie = "";

function payload() {
  const departure = new Date(Date.now() + 10 * 86_400_000);
  const expectedReturn = new Date(departure.getTime() + 8 * 3_600_000);
  return {
    departureAt: departure.toISOString(),
    expectedReturnAt: expectedReturn.toISOString(),
    destination: "Monviso summit",
    routeDescription: "Via the north valley and the marked summit path",
    intermediatePoints: ["Lago Chiaretto", "Viso Mozzo"],
    emergencyContactPhone: "+393331234567",
  };
}

function request(
  method: "GET" | "POST",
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

beforeAll(async () => {
  await app.ready();
});

beforeEach(async () => {
  await resetTestDatabase(client);
  await seedUser(testDb, {
    email: "hiker@example.com",
    name: "First",
    surname: "Hiker",
    type: "HIKER",
    phoneNumber: "+39000001",
  });
  await seedUser(testDb, {
    email: "other@example.com",
    name: "Other",
    surname: "Hiker",
    type: "HIKER",
    phoneNumber: "+39000002",
  });
  await seedUser(testDb, {
    email: "staff@example.com",
    name: "Hut",
    surname: "Employee",
    type: "EMPLOYEE",
  });
  await seedUser(testDb, {
    email: "warden@example.com",
    name: "Hut",
    surname: "Warden",
    type: "WARDEN",
  });
  hikerCookie = await loginAndGetCookie(
    app,
    "hiker@example.com",
    TEST_PASSWORD,
  );
  otherCookie = await loginAndGetCookie(
    app,
    "other@example.com",
    TEST_PASSWORD,
  );
  staffCookie = await loginAndGetCookie(
    app,
    "staff@example.com",
    TEST_PASSWORD,
  );
  wardenCookie = await loginAndGetCookie(
    app,
    "warden@example.com",
    TEST_PASSWORD,
  );
});

afterAll(async () => {
  await app.close();
  await client.close();
  cleanup();
});

describe("MH-139 hike API", () => {
  it("registers a hike belonging to the logged-in hiker", async () => {
    const res = await request("POST", "/api/v1/hikes", hikerCookie, payload());
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      id: expect.any(Number),
      userId: 1,
      destination: "Monviso summit",
      routeDescription: payload().routeDescription,
      intermediatePoints: ["Lago Chiaretto", "Viso Mozzo"],
      emergencyContactPhone: "+393331234567",
    });
    expect(await testDb.select().from(hikesTable)).toHaveLength(1);
  });

  it("lists only the current hiker's hikes", async () => {
    expect(
      (await request("POST", "/api/v1/hikes", hikerCookie, payload()))
        .statusCode,
    ).toBe(201);
    expect(
      (await request("POST", "/api/v1/hikes", otherCookie, payload()))
        .statusCode,
    ).toBe(201);
    const mine = await request("GET", "/api/v1/hikes/mine", hikerCookie);
    expect(mine.statusCode).toBe(200);
    expect(mine.json()).toHaveLength(1);
    expect(mine.json()[0].userId).toBe(1);
    expect(mine.json()[0]).toMatchObject({
      destination: "Monviso summit",
      intermediatePoints: ["Lago Chiaretto", "Viso Mozzo"],
    });
    const others = await request("GET", "/api/v1/hikes/mine", otherCookie);
    expect(others.json()).toHaveLength(1);
    expect(others.json()[0].userId).toBe(2);
  });

  it("allows staff and wardens to read hikes with contact information", async () => {
    await request("POST", "/api/v1/hikes", hikerCookie, payload());
    for (const cookie of [staffCookie, wardenCookie]) {
      const res = await request("GET", "/api/v1/hikes", cookie);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toHaveLength(1);
      expect(res.json()[0]).toMatchObject({
        destination: "Monviso summit",
        intermediatePoints: ["Lago Chiaretto", "Viso Mozzo"],
      });
      expect(res.json()[0].hiker).toEqual({
        name: "First",
        surname: "Hiker",
        phoneNumber: "+39000001",
      });
      expect(JSON.stringify(res.json())).not.toContain("passwordHash");
    }
  });

  it("stores an empty list when intermediate points are omitted", async () => {
    const { intermediatePoints: _unused, ...withoutPoints } = payload();
    const res = await request(
      "POST",
      "/api/v1/hikes",
      hikerCookie,
      withoutPoints,
    );
    expect(res.statusCode).toBe(201);
    expect(res.json().intermediatePoints).toEqual([]);
    expect(
      (await testDb.select().from(hikesTable))[0].intermediatePoints,
    ).toEqual([]);
  });

  it("rejects guests and staff registering hikes", async () => {
    expect(
      (await request("POST", "/api/v1/hikes", "", payload())).statusCode,
    ).toBe(401);
    expect(
      (await request("POST", "/api/v1/hikes", staffCookie, payload()))
        .statusCode,
    ).toBe(403);
    expect(
      (await request("POST", "/api/v1/hikes", wardenCookie, payload()))
        .statusCode,
    ).toBe(403);
    expect((await testDb.select({ n: count() }).from(hikesTable))[0].n).toBe(0);
  });

  it("rejects unauthorized reads", async () => {
    expect((await request("GET", "/api/v1/hikes/mine")).statusCode).toBe(401);
    expect(
      (await request("GET", "/api/v1/hikes/mine", staffCookie)).statusCode,
    ).toBe(403);
    expect((await request("GET", "/api/v1/hikes")).statusCode).toBe(401);
    expect(
      (await request("GET", "/api/v1/hikes", hikerCookie)).statusCode,
    ).toBe(403);
  });

  it("does not save malformed, late, or impersonated hikes", async () => {
    const base = payload();
    const invalidBodies = [
      { ...base, departureAt: new Date(Date.now() - 60_000).toISOString() },
      { ...base, expectedReturnAt: base.departureAt },
      { ...base, routeDescription: "" },
      { ...base, destination: "" },
      {
        departureAt: base.departureAt,
        expectedReturnAt: base.expectedReturnAt,
        routeDescription: base.routeDescription,
      },
      { ...base, intermediatePoints: [""] },
      { ...base, intermediatePoints: Array(31).fill("point") },
      { ...base, userId: 2 },
      { ...base, departureAt: "2026-12-15 09:00" },
    ];
    for (const data of invalidBodies) {
      const res = await request("POST", "/api/v1/hikes", hikerCookie, data);
      expect(res.statusCode).toBe(400);
    }
    expect((await testDb.select({ n: count() }).from(hikesTable))[0].n).toBe(0);
  });
});
