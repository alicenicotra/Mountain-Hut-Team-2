import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";
import { buildApp } from "#src/server";
import {
  reservationNotificationsTable,
  reservationsTable,
  tableAvailabilityTable,
  tablesTable,
  timeSlotTable,
} from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { romeDate } from "../helpers/date.ts";
import { getMockedDatabase } from "../helpers/db.ts";
import { seedUser, TEST_PASSWORD } from "../../utils.ts";

// MH-252: integration tests for story MH-15 "As a warden I want to cancel a reservation".
// They go through the real endpoints only, from the hiker booking to what everyone sees after
// the warden cancels it: the staff list (MH-13), the free seats, the hiker's bookings and
// notifications (MH-14) and the waiting list (MH-16).
// Course issue #60: only the warden deletes, and no late change. Issue #41: the hiker is emailed.

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

const { db: testDb, client, cleanup } = await getMockedDatabase();
const { SmtpEmailSender } = await import("#src/notifications/sender");
const mail = vi
  .spyOn(SmtpEmailSender.prototype, "send")
  .mockResolvedValue(undefined);
const app = await buildApp({ logger: false });

const ANNA = 1; // hiker who books
const BEN = 2; // another hiker
const CARLA = 3; // employee
const DARIO = 4; // warden
const EMAILS: Record<number, string> = {
  [ANNA]: "anna@example.test",
  [BEN]: "ben@example.test",
  [CARLA]: "carla@example.test",
  [DARIO]: "dario@example.test",
};

const day = romeDate(5);
const LUNCH = 1; // 12:00-13:00 on `day`, 6 seats (T1 4 + T2 2)
const WINTER_LUNCH = 2; // 12:00-13:00 on 15 January 2027, Rome is UTC+1
const WINTER_DAY = "2027-01-15";

async function resetFixture() {
  await resetTestDatabase(client);
  await seedUser(testDb, {
    id: ANNA,
    email: EMAILS[ANNA],
    name: "Anna",
    surname: "Rossi",
    type: "HIKER",
  });
  await seedUser(testDb, {
    id: BEN,
    email: EMAILS[BEN],
    name: "Ben",
    surname: "Bianchi",
    type: "HIKER",
  });
  await seedUser(testDb, {
    id: CARLA,
    email: EMAILS[CARLA],
    name: "Carla",
    surname: "Staff",
    type: "EMPLOYEE",
  });
  await seedUser(testDb, {
    id: DARIO,
    email: EMAILS[DARIO],
    name: "Dario",
    surname: "Warden",
    type: "WARDEN",
  });
  await testDb.insert(tablesTable).values([
    { id: 1, code: "T1", seats: 4 },
    { id: 2, code: "T2", seats: 2 },
  ]);
  await testDb.insert(timeSlotTable).values([
    { id: LUNCH, date: day, from: "12:00", to: "13:00" },
    { id: WINTER_LUNCH, date: WINTER_DAY, from: "12:00", to: "13:00" },
  ]);
  await testDb.insert(tableAvailabilityTable).values([
    { slotId: LUNCH, tableId: 1 },
    { slotId: LUNCH, tableId: 2 },
    { slotId: WINTER_LUNCH, tableId: 1 },
  ]);
}

function loginAs(userId: number) {
  return loginAndGetCookie(app, EMAILS[userId], TEST_PASSWORD);
}

// The confirmation email of a booking is sent after the answer: let it go before counting emails
async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

// A hiker books through the real endpoint; returns the booking id the staff list shows
async function hikerBooks(userId: number, partySize: number, slotId = LUNCH) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/bookings",
    headers: { cookie: await loginAs(userId) },
    payload: { slotId, partySize },
  });
  expect(res.statusCode).toBe(201);
  await settle();
  const booking = (await staffList(await loginAs(DARIO))).find(
    (item: { hiker: { id: number }; status: string }) =>
      item.hiker.id === userId && item.status === "PLACED",
  );
  expect(booking).toBeDefined();
  return booking.bookingId as number;
}

async function staffList(cookie: string) {
  const res = await app.inject({
    method: "GET",
    url: `/api/v1/bookings?from=${day}&to=${day}`,
    headers: { cookie },
  });
  expect(res.statusCode).toBe(200);
  return res.json();
}

// What #144 sends: no body (and no content type) without a reason, JSON with one
function wardenCancels(bookingId: number, cookie: string, body?: object) {
  return app.inject({
    method: "DELETE",
    url: `/api/v1/bookings/${bookingId}`,
    headers: body ? { cookie, "content-type": "application/json" } : { cookie },
    ...(body ? { payload: body } : {}),
  });
}

async function freeSeats(slotId = LUNCH) {
  const res = await app.inject({
    method: "GET",
    url: `/api/v1/availability?date=${day}&slotId=${slotId}`,
  });
  expect(res.statusCode).toBe(200);
  return res.json().slots[0].availableSeats as number;
}

