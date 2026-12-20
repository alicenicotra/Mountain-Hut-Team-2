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
import { asc, eq } from "drizzle-orm";
import {
  allergensTable,
  reservationAllergensTable,
  reservationsTable,
  usersTable,
  timeSlotTable,
  tablesTable,
  tableAvailabilityTable,
} from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { romeDate } from "../helpers/date.ts";
import { getMockedDatabase } from "../helpers/db.ts";

// Exercise the real PATCH HTTP route and service against an isolated SQLite DB.
// Never touch local.db or the development seed database.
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

const TEST_PASSWORD = "mh46-test-password";
let passwordHash = "";

const futureDate = romeDate(5);
const pastDate = romeDate(-5);

async function resetFixture() {
  await resetTestDatabase(client);
  await testDb.insert(usersTable).values([
    {
      id: 1,
      email: "first@example.test",
      passwordHash,
      name: "First",
      surname: "Hiker",
      type: "HIKER",
    },
    {
      id: 2,
      email: "second@example.test",
      passwordHash,
      name: "Second",
      surname: "Hiker",
      type: "HIKER",
    },
    {
      id: 3,
      email: "staff@example.test",
      passwordHash,
      name: "Staff",
      surname: "Member",
      type: "EMPLOYEE",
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
    { id: 3, date: futureDate, from: "19:00", to: "20:00" },
    { id: 4, date: pastDate, from: "12:00", to: "13:00" },
  ]);
  await testDb.insert(tableAvailabilityTable).values([
    { slotId: 1, tableId: 1 },
    { slotId: 1, tableId: 2 },
    { slotId: 1, tableId: 3 },
    { slotId: 2, tableId: 2 },
    { slotId: 2, tableId: 3 },
    { slotId: 3, tableId: 1 },
    { slotId: 4, tableId: 1 },
  ]);
}

const emails: Record<number, string> = {
  1: "first@example.test",
  2: "second@example.test",
  3: "staff@example.test",
};

async function sessionCookie(userId: number): Promise<string> {
  return loginAndGetCookie(app, emails[userId], TEST_PASSWORD);
}

async function postBooking(
  userId: number,
  slotId: number,
  partySize: number,
  description?: string,
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/bookings",
    headers: { cookie: await sessionCookie(userId) },
    payload:
      description === undefined
        ? { slotId, partySize }
        : { slotId, partySize, description },
  });
}

async function patchBooking(
  bookingId: number | string,
  payload: Record<string, unknown>,
  actingUserId: number | null = 1,
) {
  const cookie =
    actingUserId === null ? null : await sessionCookie(actingUserId);
  return app.inject({
    method: "PATCH",
    url: `/api/v1/bookings/${bookingId}`,
    ...(cookie ? { headers: { cookie } } : {}),
    payload,
  });
}

async function reservations() {
  return testDb
    .select()
    .from(reservationsTable)
    .orderBy(asc(reservationsTable.id));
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
  await client.close();
  cleanup();
});

