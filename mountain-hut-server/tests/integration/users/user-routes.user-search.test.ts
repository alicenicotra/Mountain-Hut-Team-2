import {
  afterAll,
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
  timeSlotTable,
  tablesTable,
  tableAvailabilityTable,
  reservationsTable,
} from "#src/db/schema";
import type { User } from "#src/users/user-repository";
import { getMockedDatabase } from "../helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { formatHutDate, seedUser, TEST_PASSWORD } from "../../utils.ts";

// ------ initialize app and mock database
vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});
const { db: testDb, client, cleanup } = await getMockedDatabase();
const app = await buildApp({ logger: false });

// ------ shared variables
let marioRossi: User;
let giuliaBianchi: User;
let marioVerdi: User;
let employee: User;
let warden: User;

let employeeCookie = "";
let hikerCookie = "";
let wardenCookie = "";

beforeAll(async () => await app.ready());

beforeEach(async () => {
  await resetTestDatabase(client);

  marioRossi = await seedUser(testDb, {
    email: "mario.rossi@example.test",
    name: "Mario",
    surname: "Rossi",
    phoneNumber: "+39333111222",
    type: "HIKER",
  });
  giuliaBianchi = await seedUser(testDb, {
    email: "giulia.bianchi@example.test",
    name: "Giulia",
    surname: "Bianchi",
    phoneNumber: "+39333444555",
    type: "HIKER",
  });
  marioVerdi = await seedUser(testDb, {
    email: "mario.verdi@example.test",
    name: "Mario",
    surname: "Verdi",
    phoneNumber: "+39333777888",
    type: "HIKER",
  });
  employee = await seedUser(testDb, {
    email: "staff.employee@example.test",
    name: "Luca",
    surname: "Staff",
    phoneNumber: "+39333000111",
    type: "EMPLOYEE",
  });
  warden = await seedUser(testDb, {
    email: "admin.warden@example.test",
    name: "Anna",
    surname: "Warden",
    phoneNumber: "+39333000222",
    type: "WARDEN",
  });

  employeeCookie = await loginAndGetCookie(app, employee.email!, TEST_PASSWORD);
  hikerCookie = await loginAndGetCookie(app, marioRossi.email!, TEST_PASSWORD);
  wardenCookie = await loginAndGetCookie(app, warden.email!, TEST_PASSWORD);
});

afterAll(async () => {
  await app.close();
  client.close();
  cleanup();
});

async function searchUsers(
  query: string,
  cookie: string | null = employeeCookie,
) {
  return app.inject({
    method: "GET",
    url: `/api/v1/users${query}`,
    ...(cookie ? { headers: { cookie } } : {}),
  });
}

