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

import {
  allergensTable,
  reservationAllergensTable,
  reservationsTable,
  tableAvailabilityTable,
  tablesTable,
  timeSlotTable,
  usersTable,
  waitingListTable,
} from "#src/db/schema";
import { getMockedDatabase } from "../helpers/db.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { romeDate } from "../helpers/date.ts";
import { resetTestDatabase } from "../../test-database.ts";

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
const { createWaitingListScheduler } =
  await import("#src/waiting-list/offer-scheduler");
const app = buildApp({ logger: false });

const TEST_PASSWORD = "test-password-waiting-list";
const date = romeDate(3);
let passwordHash = "";
let ownerCookie = "";
let smallerHikerCookie = "";
let largerHikerCookie = "";

async function resetFixture() {
  await resetTestDatabase(client);
  await testDb.insert(usersTable).values([
    {
      id: 1,
      email: "owner@example.test",
      passwordHash,
      name: "Olivia",
      surname: "Owner",
      type: "HIKER",
    },
    {
      id: 2,
      email: "small@example.test",
      passwordHash,
      name: "Sam",
      surname: "Small",
      type: "HIKER",
    },
    {
      id: 3,
      email: "large@example.test",
      passwordHash,
      name: "Mary",
      surname: "Large",
      type: "HIKER",
    },
  ]);
  await testDb.insert(tablesTable).values({ id: 1, code: "T1", seats: 4 });
  await testDb.insert(timeSlotTable).values({
    id: 1,
    date,
    from: "12:00",
    to: "13:00",
  });
  await testDb.insert(tableAvailabilityTable).values({
    slotId: 1,
    tableId: 1,
  });
  await testDb.insert(allergensTable).values({ id: 1, name: "Peanuts" });

  ownerCookie = await loginAndGetCookie(
    app,
    "owner@example.test",
    TEST_PASSWORD,
  );
  smallerHikerCookie = await loginAndGetCookie(
    app,
    "small@example.test",
    TEST_PASSWORD,
  );
  largerHikerCookie = await loginAndGetCookie(
    app,
    "large@example.test",
    TEST_PASSWORD,
  );
}

beforeAll(async () => {
  passwordHash = await argon2.hash(TEST_PASSWORD);
  await app.ready();
});

beforeEach(async () => {
  mail.mockReset().mockResolvedValue(undefined);
  await resetFixture();
});

afterAll(async () => {
  await app.close();
  mail.mockRestore();
  client.close();
  cleanup();
});

describe("waiting-list offer lifecycle", () => {
  it("notifies the largest fitting hiker, transfers the hold on accept, and offers the seats on decline", async () => {
    const ownerBooking = await app.inject({
      method: "POST",
      url: "/api/v1/bookings",
      headers: { cookie: ownerCookie },
      payload: { slotId: 1, partySize: 4 },
    });
    expect(ownerBooking.statusCode).toBe(201);
    const ownerBookingId = ownerBooking.json().reservations[0]
      .reservationId as number;

    const smallerEntryResponse = await app.inject({
      method: "POST",
      url: "/api/v1/waiting-list",
      headers: { cookie: smallerHikerCookie },
      payload: {
        slotId: 1,
        partySize: 3,
        description: "No peanuts",
        allergenIds: [1],
      },
    });
    expect(smallerEntryResponse.statusCode).toBe(201);
    const smallerEntryId = smallerEntryResponse.json().id as number;

    const largerEntryResponse = await app.inject({
      method: "POST",
      url: "/api/v1/waiting-list",
      headers: { cookie: largerHikerCookie },
      payload: { slotId: 1, partySize: 4 },
    });
    expect(largerEntryResponse.statusCode).toBe(201);
    const largerEntryId = largerEntryResponse.json().id as number;

    const canceled = await app.inject({
      method: "DELETE",
      url: `/api/v1/bookings/${ownerBookingId}`,
      headers: { cookie: ownerCookie },
    });
    expect(canceled.statusCode).toBe(200);
    mail.mockClear();

    const scheduler = createWaitingListScheduler({
      log: { error: vi.fn() },
    });
    await scheduler.runOnce();

    const largerList = await app.inject({
      method: "GET",
      url: "/api/v1/waiting-list/mine",
      headers: { cookie: largerHikerCookie },
    });
    expect(largerList.statusCode).toBe(200);
    expect(largerList.json()).toMatchObject([
      { id: largerEntryId, status: "OFFERED" },
    ]);
    const offerEmail = mail.mock.calls
      .map(([message]) => message)
      .find(({ to }) => to === "large@example.test");
    expect(offerEmail).toMatchObject({
      to: "large@example.test",
      subject: expect.stringContaining("waiting list"),
    });
    expect(offerEmail?.text).toContain("4 people");
    expect(offerEmail?.text).toContain("Accept this offer");
    expect(mail).toHaveBeenCalledTimes(1);

    const declined = await app.inject({
      method: "POST",
      url: `/api/v1/waiting-list/${largerEntryId}/decline`,
      headers: { cookie: largerHikerCookie },
    });
    expect(declined.statusCode).toBe(200);
    expect(declined.json()).toEqual({
      id: largerEntryId,
      status: "DECLINED",
    });
    mail.mockClear();
    await scheduler.runOnce();

    const smallerList = await app.inject({
      method: "GET",
      url: "/api/v1/waiting-list/mine",
      headers: { cookie: smallerHikerCookie },
    });
    expect(smallerList.statusCode).toBe(200);
    expect(smallerList.json()).toMatchObject([
      { id: smallerEntryId, status: "OFFERED" },
    ]);
    expect(mail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "small@example.test" }),
    );

    const accepted = await app.inject({
      method: "POST",
      url: `/api/v1/waiting-list/${smallerEntryId}/accept`,
      headers: { cookie: smallerHikerCookie },
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({
      status: "PLACED",
      userId: 2,
      slotId: 1,
      partySize: 3,
      description: "No peanuts",
      allergenIds: [1],
      allergens: [{ id: 1, name: "Peanuts" }],
      reservations: [{ tableId: 1, seats: 3 }],
    });
    const acceptedBooking = accepted.json();
    const confirmationEmail = mail.mock.calls
      .map(([message]) => message)
      .find(({ to, subject }) =>
        to === "small@example.test" &&
        subject === `Booking confirmation MH-${acceptedBooking.reservations[0].reservationId}`
      );
    expect(confirmationEmail?.text).toContain("Party Size: 3");

    const waitingRows = await testDb.select().from(waitingListTable);
    expect(waitingRows).toEqual([]);
    const reservations = await testDb.select().from(reservationsTable);
    const placed = reservations.filter(({ status }) => status === "PLACED");
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({
      userId: 2,
      tableId: 1,
      partySize: 3,
      description: "No peanuts",
      status: "PLACED",
    });
    expect(await testDb.select().from(reservationAllergensTable)).toMatchObject(
      [{ allergenId: 1 }],
    );
  });
});
