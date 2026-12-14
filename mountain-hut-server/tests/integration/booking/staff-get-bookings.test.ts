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

import { buildApp } from "#src/server";
import {
  reservationsTable,
  tablesTable,
  timeSlotTable,
  usersTable,
  type UserType,
} from "#src/db/schema";
import { getMockedDatabase } from "../helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { formatHutDate, randomPhone } from "../../utils.ts";
import { StatusCodes } from "http-status-codes";
import type { FullUser } from "#src/users/user-repository";

// ------ Initialize app and mock database
vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});
const { db: testDb, client, cleanup } = await getMockedDatabase();
const app = await buildApp({ logger: false });

// ------ seedUsers helper function
const TEST_PASSWORD = "Password123!";
let hiker: FullUser;
let employee: FullUser;
let hikerCookie = "";
let employeeCookie = "";

async function seedRandomUserWithRole(type: UserType): Promise<FullUser> {
  const passwordHash = await argon2.hash(TEST_PASSWORD);
  const data = {
    email: `${type}@hut.test`,
    passwordHash,
    name: `${type}`,
    surname: `${type}`,
    phoneNumber: randomPhone(),
    type,
    notes: "Test notes",
    emergencyContact: randomPhone(),
  };

  const [user] = await testDb.insert(usersTable).values(data).returning();

  return { id: user.id, ...data };
}

beforeAll(async () => await app.ready());

beforeEach(async () => {
  await resetTestDatabase(client);
  hiker = await seedRandomUserWithRole("HIKER");
  employee = await seedRandomUserWithRole("EMPLOYEE");
  employeeCookie = await loginAndGetCookie(app, employee.email, TEST_PASSWORD);
  hikerCookie = await loginAndGetCookie(app, hiker.email, TEST_PASSWORD);
});

afterAll(async () => {
  await app.close();
  client.close();
  cleanup();
});

describe("GET /api/v1/bookings", () => {
  it("returns 401 when unauthenticated and 403 for hikers", async () => {
    const from = formatHutDate(0);
    const to = formatHutDate(30);

    const unauth = await app.inject({
      method: "GET",
      url: `/api/v1/bookings?from=${from}&to=${to}`,
    });
    expect(unauth.statusCode).toBe(StatusCodes.UNAUTHORIZED);

    const forbidden = await app.inject({
      method: "GET",
      url: `/api/v1/bookings?from=${from}&to=${to}`,
      headers: { cookie: hikerCookie },
    });
    expect(forbidden.statusCode).toBe(StatusCodes.FORBIDDEN);
  });

  it("returns 400 with { error, details } for missing, invalid, or inverted dates", async () => {
    const cases = [
      "/api/v1/bookings",
      "/api/v1/bookings?from=2026-12-10",
      "/api/v1/bookings?from=2026-02-30&to=2026-03-05",
      "/api/v1/bookings?from=2026-12-15&to=2026-12-10",
    ];

    for (const url of cases) {
      const res = await app.inject({
        method: "GET",
        url,
        headers: { cookie: employeeCookie },
      });
      expect(res.statusCode).toBe(StatusCodes.BAD_REQUEST);
      const body = res.json();
      expect(body).toHaveProperty("error");
    }
  });

  it("returns [] when no bookings exist in range", async () => {
    const d1 = formatHutDate(5);
    const d2 = formatHutDate(6);

    const emptyRes = await app.inject({
      method: "GET",
      url: `/api/v1/bookings?from=${d1}&to=${d2}`,
      headers: { cookie: employeeCookie },
    });
    expect(emptyRes.statusCode).toBe(StatusCodes.OK);
    expect(emptyRes.json()).toEqual([]);
  });

  it("lists sorted bookings with all statuses", async () => {
    const d1 = formatHutDate(5);
    const d2 = formatHutDate(6);
    const dOut = formatHutDate(20);

    const [t1, t2] = await testDb
      .insert(tablesTable)
      .values([
        { code: "T1", seats: 2 },
        { code: "T2", seats: 4 },
      ])
      .returning();

    const [slotLate, slotDay2, slotOut] = await testDb
      .insert(timeSlotTable)
      .values([
        { date: d1, from: "19:00", to: "21:00" },
        { date: d2, from: "12:00", to: "14:00" },
        { date: dOut, from: "12:00", to: "14:00" },
      ])
      .returning();

    const [r1] = await testDb
      .insert(reservationsTable)
      .values([
        // Multi-table booking on d1 19:00
        {
          userId: hiker.id,
          slotId: slotLate.id,
          tableId: t1.id,
          partySize: 2,
          status: "PLACED",
          description: "No peanuts",
          createdAt: "2026-12-01 10:00:00",
        },
        {
          userId: hiker.id,
          slotId: slotLate.id,
          tableId: t2.id,
          partySize: 3,
          status: "PLACED",
          description: "No peanuts",
          createdAt: "2026-12-01 10:00:00",
        },
        // Fulfilled booking on d2 12:00
        {
          userId: hiker.id,
          slotId: slotDay2.id,
          tableId: t2.id,
          partySize: 4,
          status: "FULFILLED",
          description: "Window seat",
          createdAt: "2026-12-01 11:00:00",
        },
        // Outside requested range
        {
          userId: hiker.id,
          slotId: slotOut.id,
          tableId: t1.id,
          partySize: 1,
          status: "PLACED",
          description: null,
          createdAt: "2026-12-01 12:00:00",
        },
      ])
      .returning();

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/bookings?from=${d1}&to=${d2}`,
      headers: { cookie: employeeCookie },
    });

    expect(res.statusCode).toBe(StatusCodes.OK);
    const body = res.json();
    expect(body).toHaveLength(2);

    // Sorted by date, then slot start time: d1 12:00, d1 19:00, d2 12:00
    expect(body[0]).toEqual({
      bookingId: r1.id,
      status: "PLACED",
      partySize: 5,
      description: "No peanuts",
      date: d1,
      slot: { id: slotLate.id, from: "19:00", to: "21:00" },
      hiker: {
        id: hiker.id,
        name: hiker.name,
        surname: hiker.surname,
        phoneNumber: hiker.phoneNumber,
        email: hiker.email,
      },
      tables: [
        { id: t1.id, code: "T1", seats: 2 },
        { id: t2.id, code: "T2", seats: 3 },
      ],
    });

    expect(body[1].status).toBe("FULFILLED");
    expect(body[1].date).toBe(d2);
    expect(body[1].tables).toEqual([{ id: t2.id, code: "T2", seats: 4 }]);
  });
});
