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
import { and, eq } from "drizzle-orm";
import {
  allergensTable,
  reservationNotificationsTable,
  reservationAllergensTable,
  reservationsTable,
  tableAvailabilityTable,
  tablesTable,
  timeSlotTable,
  usersTable,
} from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { romeDate } from "../helpers/date.ts";
import { getMockedDatabase } from "../helpers/db.ts";

// Exercise real DELETE /api/v1/bookings/:bookingId endpoint against isolated SQLite database.
vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

const { db: testDb, client, cleanup } = await getMockedDatabase();
const { SmtpEmailSender } = await import("#src/notifications/sender");
const mail = vi
  .spyOn(SmtpEmailSender.prototype, "send")
  .mockResolvedValue(undefined);
const { buildApp } = await import("#src/server");
const app = buildApp({ logger: false });

const TEST_PASSWORD = "test-password-cancel-106";
let passwordHash = "";

const futureDate = romeDate(5);
const pastDate = romeDate(-5);

async function resetFixture() {
  await resetTestDatabase(client);
  await testDb.insert(usersTable).values([
    {
      id: 1,
      email: "hiker1@example.test",
      passwordHash,
      name: "Alice",
      surname: "Hiker",
      type: "HIKER",
    },
    {
      id: 2,
      email: "hiker2@example.test",
      passwordHash,
      name: "Bob",
      surname: "Hiker",
      type: "HIKER",
    },
    {
      id: 3,
      email: "staff@example.test",
      passwordHash,
      name: "Charlie",
      surname: "Staff",
      type: "EMPLOYEE",
    },
    {
      id: 4,
      email: "warden@example.test",
      passwordHash,
      name: "Diane",
      surname: "Warden",
      type: "WARDEN",
    },
  ]);
  await testDb.insert(tablesTable).values([
    { id: 1, code: "T1", seats: 2 },
    { id: 2, code: "T2", seats: 4 },
    { id: 3, code: "T3", seats: 6 },
  ]);
  await testDb.insert(allergensTable).values({ id: 1, name: "Peanuts" });
  await testDb.insert(timeSlotTable).values([
    { id: 1, date: futureDate, from: "12:00", to: "13:00" },
    { id: 2, date: futureDate, from: "13:00", to: "14:00" },
    { id: 3, date: pastDate, from: "12:00", to: "13:00" },
  ]);
  await testDb.insert(tableAvailabilityTable).values([
    { slotId: 1, tableId: 1 },
    { slotId: 1, tableId: 2 },
    { slotId: 1, tableId: 3 },
    { slotId: 2, tableId: 1 },
    { slotId: 3, tableId: 1 },
  ]);
}

const emails: Record<number, string> = {
  1: "hiker1@example.test",
  2: "hiker2@example.test",
  3: "staff@example.test",
  4: "warden@example.test",
};

async function loginAs(userId: number): Promise<string> {
  return loginAndGetCookie(app, emails[userId], TEST_PASSWORD);
}

async function deleteBooking(bookingId: number | string, cookie?: string) {
  return app.inject({
    method: "DELETE",
    url: `/api/v1/bookings/${bookingId}`,
    headers: cookie ? { cookie } : {},
  });
}

beforeAll(async () => {
  passwordHash = await argon2.hash(TEST_PASSWORD);
  await resetFixture();
});

afterAll(async () => {
  await app.close();
  mail.mockRestore();
  cleanup();
});

beforeEach(async () => {
  mail.mockReset().mockResolvedValue(undefined);
  await resetFixture();
});

