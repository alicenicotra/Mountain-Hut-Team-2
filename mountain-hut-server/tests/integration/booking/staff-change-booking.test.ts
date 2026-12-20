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
  allergensTable,
  reservationAllergensTable,
  reservationsTable,
  tableAvailabilityTable,
  tablesTable,
  timeSlotTable,
  waitingListTable,
} from "#src/db/schema";
import { getMockedDatabase } from "../helpers/db.ts";
import { emailSender } from "#src/notifications/sender";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import {
  formatHutDate,
  seedRandomUserWithRole,
  TEST_PASSWORD,
} from "../../utils.ts";
import type { FullUser } from "#src/users/user-repository";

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

let hikerCookie = "";
let otherHikerCookie = "";
let employeeCookie = "";

beforeAll(async () => await app.ready());

const sendEmail = vi.spyOn(emailSender, "send");

beforeEach(async () => {
  sendEmail.mockReset().mockResolvedValue(undefined);
  await resetTestDatabase(client);
  hiker = await seedRandomUserWithRole(testDb, "HIKER");
  otherHiker = await seedRandomUserWithRole(testDb, "HIKER", "OTHER_HIKER");
  employee = await seedRandomUserWithRole(testDb, "EMPLOYEE");

  employeeCookie = await loginAndGetCookie(app, employee.email, TEST_PASSWORD);
  otherHikerCookie = await loginAndGetCookie(
    app,
    otherHiker.email,
    TEST_PASSWORD,
  );
  hikerCookie = await loginAndGetCookie(app, hiker.email, TEST_PASSWORD);
});

afterAll(async () => {
  await app.close();
  client.close();
  cleanup();
});

