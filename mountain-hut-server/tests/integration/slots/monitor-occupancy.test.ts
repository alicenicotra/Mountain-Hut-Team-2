import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Client } from "@libsql/client";
import argon2 from "argon2";
import { tablesTable, usersTable } from "#src/db/schema";
import { todayString } from "#src/slots/slot-rules";
import { resetTestDatabase } from "../../test-database.ts";

// MH-200: exercise the real HTTP routes, booking services and SQLite queries.
// Only the database connection and external email delivery are replaced.
vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return {
    db,
    __integrationTestClient: client,
    __integrationTestCleanup: cleanup,
  };
});

const { db } = await import("#src/db/database");
const { __integrationTestClient: client, __integrationTestCleanup: cleanup } =
  (await import("#src/db/database")) as unknown as {
    __integrationTestClient: Client;
    __integrationTestCleanup: () => void;
  };
const { SmtpEmailSender } = await import("#src/notifications/sender");
const { buildApp } = await import("#src/server");
const app = buildApp({ logger: false });

const PASSWORD = "test-password-for-occupancy";
const TABLES = [
  { id: 1, code: "T1", seats: 4 },
  { id: 2, code: "T2", seats: 6 },
];

function dayFromToday(offset: number) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return todayString(date);
}

const DAY = dayFromToday(10);
const NEXT_DAY = dayFromToday(11);
const OUTSIDE_DAY = dayFromToday(12);

interface Slot {
  id: number;
  date: string;
  from: string;
  to: string;
  totalSeats: number;
  tables: { id: number; code: string; seats: number; booked: number }[];
}

interface Booking {
  reservations: { reservationId: number; tableId: number; seats: number }[];
}

let passwordHash: string;
let employeeCookie: string;
let hikerCookie: string;
let secondHikerCookie: string;

async function login(email: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password: PASSWORD },
  });
  expect(response.statusCode).toBe(200);
  const cookie = [response.headers["set-cookie"]]
    .flat()
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.split(";")[0])
    .join("; ");
  expect(cookie).not.toBe("");
  return cookie;
}

beforeAll(async () => {
  vi.spyOn(SmtpEmailSender.prototype, "send").mockResolvedValue(undefined);
  await app.ready();
  passwordHash = await argon2.hash(PASSWORD);
});

beforeEach(async () => {
  await resetTestDatabase(client);
  await db.insert(tablesTable).values(TABLES);
  await db.insert(usersTable).values([
    {
      email: "employee@occupancy.test",
      name: "Test",
      surname: "Employee",
      passwordHash,
      type: "EMPLOYEE",
    },
    {
      email: "hiker@occupancy.test",
      name: "Test",
      surname: "Hiker",
      passwordHash,
      type: "HIKER",
    },
    {
      email: "second@occupancy.test",
      name: "Second",
      surname: "Hiker",
      passwordHash,
      type: "HIKER",
    },
  ]);
  employeeCookie = await login("employee@occupancy.test");
  hikerCookie = await login("hiker@occupancy.test");
  secondHikerCookie = await login("second@occupancy.test");
});

afterAll(async () => {
  try {
    await app.close();
  } finally {
    vi.restoreAllMocks();
    client.close();
    cleanup();
  }
});

