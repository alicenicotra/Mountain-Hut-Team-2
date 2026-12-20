import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { StatusCodes } from "http-status-codes";

import { buildApp } from "#src/server";
import {
  tablesTable,
  tableAvailabilityTable,
  timeSlotTable,
} from "#src/db/schema";
import { emailSender } from "#src/notifications/sender";
import type { FullUser } from "#src/users/user-repository";
import { getMockedDatabase } from "../helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import {
  formatHutDate,
  seedRandomUserWithRole,
  TEST_PASSWORD,
} from "../../utils.ts";

// ------ initialize app and mock database
vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});
const { db: testDb, client, cleanup } = await getMockedDatabase();
const app = await buildApp({ logger: false });

// ------ shared variables
let hiker: FullUser;
let otherHiker: FullUser;
let employee: FullUser;
let warden: FullUser;

let hikerCookie = "";
let otherHikerCookie = "";
let employeeCookie = "";
let wardenCookie = "";

beforeAll(async () => await app.ready());

const sendEmail = vi.spyOn(emailSender, "send");

beforeEach(async () => {
  sendEmail.mockReset().mockResolvedValue(undefined);
  await resetTestDatabase(client);

  hiker = await seedRandomUserWithRole(testDb, "HIKER");
  otherHiker = await seedRandomUserWithRole(testDb, "HIKER", "OTHER_HIKER");
  employee = await seedRandomUserWithRole(testDb, "EMPLOYEE");
  warden = await seedRandomUserWithRole(testDb, "WARDEN");

  hikerCookie = await loginAndGetCookie(app, hiker.email!, TEST_PASSWORD);
  otherHikerCookie = await loginAndGetCookie(
    app,
    otherHiker.email!,
    TEST_PASSWORD,
  );
  employeeCookie = await loginAndGetCookie(app, employee.email!, TEST_PASSWORD);
  wardenCookie = await loginAndGetCookie(app, warden.email!, TEST_PASSWORD);
});

afterAll(async () => {
  await app.close();
  client.close();
  cleanup();
});

async function seedSlotsAndTables() {
  const [t2, t4] = await testDb
    .insert(tablesTable)
    .values([
      { code: "T2", seats: 2 },
      { code: "T4", seats: 4 },
    ])
    .returning();

  const [slot1, slot2] = await testDb
    .insert(timeSlotTable)
    .values([
      { date: formatHutDate(4), from: "19:00", to: "21:00" },
      { date: formatHutDate(5), from: "19:00", to: "21:00" },
    ])
    .returning();

  await testDb.insert(tableAvailabilityTable).values([
    { slotId: slot1.id, tableId: t2.id },
    { slotId: slot1.id, tableId: t4.id },
    { slotId: slot2.id, tableId: t2.id },
    { slotId: slot2.id, tableId: t4.id },
  ]);

  return { t2, t4, slot1, slot2 };
}

async function createBookingAsHiker(
  cookie: string,
  slotId: number,
  partySize: number,
): Promise<number> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/bookings",
    headers: { cookie },
    payload: { slotId, partySize },
  });
  expect(res.statusCode).toBe(StatusCodes.CREATED);
  return res.json().reservations[0].reservationId as number;
}