describe("MH-106: DELETE /api/v1/bookings/:bookingId — Cancel a booking API", () => {
  describe("Authentication & Authorization", () => {
    it("401: rejects unauthenticated requests", async () => {
      const res = await deleteBooking(1);
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toMatch(/authentication required/i);
    });

    it("403: rejects employee users", async () => {
      const employeeCookie = await loginAs(3);
      const res = await deleteBooking(1, employeeCookie);
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toMatch("Insufficient permissions");
    });

    it("allows a warden to cancel a booking and returns the staff booking shape", async () => {
      const createdAt = "2026-11-15 10:00:00";
      await testDb.insert(reservationsTable).values([
        {
          id: 60,
          userId: 1,
          slotId: 1,
          tableId: 1,
          partySize: 2,
          status: "PLACED",
          createdAt,
        },
        {
          id: 61,
          userId: 1,
          slotId: 1,
          tableId: 2,
          partySize: 3,
          status: "PLACED",
          createdAt,
        },
      ]);
      await testDb.insert(reservationAllergensTable).values({
        reservationId: 60,
        allergenId: 1,
      });

      const wardenCookie = await loginAs(4);
      const res = await deleteBooking(60, wardenCookie);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        bookingId: 60,
        status: "CANCELED",
        partySize: 5,
        description: null,
        allergens: [{ id: 1, name: "Peanuts" }],
        date: futureDate,
        slot: { id: 1, from: "12:00", to: "13:00" },
        hiker: {
          id: 1,
          name: "Alice",
          surname: "Hiker",
          phoneNumber: null,
          email: emails[1],
        },
        tables: [],
      });

      const canceledRows = await testDb
        .select()
        .from(reservationsTable)
        .where(
          and(
            eq(reservationsTable.userId, 1),
            eq(reservationsTable.slotId, 1),
          ),
        );
      expect(canceledRows).toHaveLength(2);
      expect(canceledRows.every((row) => row.status === "CANCELED")).toBe(true);

      const notifications = await testDb
        .select()
        .from(reservationNotificationsTable);
      expect(notifications).toHaveLength(1);
      expect(notifications[0]).toMatchObject({
        reservationId: 60,
        userId: 1,
        type: "CANCELLED",
        reason: null,
      });
      expect(mail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: emails[1],
          subject: expect.stringContaining("reservation #60 was cancelled"),
        }),
      );
    });

    it("rolls back a warden cancellation if its in-app notification cannot be saved", async () => {
      await testDb.insert(reservationsTable).values({
        id: 63,
        userId: 1,
        slotId: 1,
        tableId: 1,
        partySize: 2,
        status: "PLACED",
        createdAt: "2026-11-15 10:00:00",
      });
      await client.execute(`
        CREATE TRIGGER mh252_notifications_down
        BEFORE INSERT ON reservation_notifications
        BEGIN SELECT RAISE(ABORT, 'notifications are down'); END`);

      try {
        const res = await deleteBooking(63, await loginAs(4));
        const [reservation] = await testDb
          .select()
          .from(reservationsTable)
          .where(eq(reservationsTable.id, 63));

        expect(res.statusCode).toBe(500);
        expect(reservation.status).toBe("PLACED");
        expect(await testDb.select().from(reservationNotificationsTable)).toEqual([]);
        expect(mail).not.toHaveBeenCalled();
      } finally {
        await client.execute("DROP TRIGGER IF EXISTS mh252_notifications_down");
      }
    });

    it("shows the full party in notifications for a booking split across tables", async () => {
      const createdAt = "2026-11-15 10:00:00";
      await testDb.insert(reservationsTable).values([
        {
          id: 64,
          userId: 1,
          slotId: 1,
          tableId: 1,
          partySize: 1,
          status: "PLACED",
          createdAt,
        },
        {
          id: 65,
          userId: 1,
          slotId: 1,
          tableId: 2,
          partySize: 4,
          status: "PLACED",
          createdAt,
        },
      ]);

      const res = await deleteBooking(64, await loginAs(4));
      expect(res.statusCode).toBe(200);

      const notifications = await app.inject({
        method: "GET",
        url: "/api/v1/reservation-notifications",
        headers: { cookie: await loginAs(1) },
      });
      expect(notifications.statusCode).toBe(200);
      const [notification] = notifications.json();
      expect(notification.reservation).toMatchObject({
        partySize: 5,
        status: "CANCELED",
      });
      expect(notification.reservation.tableCode).toContain("T1");
      expect(notification.reservation.tableCode).toContain("T2");
      expect(mail).toHaveBeenCalledWith(
        expect.objectContaining({
          text: expect.stringContaining("party of 5"),
        }),
      );
    });

    it("accepts an optional cancellation reason and rejects reasons over 500 characters", async () => {
      await testDb.insert(reservationsTable).values({
        id: 62,
        userId: 1,
        slotId: 1,
        tableId: 1,
        partySize: 2,
        status: "PLACED",
        createdAt: "2026-11-15 10:00:00",
      });
      const wardenCookie = await loginAs(4);

      const invalid = await app.inject({
        method: "DELETE",
        url: "/api/v1/bookings/62",
        headers: { cookie: wardenCookie, "content-type": "application/json" },
        payload: { reason: "x".repeat(501) },
      });
      expect(invalid.statusCode).toBe(400);

      const valid = await app.inject({
        method: "DELETE",
        url: "/api/v1/bookings/62",
        headers: { cookie: wardenCookie, "content-type": "application/json" },
        payload: { reason: "Hut maintenance" },
      });
      expect(valid.statusCode).toBe(200);

      const [notification] = await testDb
        .select()
        .from(reservationNotificationsTable)
        .where(eq(reservationNotificationsTable.reservationId, 62));
      expect(notification.reason).toBe("Hut maintenance");
      expect(mail).toHaveBeenLastCalledWith(
        expect.objectContaining({
          text: expect.stringContaining("Reason: Hut maintenance"),
        }),
      );
    });
  });

  describe("Input Validation & Ownership", () => {
    it("400: rejects invalid, zero, or negative booking ID in path", async () => {
      const cookie = await loginAs(1);

      const resAlpha = await deleteBooking("abc", cookie);
      expect(resAlpha.statusCode).toBe(400);

      const resZero = await deleteBooking(0, cookie);
      expect(resZero.statusCode).toBe(400);

      const resNegative = await deleteBooking(-5, cookie);
      expect(resNegative.statusCode).toBe(400);

      const resFloat = await deleteBooking("1.5", cookie);
      expect(resFloat.statusCode).toBe(400);
    });

    it("404: rejects non-existent booking ID", async () => {
      const cookie = await loginAs(1);
      const res = await deleteBooking(99999, cookie);
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toMatch(/booking not found/i);
    });

    it("404: does not disclose or allow cancelling another hiker's booking", async () => {
      // Hiker 1 creates a booking
      await testDb.insert(reservationsTable).values({
        id: 10,
        userId: 1,
        slotId: 1,
        tableId: 1,
        partySize: 2,
        status: "PLACED",
        createdAt: "2026-11-15 10:00:00",
      });

      // Hiker 2 attempts to cancel hiker 1's booking
      const hiker2Cookie = await loginAs(2);
      const res = await deleteBooking(10, hiker2Cookie);
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toMatch(/booking not found/i);

      // Verify the booking remains untouched
      const [row] = await testDb
        .select()
        .from(reservationsTable)
        .where(eq(reservationsTable.id, 10));
      expect(row.status).toBe("PLACED");
    });
  });

  describe("Status & Time Cutoff Rules", () => {
    it("409: rejects a warden cancellation after the slot has started", async () => {
      await testDb.insert(reservationsTable).values({
        id: 23,
        userId: 1,
        slotId: 3,
        tableId: 1,
        partySize: 2,
        status: "PLACED",
        createdAt: "2026-11-05 10:00:00",
      });

      const wardenCookie = await loginAs(4);
      const res = await deleteBooking(23, wardenCookie);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatch(/time slot has already started/i);

      const [row] = await testDb
        .select()
        .from(reservationsTable)
        .where(eq(reservationsTable.id, 23));
      expect(row.status).toBe("PLACED");
    });

    it("409: rejects cancelling an already CANCELED booking", async () => {
      await testDb.insert(reservationsTable).values({
        id: 20,
        userId: 1,
        slotId: 1,
        tableId: 1,
        partySize: 2,
        status: "CANCELED",
        createdAt: "2026-11-15 10:00:00",
      });

      const cookie = await loginAs(1);
      const res = await deleteBooking(20, cookie);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatch(/only placed bookings/i);
    });

    it("409: rejects cancelling a FULFILLED booking", async () => {
      await testDb.insert(reservationsTable).values({
        id: 21,
        userId: 1,
        slotId: 1,
        tableId: 1,
        partySize: 2,
        status: "FULFILLED",
        createdAt: "2026-11-15 10:00:00",
      });

      const cookie = await loginAs(1);
      const res = await deleteBooking(21, cookie);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatch(/only placed bookings/i);
    });

    it("200: allows cancelling a PLACED booking even when the slot has already started or is in the past", async () => {
      // Slot 3 is on pastDate (5 days ago)
      await testDb.insert(reservationsTable).values({
        id: 22,
        userId: 1,
        slotId: 3,
        tableId: 1,
        partySize: 2,
        status: "PLACED",
        createdAt: "2026-11-05 10:00:00",
      });

      const cookie = await loginAs(1);
      const res = await deleteBooking(22, cookie);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ id: 22, status: "CANCELED" });
    });
  });

  describe("Successful Cancellation & Capacity Behavior", () => {
    it("sends a cancellation email with the booking details and allergens", async () => {
      await testDb.insert(reservationsTable).values({
        id: 29,
        userId: 1,
        slotId: 1,
        tableId: 1,
        partySize: 2,
        description: "Window seat",
        status: "PLACED",
        createdAt: "2026-11-15 10:00:00",
      });
      await testDb.insert(reservationAllergensTable).values({
        reservationId: 29,
        allergenId: 1,
      });

      const cookie = await loginAs(1);
      const res = await deleteBooking(29, cookie);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ id: 29, status: "CANCELED" });
      expect(mail).toHaveBeenCalledTimes(1);
      expect(mail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: emails[1],
          subject: "Booking canceled MH-29",
          text: expect.stringContaining(
            "Allergens: Peanuts. Details: Window seat",
          ),
        }),
      );
    });

    it("200: cancels a single-table booking and updates status to CANCELED", async () => {
      await testDb.insert(reservationsTable).values({
        id: 30,
        userId: 1,
        slotId: 1,
        tableId: 1,
        partySize: 2,
        status: "PLACED",
        createdAt: "2026-11-15 10:00:00",
      });

      const cookie = await loginAs(1);
      const res = await deleteBooking(30, cookie);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ id: 30, status: "CANCELED" });

      const [row] = await testDb
        .select()
        .from(reservationsTable)
        .where(eq(reservationsTable.id, 30));
      expect(row.status).toBe("CANCELED");
    });

    it("200: cancels all rows belonging to a multi-table split booking atomically", async () => {
      const createdAt = "2026-11-15 10:30:00";
      // Group of 8 split across table 2 (4 seats) and table 3 (4 seats)
      await testDb.insert(reservationsTable).values([
        {
          id: 40,
          userId: 1,
          slotId: 1,
          tableId: 2,
          partySize: 4,
          status: "PLACED",
          createdAt,
        },
        {
          id: 41,
          userId: 1,
          slotId: 1,
          tableId: 3,
          partySize: 4,
          status: "PLACED",
          createdAt,
        },
      ]);

      const cookie = await loginAs(1);
      // Hiker provides ID of the first reservation row in the logical booking group
      const res = await deleteBooking(40, cookie);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ id: 40, status: "CANCELED" });

      // Both reservation rows must now be CANCELED
      const rows = await testDb
        .select()
        .from(reservationsTable)
        .where(
          and(eq(reservationsTable.userId, 1), eq(reservationsTable.slotId, 1)),
        );
      expect(rows).toHaveLength(2);
      expect(rows[0].status).toBe("CANCELED");
      expect(rows[1].status).toBe("CANCELED");
    });

    it("200: frees seats for table availability and allows re-booking the same slot", async () => {
      // Slot 2 has only table 1 (2 seats).
      // First, hiker 1 reserves the 2 seats.
      const cookie = await loginAs(1);
      const bookRes = await app.inject({
        method: "POST",
        url: "/api/v1/bookings",
        headers: { cookie },
        payload: { slotId: 2, partySize: 2 },
      });
      expect(bookRes.statusCode).toBe(201);
      const bookingId = bookRes.json().reservations[0].reservationId;

      // Checking availability for slot 2 now shows 0 seats
      const availBefore = await app.inject({
        method: "GET",
        url: `/api/v1/availability?date=${futureDate}&partySize=2&slotId=2`,
      });
      expect(availBefore.statusCode).toBe(200);
      expect(availBefore.json().slots[0].availableSeats).toBe(0);
      expect(availBefore.json().slots[0].available).toBe(false);

      // Now hiker 1 cancels the booking
      const cancelRes = await deleteBooking(bookingId, cookie);
      expect(cancelRes.statusCode).toBe(200);

      // Checking availability shows the 2 seats are free again
      const availAfter = await app.inject({
        method: "GET",
        url: `/api/v1/availability?date=${futureDate}&partySize=2&slotId=2`,
      });
      expect(availAfter.statusCode).toBe(200);
      expect(availAfter.json().slots[0].availableSeats).toBe(2);
      expect(availAfter.json().slots[0].available).toBe(true);

      // Hiker 1 can book slot 2 again without hitting duplicate booking conflict (409)
      const rebookRes = await app.inject({
        method: "POST",
        url: "/api/v1/bookings",
        headers: { cookie },
        payload: { slotId: 2, partySize: 2 },
      });
      expect(rebookRes.statusCode).toBe(201);
    });

    it("500: returns internal server error on unexpected cancellation failure", async () => {
      const cancelModule = await import("#src/booking/services/cancel-booking");
      const spy = vi
        .spyOn(cancelModule, "cancelBookingWithDetails")
        .mockRejectedValueOnce(new Error("Unexpected failure"));

      try {
        const cookie = await loginAs(1);
        const res = await deleteBooking(1, cookie);

        expect(res.statusCode).toBe(500);
        expect(res.json()).toEqual({ error: "Internal server error" });
      } finally {
        spy.mockRestore();
      }
    });
  });
});