async function createSlot(
  overrides: {
    date?: string;
    from?: string;
    to?: string;
    tableIds?: number[];
  } = {},
): Promise<number> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/slots",
    headers: { cookie: employeeCookie },
    payload: {
      date: DAY,
      from: "12:00",
      to: "13:00",
      tableIds: [1, 2],
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

function book(slotId: number, partySize: number, cookie = hikerCookie) {
  return app.inject({
    method: "POST",
    url: "/api/v1/bookings",
    headers: { cookie },
    payload: { slotId, partySize },
  });
}

async function placeBooking(
  slotId: number,
  partySize: number,
  cookie = hikerCookie,
) {
  const response = await book(slotId, partySize, cookie);
  expect(response.statusCode).toBe(201);
  return response.json<Booking>();
}

async function listSlots(from = DAY, to = DAY): Promise<Slot[]> {
  const response = await app.inject({
    method: "GET",
    url: `/api/v1/slots?from=${from}&to=${to}`,
    headers: { cookie: employeeCookie },
  });
  expect(response.statusCode).toBe(200);
  return response.json<Slot[]>();
}

async function getSlot(id: number): Promise<Slot> {
  const response = await app.inject({
    method: "GET",
    url: `/api/v1/slots/${id}`,
    headers: { cookie: employeeCookie },
  });
  expect(response.statusCode).toBe(200);
  return response.json<Slot>();
}

function expectOccupancy(
  slot: Slot,
  total: number,
  booked: number,
  free: number,
) {
  expect(slot.totalSeats).toBe(total);
  expect(slot.tables.reduce((sum, table) => sum + table.seats, 0)).toBe(total);
  expect(slot.tables.reduce((sum, table) => sum + table.booked, 0)).toBe(
    booked,
  );
  expect(
    slot.tables.reduce((sum, table) => sum + table.seats - table.booked, 0),
  ).toBe(free);
  for (const table of slot.tables) {
    expect(table.booked).toBeGreaterThanOrEqual(0);
    expect(table.booked).toBeLessThanOrEqual(table.seats);
  }
}

describe("MH-200 - Monitor occupancy integration", () => {
  it("rejects invalid date ranges without affecting occupancy", async () => {
    const slotId = await createSlot();
    await placeBooking(slotId, 3);
    const before = await listSlots();

    for (const query of [
      `from=${NEXT_DAY}&to=${DAY}`,
      `from=${DAY}`,
      `to=${DAY}`,
      `from=invalid&to=${DAY}`,
    ]) {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/slots?${query}`,
        headers: { cookie: employeeCookie },
      });
      expect(response.statusCode).toBe(400);
    }

    expect(await listSlots()).toEqual(before);
  });

  it("returns 400 for invalid slot IDs", async () => {
    for (const id of ["0", "-1", "abc", "1.5"]) {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/slots/${id}`,
        headers: { cookie: employeeCookie },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: "Invalid path parameters",
      });
    }
  });

  it("returns 404 for an unknown slot without affecting existing occupancy", async () => {
    const slotId = await createSlot();
    await placeBooking(slotId, 3);
    const before = await getSlot(slotId);

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/slots/${slotId + 9999}`,
      headers: { cookie: employeeCookie },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Time slot not found" });
    expect(await getSlot(slotId)).toEqual(before);
  });

  it("returns empty, unbooked and zero-capacity slots within the selected date range", async () => {
    expect(await listSlots(DAY, NEXT_DAY)).toEqual([]);
    await createSlot({ date: OUTSIDE_DAY });
    const emptyId = await createSlot({ date: NEXT_DAY, tableIds: [] });
    const regularId = await createSlot();

    const slots = await listSlots(DAY, NEXT_DAY);
    expect(slots.map((slot) => slot.id)).toEqual([regularId, emptyId]);
    expectOccupancy(slots[0], 10, 0, 10);
    expect(slots[0].tables).toEqual(
      TABLES.map((table) => ({ ...table, booked: 0 })),
    );
    expectOccupancy(slots[1], 0, 0, 0);
    expect(slots[1].tables).toEqual([]);
  });

  it("aggregates bookings across hikers and tables without leaking into another slot", async () => {
    const lunch = await createSlot();
    const dinner = await createSlot({ from: "19:00", to: "20:00" });
    const first = await placeBooking(lunch, 7);
    const second = await placeBooking(lunch, 2, secondHikerCookie);
    await placeBooking(dinner, 3);

    expect(first.reservations).toHaveLength(2);
    const slots = await listSlots();
    expect(slots.map((slot) => slot.id)).toEqual([lunch, dinner]);
    expectOccupancy(slots[0], 10, 9, 1);
    expectOccupancy(slots[1], 10, 3, 7);
    for (const table of slots[0].tables) {
      const booked = [...first.reservations, ...second.reservations]
        .filter((row) => row.tableId === table.id)
        .reduce((sum, row) => sum + row.seats, 0);
      expect(table.booked).toBe(booked);
    }
    expect(await getSlot(lunch)).toEqual(slots[0]);
  });

  it("shows a fully booked slot and does not change occupancy after a rejected booking", async () => {
    const slotId = await createSlot();
    await placeBooking(slotId, 10);
    const [full] = await listSlots();
    expectOccupancy(full, 10, 10, 0);

    const rejected = await book(slotId, 1, secondHikerCookie);
    expect(rejected.statusCode).toBe(409);
    expect(await listSlots()).toEqual([full]);
  });

  it("releases every table in a canceled booking while preserving other bookings", async () => {
    const slotId = await createSlot();
    const first = await placeBooking(slotId, 7);
    const second = await placeBooking(slotId, 2, secondHikerCookie);
    expectOccupancy((await listSlots())[0], 10, 9, 1);

    const canceled = await app.inject({
      method: "DELETE",
      url: `/api/v1/bookings/${first.reservations[0].reservationId}`,
      headers: { cookie: hikerCookie },
    });
    expect(canceled.statusCode).toBe(200);
    const [remaining] = await listSlots();
    expectOccupancy(remaining, 10, 2, 8);
    for (const table of remaining.tables) {
      expect(table.booked).toBe(
        second.reservations
          .filter((row) => row.tableId === table.id)
          .reduce((sum, row) => sum + row.seats, 0),
      );
    }
  });

  it("updates occupancy after resizing and moving a booking to a different slot", async () => {
    const lunch = await createSlot();
    const dinner = await createSlot({ from: "19:00", to: "20:00" });
    const booking = await placeBooking(lunch, 7);
    await placeBooking(dinner, 2, secondHikerCookie);
    const url = `/api/v1/bookings/${booking.reservations[0].reservationId}`;
    const before = await listSlots();
    expectOccupancy(before[0], 10, 7, 3);
    expectOccupancy(before[1], 10, 2, 8);

    const resized = await app.inject({
      method: "PATCH",
      url,
      headers: { cookie: hikerCookie },
      payload: { partySize: 4 },
    });
    expect(resized.statusCode).toBe(200);
    expectOccupancy((await listSlots())[0], 10, 4, 6);

    const moved = await app.inject({
      method: "PATCH",
      url,
      headers: { cookie: hikerCookie },
      payload: { slotId: dinner },
    });
    expect(moved.statusCode).toBe(200);
    const after = await listSlots();
    expectOccupancy(after[0], 10, 0, 10);
    expectOccupancy(after[1], 10, 6, 4);
  });
});