describe("Reservation notifications", () => {
  it("creates a notification when an employee modifies a hiker's reservation and lets the hiker mark it as read", async () => {
    const { slot1 } = await seedSlotsAndTables();

    const reservationId = await createBookingAsHiker(hikerCookie, slot1.id, 2);

    // Employee modifies the reservation
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${reservationId}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 4, description: "Window seat" },
    });
    expect(patchRes.statusCode).toBe(StatusCodes.OK);

    // Hiker retrieves notifications
    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
      headers: { cookie: hikerCookie },
    });
    expect(listRes.statusCode).toBe(StatusCodes.OK);

    const notifications = listRes.json();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      reservationId,
      type: "MODIFIED",
      read: false,
      reason: null,
      changes: [
        { field: "partySize", before: "2", after: "4" },
        { field: "table", before: "T2", after: "T4" },
        { field: "description", before: null, after: "Window seat" },
      ],
      reservation: {
        id: reservationId,
        date: slot1.date,
        from: slot1.from,
        to: slot1.to,
        tableCode: "T4",
        partySize: 4,
        status: "PLACED",
      },
    });
    expect(typeof notifications[0].createdAt).toBe("string");

    // Hiker marks the notification as read
    const notificationId = notifications[0].id;
    const readRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/reservation-notifications/${notificationId}/read`,
      headers: { cookie: hikerCookie },
    });
    expect(readRes.statusCode).toBe(StatusCodes.OK);
    expect(readRes.json()).toEqual({ id: notificationId, read: true });

    // Notification is now marked as read
    const afterReadRes = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
      headers: { cookie: hikerCookie },
    });
    expect(afterReadRes.statusCode).toBe(StatusCodes.OK);
    expect(afterReadRes.json()).toHaveLength(1);
    expect(afterReadRes.json()[0].read).toBe(true);
  });

  it("orders notifications newest-first and filters by unreadOnly", async () => {
    const { slot1, slot2 } = await seedSlotsAndTables();

    const reservationId = await createBookingAsHiker(hikerCookie, slot1.id, 2);

    // First modification
    const firstPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${reservationId}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 4 },
    });
    expect(firstPatch.statusCode).toBe(StatusCodes.OK);

    // Second modification
    const secondPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${reservationId}`,
      headers: { cookie: employeeCookie },
      payload: { slotId: slot2.id },
    });
    expect(secondPatch.statusCode).toBe(StatusCodes.OK);

    const allRes = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
      headers: { cookie: hikerCookie },
    });
    expect(allRes.statusCode).toBe(StatusCodes.OK);
    const all = allRes.json();
    expect(all).toHaveLength(2);
    // Newest first (higher id / second modification first)
    expect(all[0].id).toBeGreaterThan(all[1].id);
    expect(all[0].changes).toEqual([
      {
        field: "date",
        before: slot1.date,
        after: slot2.date,
      },
    ]);

    // Mark the older notification as read
    const markOlderRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/reservation-notifications/${all[1].id}/read`,
      headers: { cookie: hikerCookie },
    });
    expect(markOlderRes.statusCode).toBe(StatusCodes.OK);

    const unreadOnlyRes = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications?unreadOnly=true",
      headers: { cookie: hikerCookie },
    });
    expect(unreadOnlyRes.statusCode).toBe(StatusCodes.OK);
    expect(unreadOnlyRes.json()).toHaveLength(1);
    expect(unreadOnlyRes.json()[0].id).toBe(all[0].id);

    const includeReadRes = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications?unreadOnly=false",
      headers: { cookie: hikerCookie },
    });
    expect(includeReadRes.statusCode).toBe(StatusCodes.OK);
    expect(includeReadRes.json()).toHaveLength(2);
  });

  it("restricts notification endpoints to authenticated hikers only", async () => {
    const { slot1 } = await seedSlotsAndTables();

    const reservationId = await createBookingAsHiker(hikerCookie, slot1.id, 2);

    await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${reservationId}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 4 },
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
      headers: { cookie: hikerCookie },
    });
    const notificationId = listRes.json()[0].id;

    // Unauthenticated -> 401
    const unauthList = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
    });
    expect(unauthList.statusCode).toBe(StatusCodes.UNAUTHORIZED);

    const unauthRead = await app.inject({
      method: "PATCH",
      url: `/api/v1/reservation-notifications/${notificationId}/read`,
    });
    expect(unauthRead.statusCode).toBe(StatusCodes.UNAUTHORIZED);

    // Staff roles (EMPLOYEE and WARDEN) -> 403
    for (const staffCookie of [employeeCookie, wardenCookie]) {
      const staffList = await app.inject({
        method: "GET",
        url: "/api/v1/reservation-notifications",
        headers: { cookie: staffCookie },
      });
      expect(staffList.statusCode).toBe(StatusCodes.FORBIDDEN);

      const staffRead = await app.inject({
        method: "PATCH",
        url: `/api/v1/reservation-notifications/${notificationId}/read`,
        headers: { cookie: staffCookie },
      });
      expect(staffRead.statusCode).toBe(StatusCodes.FORBIDDEN);
    }
  });

  it("isolates notifications per hiker and handles missing or invalid IDs", async () => {
    const { slot1 } = await seedSlotsAndTables();

    const reservationId = await createBookingAsHiker(hikerCookie, slot1.id, 2);

    await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${reservationId}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 4 },
    });

    const hikerList = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
      headers: { cookie: hikerCookie },
    });
    const notificationId = hikerList.json()[0].id;

    // Another hiker cannot see or mark the notification as read
    const otherList = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
      headers: { cookie: otherHikerCookie },
    });
    expect(otherList.statusCode).toBe(StatusCodes.OK);
    expect(otherList.json()).toEqual([]);

    const otherRead = await app.inject({
      method: "PATCH",
      url: `/api/v1/reservation-notifications/${notificationId}/read`,
      headers: { cookie: otherHikerCookie },
    });
    expect(otherRead.statusCode).toBe(StatusCodes.NOT_FOUND);

    // Verify the original hiker's notification is still unread
    const stillUnread = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
      headers: { cookie: hikerCookie },
    });
    expect(stillUnread.json()[0].read).toBe(false);

    // Non-existent notification ID -> 404
    const missingRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/reservation-notifications/999999/read",
      headers: { cookie: hikerCookie },
    });
    expect(missingRes.statusCode).toBe(StatusCodes.NOT_FOUND);

    // Invalid notification ID -> 400
    for (const badId of ["abc", "0", "-1"]) {
      const invalidRes = await app.inject({
        method: "PATCH",
        url: `/api/v1/reservation-notifications/${badId}/read`,
        headers: { cookie: hikerCookie },
      });
      expect(invalidRes.statusCode).toBe(StatusCodes.BAD_REQUEST);
    }
  });
});