describe("MH-46: PATCH /api/v1/bookings/:bookingId", () => {
  it("401: unauthenticated users cannot change a booking", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    const before = await reservations();
    expect((await patchBooking(id, { partySize: 3 }, null)).statusCode).toBe(
      401,
    );
    expect(await reservations()).toEqual(before);
  });

  it("400: rejects userId spoofing in PATCH body", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    const before = await reservations();
    expect(
      (await patchBooking(id, { userId: 2, partySize: 3 })).statusCode,
    ).toBe(400);
    expect(await reservations()).toEqual(before);
  });

  it("200: moves a booking to another slot and changes its party size", async () => {
    const created = await postBooking(1, 1, 2);
    expect(created.statusCode).toBe(201);
    const id = created.json().reservations[0].reservationId;
    const before = (await reservations()).find((row) => row.id === id)!;

    const changed = await patchBooking(id, { slotId: 2, partySize: 5 });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({
      bookingId: id,
      hiker: { id: 1 },
      slot: { id: 2, from: "13:00", to: "14:00" },
      partySize: 5,
      tables: [{ id: 3, code: "T3", seats: 5 }],
    });
    const after = (await reservations()).find((row) => row.id === id)!;
    expect(after).toMatchObject({
      slotId: 2,
      partySize: 5,
      createdAt: before.createdAt,
    });
  });

  it("200: increases a booking across two tables while preserving the creation timestamp", async () => {
    const created = await postBooking(1, 1, 5);
    const id = created.json().reservations[0].reservationId;
    const initialTimestamp = (await reservations())[0].createdAt;

    const changed = await patchBooking(id, { partySize: 9 });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().tables).toHaveLength(2);
    const rows = await reservations();
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, row) => sum + Number(row.partySize), 0)).toBe(9);
    expect(rows.every((row) => row.createdAt === initialTimestamp)).toBe(true);
    expect(rows.some((row) => row.id === id)).toBe(true);
  });

  it("200: reduces a split booking, deletes excess rows and preserves the PATCH ID", async () => {
    const created = await postBooking(1, 2, 10);
    const id = created.json().reservations[1].reservationId;
    expect(await reservations()).toHaveLength(2);

    const changed = await patchBooking(id, { slotId: 1, partySize: 2 });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().tables).toMatchObject([
      { id: 1, code: "T1", seats: 2 },
    ]);
    const rows = await reservations();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(id);
  });

  it("409: leaves original rows untouched when capacity is insufficient", async () => {
    const created = await postBooking(1, 1, 5);
    const id = created.json().reservations[0].reservationId;
    const before = await reservations();

    const changed = await patchBooking(id, { slotId: 3, partySize: 5 });
    expect(changed.statusCode).toBe(409);
    expect(await reservations()).toEqual(before);
  });

  it("409: does not allow a duplicate active booking in the destination slot", async () => {
    const first = await postBooking(1, 1, 2);
    expect((await postBooking(1, 2, 2)).statusCode).toBe(201);
    const id = first.json().reservations[0].reservationId;
    const before = await reservations();

    expect((await patchBooking(id, { slotId: 2 })).statusCode).toBe(409);
    expect(await reservations()).toEqual(before);
  });

  it("200: old bookings may still change when the slot is more than 48 hours away", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    await testDb
      .update(reservationsTable)
      .set({
        createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 19)
          .replace("T", " "),
      })
      .where(eq(reservationsTable.id, id));
    expect((await patchBooking(id, { partySize: 3 })).statusCode).toBe(200);
  });

  it("409: rejects changes when the original slot is tomorrow, even to a later slot", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    await testDb
      .update(timeSlotTable)
      .set({ date: romeDate(1) })
      .where(eq(timeSlotTable.id, 1));
    const before = await reservations();
    for (const body of [
      { partySize: 3 },
      { slotId: 2 },
      { description: "New requirements" },
    ]) {
      const changed = await patchBooking(id, body);
      expect(changed.statusCode).toBe(409);
      expect(changed.json().error).toMatch(/48 hours/);
    }
    expect(await reservations()).toEqual(before);
  });

  it("409: rejects moving to a slot tomorrow even when the original slot is far away", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    await testDb
      .update(timeSlotTable)
      .set({ date: romeDate(1) })
      .where(eq(timeSlotTable.id, 2));
    const before = await reservations();
    const changed = await patchBooking(id, { slotId: 2 });
    expect(changed.statusCode).toBe(409);
    expect(changed.json().error).toMatch(/48 hours/);
    expect(await reservations()).toEqual(before);
  });

  it("409: rejects a target slot in the past", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    expect((await patchBooking(id, { slotId: 4 })).statusCode).toBe(409);
  });

  it("404: does not let one hiker modify another hiker's booking", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    const before = await reservations();
    expect((await patchBooking(id, { partySize: 3 }, 2)).statusCode).toBe(404);
    expect(await reservations()).toEqual(before);
  });

  it("409: completed and canceled reservations cannot be changed", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    for (const status of ["FULFILLED", "CANCELED"] as const) {
      await testDb
        .update(reservationsTable)
        .set({ status })
        .where(eq(reservationsTable.id, id));
      expect((await patchBooking(id, { partySize: 3 })).statusCode).toBe(409);
    }
  });

  it("400: validates path parameters, fields and nonempty changes", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    const invalid = [
      ["abc", { partySize: 3 }],
      [id, {}],
      [id, { userId: 2, partySize: 3 }],
      [id, { partySize: 0 }],
      [id, { slotId: -1 }],
      [id, { partySize: 3, unexpected: true }],
    ] as const;
    for (const [bookingId, payload] of invalid) {
      expect((await patchBooking(bookingId, payload)).statusCode).toBe(400);
    }
  });

  it("preserves other hikers' seats when reallocating the same slot", async () => {
    const created = await postBooking(1, 1, 2);
    expect((await postBooking(2, 1, 4)).statusCode).toBe(201);
    const id = created.json().reservations[0].reservationId;

    const changed = await patchBooking(id, { partySize: 6 });
    expect(changed.statusCode).toBe(200);
    const rows = await reservations();
    expect(
      rows
        .filter((row) => row.userId === 1)
        .reduce((sum, row) => sum + Number(row.partySize), 0),
    ).toBe(6);
    expect(
      rows
        .filter((row) => row.userId === 2)
        .reduce((sum, row) => sum + Number(row.partySize), 0),
    ).toBe(4);
  });

  it("200: adds, updates, clears, and preserves requirements description across table rows", async () => {
    const created = await postBooking(1, 1, 5);
    const id = created.json().reservations[0].reservationId;

    // Add description without changing slot or partySize
    const added = await patchBooking(id, { description: "  Peanut allergy  " });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toMatchObject({
      bookingId: id,
      description: "Peanut allergy",
    });

    // Expanding across two tables while omitting description preserves it on all rows
    const expanded = await patchBooking(id, { partySize: 9 });
    expect(expanded.statusCode).toBe(200);
    expect(expanded.json().description).toBe("Peanut allergy");
    expect(
      (await reservations()).every(
        (row) => row.description === "Peanut allergy",
      ),
    ).toBe(true);

    // Clear with whitespace or null
    const clearedWhitespace = await patchBooking(id, { description: "   " });
    expect(clearedWhitespace.statusCode).toBe(200);
    expect(clearedWhitespace.json().description).toBeNull();
    expect(
      (await reservations()).every((row) => row.description === null),
    ).toBe(true);

    const updatedAgain = await patchBooking(id, {
      description: "Lactose free",
    });
    expect(updatedAgain.statusCode).toBe(200);
    const clearedNull = await patchBooking(id, { description: null });
    expect(clearedNull.statusCode).toBe(200);
    expect(clearedNull.json().description).toBeNull();
  });

  it("400: rejects a description longer than 1000 characters", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    const response = await patchBooking(id, { description: "x".repeat(1001) });
    expect(response.statusCode).toBe(400);
  });
});