async function rowsOf(bookingId: number) {
  const [first] = await testDb
    .select()
    .from(reservationsTable)
    .where(eq(reservationsTable.id, bookingId));
  return testDb
    .select()
    .from(reservationsTable)
    .where(eq(reservationsTable.createdAt, first.createdAt));
}

async function notificationsOf(userId: number) {
  const res = await app.inject({
    method: "GET",
    url: "/api/v1/reservation-notifications",
    headers: { cookie: await loginAs(userId) },
  });
  expect(res.statusCode).toBe(200);
  return res.json();
}

beforeAll(async () => {
  await app.ready();
});

beforeEach(async () => {
  mail.mockReset().mockResolvedValue(undefined);
  await resetFixture();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await app.close();
  mail.mockRestore();
  client.close();
  cleanup();
});

describe("MH-252: story MH-15, the warden cancels a reservation", () => {
  describe("what everyone sees after the cancellation", () => {
    it("the reservation is canceled for the staff, its seats are free and the hiker is told why", async () => {
      const bookingId = await hikerBooks(ANNA, 2);
      expect(await freeSeats()).toBe(4);
      mail.mockClear();

      const warden = await loginAs(DARIO);
      const res = await wardenCancels(bookingId, warden, {
        reason: "The hut kitchen is closed for maintenance",
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        bookingId,
        status: "CANCELED",
        tables: [],
      });

      // staff list (MH-13): still listed, as canceled and without tables
      const listed = (await staffList(warden)).filter(
        (item: { bookingId: number }) => item.bookingId === bookingId,
      );
      expect(listed).toEqual([
        expect.objectContaining({ status: "CANCELED", tables: [] }),
      ]);

      // the two seats are free again and another hiker can take them
      expect(await freeSeats()).toBe(6);
      await hikerBooks(BEN, 6);

      // the hiker sees it canceled among their bookings
      const mine = await app.inject({
        method: "GET",
        url: "/api/v1/bookings/mine",
        headers: { cookie: await loginAs(ANNA) },
      });
      expect(mine.statusCode).toBe(200);
      expect(mine.json()).toEqual([
        expect.objectContaining({ id: bookingId, status: "CANCELED" }),
      ]);

      // in-app notification with the reason (MH-14), for that hiker only
      expect(await notificationsOf(ANNA)).toEqual([
        expect.objectContaining({
          reservationId: bookingId,
          type: "CANCELLED",
          reason: "The hut kitchen is closed for maintenance",
          read: false,
        }),
      ]);
      expect(await notificationsOf(BEN)).toEqual([]);

      // and an email (course issue #41)
      expect(mail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: EMAILS[ANNA],
          text: expect.stringContaining(
            "Reason: The hut kitchen is closed for maintenance",
          ),
        }),
      );
    });

    it("a reason is optional: without one the hiker is still notified", async () => {
      const bookingId = await hikerBooks(ANNA, 2);
      mail.mockClear();

      const res = await wardenCancels(bookingId, await loginAs(DARIO));

      expect(res.statusCode).toBe(200);
      expect(await notificationsOf(ANNA)).toEqual([
        expect.objectContaining({
          reservationId: bookingId,
          type: "CANCELLED",
          reason: null,
        }),
      ]);
      expect(mail).toHaveBeenCalledTimes(1);
      expect(mail).toHaveBeenCalledWith(
        expect.objectContaining({ to: EMAILS[ANNA] }),
      );
    });

    it("canceling twice fails the second time and notifies the hiker only once", async () => {
      const bookingId = await hikerBooks(ANNA, 2);
      mail.mockClear();
      const warden = await loginAs(DARIO);

      expect((await wardenCancels(bookingId, warden)).statusCode).toBe(200);
      const again = await wardenCancels(bookingId, warden);

      expect(again.statusCode).toBe(409);
      expect(await notificationsOf(ANNA)).toHaveLength(1);
      expect(mail).toHaveBeenCalledTimes(1);
      expect(await freeSeats()).toBe(6);
    });
  });

  describe("who can cancel (course issue #60)", () => {
    it("an employee cannot, and the reservation stays as it was", async () => {
      const bookingId = await hikerBooks(ANNA, 2);
      mail.mockClear();

      const res = await wardenCancels(bookingId, await loginAs(CARLA), {
        reason: "No",
      });

      expect(res.statusCode).toBe(403);
      expect((await rowsOf(bookingId)).map((row) => row.status)).toEqual([
        "PLACED",
      ]);
      expect(await freeSeats()).toBe(4);
      expect(await notificationsOf(ANNA)).toEqual([]);
      expect(mail).not.toHaveBeenCalled();
    });

    it("another hiker cannot cancel someone else's reservation", async () => {
      const bookingId = await hikerBooks(ANNA, 2);

      const res = await wardenCancels(bookingId, await loginAs(BEN));

      expect(res.statusCode).toBe(404);
      expect((await rowsOf(bookingId)).map((row) => row.status)).toEqual([
        "PLACED",
      ]);
    });
  });

  describe("the request the UI sends", () => {
    it("accepts a reason of exactly 500 characters, the limit of the UI", async () => {
      const bookingId = await hikerBooks(ANNA, 2);
      const reason = "r".repeat(500);

      const res = await wardenCancels(bookingId, await loginAs(DARIO), {
        reason,
      });

      expect(res.statusCode).toBe(200);
      expect((await notificationsOf(ANNA))[0].reason).toBe(reason);
    });

    it("rejects unknown fields and leaves the reservation untouched", async () => {
      const bookingId = await hikerBooks(ANNA, 2);
      mail.mockClear();

      const res = await wardenCancels(bookingId, await loginAs(DARIO), {
        reason: "Closed",
        notifyHiker: false,
      });

      expect(res.statusCode).toBe(400);
      expect((await rowsOf(bookingId)).map((row) => row.status)).toEqual([
        "PLACED",
      ]);
      expect(await notificationsOf(ANNA)).toEqual([]);
      expect(mail).not.toHaveBeenCalled();
    });
  });

  describe("the freed seats go to the waiting list (MH-16)", () => {
    it("offers them to the waiting hiker and holds them until the offer ends", async () => {
      const bookingId = await hikerBooks(ANNA, 5); // 1 seat left out of 6
      const ben = await loginAs(BEN);
      const joined = await app.inject({
        method: "POST",
        url: "/api/v1/waiting-list",
        headers: { cookie: ben },
        payload: { slotId: LUNCH, partySize: 3 },
      });
      expect(joined.statusCode).toBe(201);

      const before = Date.now();
      expect(
        (await wardenCancels(bookingId, await loginAs(DARIO))).statusCode,
      ).toBe(200);

      const mine = await app.inject({
        method: "GET",
        url: "/api/v1/waiting-list/mine",
        headers: { cookie: ben },
      });
      expect(mine.statusCode).toBe(200);
      const [entry] = mine.json();
      expect(entry).toMatchObject({
        id: joined.json().id,
        status: "OFFERED",
        partySize: 3,
      });
      // course issue #65: 6 hours to accept, at most until the slot starts
      const expiresAt = new Date(entry.offerExpiresAt).getTime();
      expect(expiresAt).toBeGreaterThan(before);
      expect(expiresAt).toBeLessThanOrEqual(Date.now() + 6 * 60 * 60 * 1000);

      // the 3 offered seats are held: only 3 of the 6 are free for everyone else
      expect(await freeSeats()).toBe(3);
    });
  });

  // Found by Davide while testing #144 with #146 (MH-254). These fail until MH-242 fixes them.
  describe("known issues of the cancellation API", () => {
    it("the notification of a reservation split over two tables shows the whole party", async () => {
      const bookingId = await hikerBooks(ANNA, 5); // 4 at T1 + 1 at T2
      expect(await rowsOf(bookingId)).toHaveLength(2);

      expect(
        (await wardenCancels(bookingId, await loginAs(DARIO))).statusCode,
      ).toBe(200);

      const [notification] = await notificationsOf(ANNA);
      expect(notification.reservation).toMatchObject({
        partySize: 5,
        status: "CANCELED",
      });
    });

    it("never answers with an error after the reservation was canceled", async () => {
      const bookingId = await hikerBooks(ANNA, 2);
      // the in-app notification cannot be stored
      await client.execute(`
        CREATE TRIGGER mh252_notifications_down BEFORE INSERT ON reservation_notifications
        BEGIN SELECT RAISE(ABORT, 'notifications are down'); END`);

      try {
        const res = await wardenCancels(bookingId, await loginAs(DARIO));
        const [row] = await rowsOf(bookingId);

        // either it worked, or nothing changed and the warden can try again
        expect([
          { statusCode: 200, status: "CANCELED" },
          { statusCode: 500, status: "PLACED" },
        ]).toContainEqual({ statusCode: res.statusCode, status: row.status });
      } finally {
        await client.execute("DROP TRIGGER IF EXISTS mh252_notifications_down");
      }
    });
  });

  describe("no late change: the slot start is checked in Rome time", () => {
    async function winterBooking() {
      await testDb.insert(reservationsTable).values({
        id: 50,
        userId: ANNA,
        slotId: WINTER_LUNCH,
        tableId: 1,
        partySize: 2,
        status: "PLACED",
        createdAt: "2027-01-10 09:00:00",
      });
      return 50;
    }

    // 12:00 in Rome in January is 11:00 UTC
    it.each([
      [
        "one minute before the slot starts",
        "2027-01-15T10:59:00Z",
        200,
        "CANCELED",
      ],
      ["when the slot starts", "2027-01-15T11:00:00Z", 409, "PLACED"],
      [
        "one minute after the slot started",
        "2027-01-15T11:01:00Z",
        409,
        "PLACED",
      ],
    ])("%s", async (_label, now, statusCode, status) => {
      const bookingId = await winterBooking();
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(now));

      const res = await wardenCancels(bookingId, await loginAs(DARIO));

      expect(res.statusCode).toBe(statusCode);
      expect((await rowsOf(bookingId)).map((row) => row.status)).toEqual([
        status,
      ]);
    });
  });
});