describe("PATCH /api/v1/bookings/:bookingId", () => {
  it("allows staff to change partySize, slotId, and clear description with table reallocation", async () => {
    const nearDate = formatHutDate(1); // < 48h, valid for staff before slot start
    const laterDate = formatHutDate(4);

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
        { date: nearDate, from: "19:00", to: "21:00" },
        { date: laterDate, from: "19:00", to: "21:00" },
      ])
      .returning();

    await testDb.insert(tableAvailabilityTable).values([
      { slotId: slot1.id, tableId: t2.id },
      { slotId: slot1.id, tableId: t4.id },
      { slotId: slot2.id, tableId: t2.id },
      { slotId: slot2.id, tableId: t4.id },
    ]);

    const [booking] = await testDb
      .insert(reservationsTable)
      .values({
        userId: hiker.id,
        slotId: slot1.id,
        tableId: t2.id,
        partySize: 2,
        status: "PLACED",
        description: "Vegetarian",
      })
      .returning();

    // Increase partySize from 2 to 4 (reallocates from T2 to T4) and clear description
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${booking.id}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 4, description: null },
    });

    expect(res.statusCode).toBe(StatusCodes.OK);
    expect(res.json()).toEqual({
      bookingId: booking.id,
      status: "PLACED",
      partySize: 4,
      description: null,
      allergens: [],
      date: nearDate,
      slot: { id: slot1.id, from: "19:00", to: "21:00" },
      hiker: {
        id: hiker.id,
        name: hiker.name,
        surname: hiker.surname,
        phoneNumber: hiker.phoneNumber,
        email: hiker.email,
      },
      tables: [{ id: t4.id, code: "T4", seats: 4 }],
    });

    // Move to slot2 with partySize 6 (splits across T2 and T4)
    const moveRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${booking.id}`,
      headers: { cookie: employeeCookie },
      payload: { slotId: slot2.id, partySize: 6 },
    });

    expect(moveRes.statusCode).toBe(StatusCodes.OK);
    expect(moveRes.json().slot).toEqual({
      id: slot2.id,
      from: "19:00",
      to: "21:00",
    });
    expect(moveRes.json().tables).toHaveLength(2);
  });

  it("replaces, keeps, and clears allergens on every table of the booking", async () => {
    const [t2, t4] = await testDb
      .insert(tablesTable)
      .values([
        { code: "T2", seats: 2 },
        { code: "T4", seats: 4 },
      ])
      .returning();
    const [slot] = await testDb
      .insert(timeSlotTable)
      .values([{ date: formatHutDate(4), from: "19:00", to: "21:00" }])
      .returning();
    await testDb.insert(tableAvailabilityTable).values([
      { slotId: slot.id, tableId: t2.id },
      { slotId: slot.id, tableId: t4.id },
    ]);
    const [a1, a2] = await testDb
      .insert(allergensTable)
      .values([{ name: "Test allergen A" }, { name: "Test allergen B" }])
      .returning();
    const [booking] = await testDb
      .insert(reservationsTable)
      .values({
        userId: hiker.id,
        slotId: slot.id,
        tableId: t2.id,
        partySize: 2,
        status: "PLACED",
      })
      .returning();
    await testDb
      .insert(reservationAllergensTable)
      .values({ reservationId: booking.id, allergenId: a1.id });

    const patch = (payload: object) =>
      app.inject({
        method: "PATCH",
        url: `/api/v1/bookings/${booking.id}`,
        headers: { cookie: employeeCookie },
        payload,
      });

    // Not sent: kept, and copied to the second table
    const grown = await patch({ partySize: 6 });
    expect(grown.statusCode).toBe(StatusCodes.OK);
    expect(grown.json().allergens).toEqual([a1]);
    expect(await testDb.select().from(reservationAllergensTable)).toHaveLength(
      2,
    );

    const replaced = await patch({ allergenIds: [a2.id, a2.id] });
    expect(replaced.statusCode).toBe(StatusCodes.OK);
    expect(replaced.json().allergens).toEqual([a2]);

    // An unknown ID is rejected and leaves the booking unchanged
    const invalid = await patch({ partySize: 1, allergenIds: [999_999] });
    expect(invalid.statusCode).toBe(StatusCodes.BAD_REQUEST);

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/bookings?from=${slot.date}&to=${slot.date}`,
      headers: { cookie: employeeCookie },
    });
    expect(list.json()).toHaveLength(1);
    expect(list.json()[0]).toMatchObject({ partySize: 6, allergens: [a2] });

    const cleared = await patch({ allergenIds: [] });
    expect(cleared.json().allergens).toEqual([]);
    expect(await testDb.select().from(reservationAllergensTable)).toEqual([]);
  });

  describe("MH-14: telling the hiker", () => {
    async function seedBooking() {
      const [t2, t4] = await testDb
        .insert(tablesTable)
        .values([
          { code: "T2", seats: 2 },
          { code: "T4", seats: 4 },
        ])
        .returning();
      const [slot] = await testDb
        .insert(timeSlotTable)
        .values([{ date: formatHutDate(4), from: "19:00", to: "21:00" }])
        .returning();
      await testDb.insert(tableAvailabilityTable).values([
        { slotId: slot.id, tableId: t2.id },
        { slotId: slot.id, tableId: t4.id },
      ]);
      const [booking] = await testDb
        .insert(reservationsTable)
        .values({
          userId: hiker.id,
          slotId: slot.id,
          tableId: t2.id,
          partySize: 2,
          status: "PLACED",
        })
        .returning();
      return booking;
    }

    const patch = (id: number, cookie: string, payload: object) =>
      app.inject({
        method: "PATCH",
        url: `/api/v1/bookings/${id}`,
        headers: { cookie },
        payload,
      });

    const notificationsOf = async (cookie: string) =>
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/reservation-notifications",
          headers: { cookie },
        })
      ).json();

    it("saves a notification with the changes and emails the hiker", async () => {
      const booking = await seedBooking();

      const res = await patch(booking.id, employeeCookie, {
        partySize: 4,
        description: "Peanut allergy",
      });
      expect(res.statusCode).toBe(StatusCodes.OK);

      const list = await notificationsOf(hikerCookie);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        reservationId: booking.id,
        type: "MODIFIED",
        read: false,
        changes: [
          { field: "partySize", before: "2", after: "4" },
          { field: "table", before: "T2", after: "T4" },
          { field: "description", before: null, after: "Peanut allergy" },
        ],
      });
      expect(await notificationsOf(otherHikerCookie)).toEqual([]);
      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(sendEmail.mock.calls[0][0].to).toBe(hiker.email);
    });

    it("does not notify when nothing changed or the hiker made the change", async () => {
      const booking = await seedBooking();

      await patch(booking.id, employeeCookie, { partySize: 2 });
      expect(sendEmail).not.toHaveBeenCalled();

      const own = await patch(booking.id, hikerCookie, { partySize: 1 });
      expect(own.statusCode).toBe(StatusCodes.OK);
      expect(await notificationsOf(hikerCookie)).toEqual([]);
    });

    it("still saves the change when the email cannot be sent", async () => {
      sendEmail.mockRejectedValue(new Error("SMTP down"));
      const booking = await seedBooking();

      const res = await patch(booking.id, employeeCookie, { partySize: 1 });

      expect(res.statusCode).toBe(StatusCodes.OK);
      expect(await notificationsOf(hikerCookie)).toHaveLength(1);
    });
  });

  it("rejects staff late changes after slot start, non-placed bookings, and insufficient seats", async () => {
    const pastDate = formatHutDate(-1);
    const futureDate = formatHutDate(5);

    const [t2] = await testDb
      .insert(tablesTable)
      .values([{ code: "T2", seats: 2 }])
      .returning();

    const [pastSlot, futureSlot] = await testDb
      .insert(timeSlotTable)
      .values([
        { date: pastDate, from: "12:00", to: "14:00" },
        { date: futureDate, from: "12:00", to: "14:00" },
      ])
      .returning();

    await testDb.insert(tableAvailabilityTable).values([
      { slotId: pastSlot.id, tableId: t2.id },
      { slotId: futureSlot.id, tableId: t2.id },
    ]);

    const [pastBooking, canceledBooking, futureBooking] = await testDb
      .insert(reservationsTable)
      .values([
        {
          userId: hiker.id,
          slotId: pastSlot.id,
          tableId: t2.id,
          partySize: 2,
          status: "PLACED",
        },
        {
          userId: hiker.id,
          slotId: futureSlot.id,
          tableId: t2.id,
          partySize: 2,
          status: "CANCELED",
        },
        {
          userId: hiker.id,
          slotId: futureSlot.id,
          tableId: t2.id,
          partySize: 2,
          status: "PLACED",
        },
      ])
      .returning();

    const lateRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${pastBooking.id}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 1 },
    });
    expect(lateRes.statusCode).toBe(409);

    const canceledRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${canceledBooking.id}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 1 },
    });
    expect(canceledRes.statusCode).toBe(409);
    expect(canceledRes.json()).toEqual({
      error: "Only placed bookings may be changed",
    });

    const noSeatsRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${futureBooking.id}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 5 },
    });
    expect(noSeatsRes.statusCode).toBe(409);
    expect(noSeatsRes.json()).toEqual({
      error: "Not enough available seats for this time slot",
    });
  });

  it("prevents hikers from editing another hiker's booking and allows editing their own", async () => {
    const futureDate = formatHutDate(5);
    const [t4] = await testDb
      .insert(tablesTable)
      .values([{ code: "T4", seats: 4 }])
      .returning();

    const [slot] = await testDb
      .insert(timeSlotTable)
      .values([{ date: futureDate, from: "19:00", to: "21:00" }])
      .returning();

    await testDb
      .insert(tableAvailabilityTable)
      .values({ slotId: slot.id, tableId: t4.id });

    const [booking] = await testDb
      .insert(reservationsTable)
      .values({
        userId: hiker.id,
        slotId: slot.id,
        tableId: t4.id,
        partySize: 2,
        status: "PLACED",
      })
      .returning();

    const forbidden = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${booking.id}`,
      headers: { cookie: otherHikerCookie },
      payload: { partySize: 3 },
    });
    expect(forbidden.statusCode).toBe(404);

    const own = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${booking.id}`,
      headers: { cookie: hikerCookie },
      payload: { partySize: 3 },
    });
    expect(own.statusCode).toBe(200);
    expect(own.json().partySize).toBe(3);
  });

  it("requires authentication (401), allows WARDEN, and returns 404 for unknown booking", async () => {
    const futureDate = formatHutDate(5);
    const [t4] = await testDb
      .insert(tablesTable)
      .values([{ code: "T4", seats: 4 }])
      .returning();
    const [slot] = await testDb
      .insert(timeSlotTable)
      .values([{ date: futureDate, from: "19:00", to: "21:00" }])
      .returning();
    await testDb
      .insert(tableAvailabilityTable)
      .values({ slotId: slot.id, tableId: t4.id });

    const [booking] = await testDb
      .insert(reservationsTable)
      .values({
        userId: hiker.id,
        slotId: slot.id,
        tableId: t4.id,
        partySize: 2,
        status: "PLACED",
      })
      .returning();

    const unauth = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${booking.id}`,
      payload: { partySize: 3 },
    });
    expect(unauth.statusCode).toBe(401);

    const missing = await app.inject({
      method: "PATCH",
      url: "/api/v1/bookings/999999",
      headers: { cookie: employeeCookie },
      payload: { partySize: 3 },
    });
    expect(missing.statusCode).toBe(404);

    const warden = await seedRandomUserWithRole(testDb, "WARDEN");
    const wardenCookie = await loginAndGetCookie(
      app,
      warden.email,
      TEST_PASSWORD,
    );
    const wardenRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${booking.id}`,
      headers: { cookie: wardenCookie },
      payload: { partySize: 4 },
    });
    expect(wardenRes.statusCode).toBe(200);
    expect(wardenRes.json().partySize).toBe(4);
  });

  it("rearranges tables when shrinking a multi-table booking, freeing seats for another reservation", async () => {
    const nearDate = formatHutDate(1);
    const [t2, t4] = await testDb
      .insert(tablesTable)
      .values([
        { code: "T2", seats: 2 },
        { code: "T4", seats: 4 },
      ])
      .returning();
    const [slot] = await testDb
      .insert(timeSlotTable)
      .values([{ date: nearDate, from: "19:00", to: "21:00" }])
      .returning();
    await testDb.insert(tableAvailabilityTable).values([
      { slotId: slot.id, tableId: t2.id },
      { slotId: slot.id, tableId: t4.id },
    ]);

    // Staff books 5 seats (uses both T2 and T4)
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/staff/bookings",
      headers: { cookie: employeeCookie },
      payload: {
        hikerId: hiker.id,
        slotId: slot.id,
        partySize: 5,
      },
    });
    expect(createRes.statusCode).toBe(StatusCodes.CREATED);
    const bookingId = createRes.json().reservations[0].reservationId as number;

    // Shrink partySize from 5 down to 2 -> frees T4
    const shrinkRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${bookingId}`,
      headers: { cookie: employeeCookie },
      payload: { partySize: 2 },
    });
    expect(shrinkRes.statusCode).toBe(StatusCodes.OK);
    expect(shrinkRes.json().partySize).toBe(2);

    // Another hiker can now book the freed 4-seat table in the same slot
    const secondRes = await app.inject({
      method: "POST",
      url: "/api/v1/staff/bookings",
      headers: { cookie: employeeCookie },
      payload: {
        hikerId: otherHiker.id,
        slotId: slot.id,
        partySize: 4,
      },
    });
    expect(secondRes.statusCode).toBe(StatusCodes.CREATED);
    expect(secondRes.json().partySize).toBe(4);
  });
});

describe("MH-16: staff changes and waiting list", () => {
  async function setupSlots(partySize: number) {
    const [table] = await testDb
      .insert(tablesTable)
      .values({ code: "WL-T4", seats: 4 })
      .returning();

    const [source, target] = await testDb
      .insert(timeSlotTable)
      .values([
        { date: formatHutDate(4), from: "19:00", to: "21:00" },
        { date: formatHutDate(5), from: "19:00", to: "21:00" },
      ])
      .returning();

    await testDb.insert(tableAvailabilityTable).values([
      { slotId: source.id, tableId: table.id },
      { slotId: target.id, tableId: table.id },
    ]);

    const [booking] = await testDb
      .insert(reservationsTable)
      .values({
        userId: hiker.id,
        slotId: source.id,
        tableId: table.id,
        partySize,
        status: "PLACED",
      })
      .returning();

    return { table, source, target, booking };
  }

  it.each(["EMPLOYEE", "WARDEN"] as const)(
    "prevents %s from consuming seats held by a waiting list offer",
    async (role) => {
      const { table, source, booking } = await setupSlots(2);

      const cookie =
        role === "EMPLOYEE"
          ? employeeCookie
          : await loginAndGetCookie(
              app,
              (await seedRandomUserWithRole(testDb, "WARDEN")).email,
              TEST_PASSWORD,
            );

      await testDb.insert(waitingListTable).values({
        userId: otherHiker.id,
        slotId: source.id,
        partySize: 2,
        createdAt: new Date().toISOString(),
        status: "OFFERED",
        offerExpiresAt: new Date(Date.now() + 3600000).toISOString(),
        allocation: [{ tableId: table.id, seats: 2 }],
      });

      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/bookings/${booking.id}`,
        headers: { cookie },
        payload: { partySize: 3 },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({
        error: "Not enough available seats for this time slot",
      });

      const rows = await testDb.select().from(reservationsTable);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: booking.id,
        partySize: 2,
        slotId: source.id,
      });

      const offers = await testDb.select().from(waitingListTable);
      expect(offers).toHaveLength(1);
      expect(offers[0]).toMatchObject({
        status: "OFFERED",
        allocation: [{ tableId: table.id, seats: 2 }],
      });
    },
  );

  it.each(["resize", "move"] as const)(
    "creates a waiting list offer after staff %s releases seats",
    async (operation) => {
      const { table, source, target, booking } = await setupSlots(4);

      await testDb.insert(waitingListTable).values({
        userId: otherHiker.id,
        slotId: source.id,
        partySize: 2,
        createdAt: new Date().toISOString(),
        status: "WAITING",
      });

      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/bookings/${booking.id}`,
        headers: { cookie: employeeCookie },
        payload:
          operation === "resize" ? { partySize: 2 } : { slotId: target.id },
      });

      expect(res.statusCode).toBe(200);

      const offers = await testDb.select().from(waitingListTable);
      expect(offers).toHaveLength(1);
      expect(offers[0]).toMatchObject({
        userId: otherHiker.id,
        slotId: source.id,
        status: "OFFERED",
        allocation: [{ tableId: table.id, seats: 2 }],
      });
      expect(offers[0].offerExpiresAt).not.toBeNull();
      expect(Date.parse(offers[0].offerExpiresAt!)).toBeGreaterThan(Date.now());

      const rows = await testDb.select().from(reservationsTable);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: booking.id,
        userId: hiker.id,
        slotId: operation === "resize" ? source.id : target.id,
        partySize: operation === "resize" ? 2 : 4,
      });
    },
  );

  it("checks the booking owner's waiting list instead of the staff actor's", async () => {
    const { table, source, target, booking } = await setupSlots(2);

    await testDb.insert(waitingListTable).values({
      userId: hiker.id,
      slotId: target.id,
      partySize: 2,
      createdAt: new Date().toISOString(),
      status: "OFFERED",
      offerExpiresAt: new Date(Date.now() + 3600000).toISOString(),
      allocation: [{ tableId: table.id, seats: 2 }],
    });

    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/bookings/${booking.id}`,
      headers: { cookie: employeeCookie },
      payload: { slotId: target.id },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error:
        "This hiker already has a pending waiting list offer for this time slot",
    });

    const rows = await testDb.select().from(reservationsTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: booking.id,
      userId: hiker.id,
      slotId: source.id,
      partySize: 2,
    });

    const offers = await testDb.select().from(waitingListTable);
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({
      userId: hiker.id,
      slotId: target.id,
      status: "OFFERED",
    });
  });
});