describe("MH-75: GET /api/v1/users — Registered Users API Integration", () => {
  describe("Authentication & Authorization", () => {
    it("401: rejects unauthenticated requests", async () => {
      const res = await searchUsers("?name=Mario", null);
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toMatch(/Authentication required/i);
    });

    it("403: rejects requests made by a regular HIKER", async () => {
      const res = await searchUsers("?name=Mario", hikerCookie);
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toMatch("Insufficient permissions");
    });

    it("200: allows access by an EMPLOYEE", async () => {
      const res = await searchUsers("?name=Mario");
      expect(res.statusCode).toBe(200);
      expect(res.json()).toHaveLength(2);
    });

    it("200: allows access by a WARDEN", async () => {
      const res = await searchUsers("?name=Mario", wardenCookie);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toHaveLength(2);
    });
  });

  describe("Query by Email", () => {
    it("200: finds a registered hiker by exact email address", async () => {
      const res = await searchUsers(
        `?email=${encodeURIComponent(giuliaBianchi.email!)}`,
      );
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toHaveLength(1);
      expect(data[0]).toMatchObject({
        id: giuliaBianchi.id,
        email: giuliaBianchi.email,
        name: giuliaBianchi.name,
        surname: giuliaBianchi.surname,
        phoneNumber: giuliaBianchi.phoneNumber,
        type: giuliaBianchi.type,
      });
    });

    it("404: returns User Not Found when email does not exist", async () => {
      const res = await searchUsers("?email=unknown.user@example.test");
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe("User Not Found");
    });
  });

  describe("Query by Phone Number", () => {
    it("200: finds a registered hiker by phone number", async () => {
      const res = await searchUsers(
        `?phoneNumber=${encodeURIComponent(marioRossi.phoneNumber!)}`,
      );
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toHaveLength(1);
      expect(data[0]).toMatchObject({
        id: marioRossi.id,
        email: marioRossi.email,
        name: marioRossi.name,
        surname: marioRossi.surname,
        phoneNumber: marioRossi.phoneNumber,
        type: marioRossi.type,
      });
    });

    it("404: returns User Not Found when phone number does not exist", async () => {
      const res = await searchUsers(
        `?phoneNumber=${encodeURIComponent("+39999999999")}`,
      );
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe("User Not Found");
    });
  });

  describe("Query by Name and Surname", () => {
    it("200: finds multiple users matching the same first name", async () => {
      const res = await searchUsers("?name=Mario");
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toHaveLength(2);
      const surnames = data.map((u: { surname: string }) => u.surname).sort();
      expect(surnames).toEqual(
        [marioRossi.surname!, marioVerdi.surname!].sort(),
      );
    });

    it("200: performs case-insensitive name matching", async () => {
      const lower = await searchUsers(`?name=${marioRossi.name.toLowerCase()}`);
      expect(lower.statusCode).toBe(200);
      expect(lower.json()).toHaveLength(2);

      const upper = await searchUsers(`?name=${marioRossi.name.toUpperCase()}`);
      expect(upper.statusCode).toBe(200);
      expect(upper.json()).toHaveLength(2);
    });

    it("200: finds a user by surname only", async () => {
      const res = await searchUsers(`?surname=${giuliaBianchi.surname!}`);
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toHaveLength(1);
      expect(data[0].id).toBe(giuliaBianchi.id);
    });

    it("200: performs case-insensitive surname matching", async () => {
      const res = await searchUsers(
        `?surname=${giuliaBianchi.surname!.toLowerCase()}`,
      );
      expect(res.statusCode).toBe(200);
      expect(res.json()[0].name).toBe(giuliaBianchi.name);
    });

    it("200: filters by both name and surname simultaneously", async () => {
      const res = await searchUsers(
        `?name=${marioVerdi.name.toLowerCase()}&surname=${marioVerdi.surname!.toLowerCase()}`,
      );
      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toHaveLength(1);
      expect(data[0]).toMatchObject({
        id: marioVerdi.id,
        name: marioVerdi.name,
        surname: marioVerdi.surname,
        email: marioVerdi.email,
      });
    });

    it("404: returns User Not Found when name/surname combination does not match", async () => {
      const res = await searchUsers(
        `?name=${marioVerdi.name}&surname=Nonexistent`,
      );
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe("User Not Found");
    });

    it("404: returns User Not Found when empty search query parameters are passed", async () => {
      const res = await searchUsers("");
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe("User Not Found");
    });
  });

  describe("Security & Field Sanitization", () => {
    it("never exposes passwordHash in the user search response", async () => {
      const res = await searchUsers(`?name=${marioRossi.name}`);
      expect(res.statusCode).toBe(200);
      const data = res.json();
      for (const user of data) {
        expect(user).not.toHaveProperty("passwordHash");
        expect(user).not.toHaveProperty("password_hash");
        expect(user).toHaveProperty("id");
        expect(user).toHaveProperty("name");
        expect(user).toHaveProperty("surname");
        expect(user).toHaveProperty("email");
        expect(user).toHaveProperty("phoneNumber");
        expect(user).toHaveProperty("type");
      }
    });
  });

  describe("End-to-End Flow: MH-75 Search -> MH-07 Staff Reservation", () => {
    it("allows staff to search for a hiker by name and immediately book a table on their behalf", async () => {
      const futureDate = formatHutDate(3);
      const [table] = await testDb
        .insert(tablesTable)
        .values({ code: "T1", seats: 4 })
        .returning();
      const [slot] = await testDb
        .insert(timeSlotTable)
        .values([{ date: futureDate, from: "12:00", to: "14:00" }])
        .returning();
      await testDb
        .insert(tableAvailabilityTable)
        .values({ slotId: slot.id, tableId: table.id });

      const giuliaCookie = await loginAndGetCookie(
        app,
        giuliaBianchi.email!,
        TEST_PASSWORD,
      );

      // Step 1: Staff searches for hiker "Giulia"
      const searchRes = await app.inject({
        method: "GET",
        url: `/api/v1/users?name=${encodeURIComponent(giuliaBianchi.name)}`,
        headers: { cookie: employeeCookie },
      });
      expect(searchRes.statusCode).toBe(200);
      const hikers = searchRes.json();
      expect(hikers).toHaveLength(1);
      const hikerId = hikers[0].id;
      expect(hikerId).toBe(giuliaBianchi.id);

      // Step 2: Staff books the slot for Giulia (party size 2)
      const bookingRes = await app.inject({
        method: "POST",
        url: "/api/v1/staff/bookings",
        headers: { cookie: employeeCookie },
        payload: {
          hikerId,
          slotId: slot.id,
          partySize: 2,
        },
      });
      expect(bookingRes.statusCode).toBe(201);
      const booking = bookingRes.json();
      expect(booking.userId).toBe(giuliaBianchi.id);
      expect(booking.partySize).toBe(2);
      expect(booking.status).toBe("PLACED");

      // Step 3: Verify booking exists in database and is linked to Giulia
      const rows = await testDb
        .select()
        .from(reservationsTable)
        .where(eq(reservationsTable.userId, giuliaBianchi.id));
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("PLACED");
      expect(rows[0].tableId).toBe(table.id);

      // Step 4: Verify Giulia can see the reservation in her own bookings
      const myBookingsRes = await app.inject({
        method: "GET",
        url: "/api/v1/bookings/mine",
        headers: { cookie: giuliaCookie },
      });
      expect(myBookingsRes.statusCode).toBe(200);
      const myBookings = myBookingsRes.json();
      expect(myBookings).toHaveLength(1);
      expect(myBookings[0].id).toBe(rows[0].id);
      expect(myBookings[0].partySize).toBe(2);
    });
  });
});