describe("MH-175: booking update emails", () => {
  it("sends one update with the committed booking details", async () => {
    const created = await postBooking(1, 1, 2);
    expect(created.statusCode).toBe(201);
    const id = created.json().reservations[0].reservationId;
    await testDb.insert(reservationAllergensTable).values({
      reservationId: id,
      allergenId: 1,
    });
    mail.mockClear();
    const response = await patchBooking(id, {
      slotId: 2,
      partySize: 5,
      description: "Window seat",
    });
    expect(response.statusCode).toBe(200);
    expect(await reservations()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id, slotId: 2, partySize: 5 }),
      ]),
    );
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: emails[1],
        subject: `Booking updated MH-${id}`,
        text: expect.stringMatching(/Party Size: 5[\s\S]*Allergens: Peanuts/),
        html: expect.stringContaining("Window seat"),
      }),
    );
  });

  it("does not send an update for a rejected request or a no-op", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    mail.mockClear();
    expect((await patchBooking(id, { partySize: 1000 })).statusCode).toBe(409);
    expect((await patchBooking(id, { partySize: 2 })).statusCode).toBe(200);
    expect(mail).not.toHaveBeenCalled();
  });

  it("keeps the successful change when SMTP rejects", async () => {
    const created = await postBooking(1, 1, 2);
    const id = created.json().reservations[0].reservationId;
    mail.mockClear();
    mail.mockRejectedValueOnce(new Error("SMTP unavailable"));
    expect((await patchBooking(id, { partySize: 4 })).statusCode).toBe(200);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(
      (await reservations()).reduce((sum, row) => sum + row.partySize, 0),
    ).toBe(4);
  });
});
