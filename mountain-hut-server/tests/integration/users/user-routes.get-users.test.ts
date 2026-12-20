import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { buildApp } from "#src/server";
import { usersTable } from "#src/db/schema";
import type { FullUser, User } from "#src/users/user-repository";
import { getMockedDatabase } from "../helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import {
  seedRandomUserWithRole,
  seedUser,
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
let employee: FullUser;
let hiker: FullUser;
let luca: User;
let employeeCookie = "";
let hikerCookie = "";

beforeAll(async () => await app.ready());

beforeEach(async () => {
  await resetTestDatabase(client);
  employee = await seedRandomUserWithRole(testDb, "EMPLOYEE");
  hiker = await seedRandomUserWithRole(testDb, "HIKER");
  luca = await seedUser(testDb, {
    email: "luca.neri@example.com",
    name: "Luca",
    surname: "Neri",
    phoneNumber: "+393335554433",
    type: "EMPLOYEE",
  });
  employeeCookie = await loginAndGetCookie(app, employee.email, TEST_PASSWORD);
  hikerCookie = await loginAndGetCookie(app, hiker.email, TEST_PASSWORD);
});

afterAll(async () => {
  await app.close();
  client.close();
  cleanup();
});

const getUsers = (query: string, cookie: string | null = employeeCookie) =>
  app.inject({
    method: "GET",
    url: `/api/v1/users${query}`,
    ...(cookie ? { headers: { cookie } } : {}),
  });

const expectLuca = (user: Record<string, unknown>) => {
  expect(user).toMatchObject({
    email: luca.email,
    name: luca.name,
    surname: luca.surname,
  });
};

describe("GET /api/v1/users integration tests", () => {
  describe("Authentication & Authorization", () => {
    it("returns 401 Unauthorized when unauthenticated", async () => {
      const res = await getUsers("?name=Luca", null);

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "Authentication required" });
    });

    it("returns 403 Forbidden when requested by a HIKER", async () => {
      const res = await getUsers("?name=Luca", hikerCookie);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "Insufficient permissions" });
    });
  });

  describe("Successful User Retrieval (200 OK)", () => {
    it("fetches user by name only (get-existing-user-name-only.hurl)", async () => {
      const res = await getUsers("?name=Luca");

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBeGreaterThanOrEqual(1);
      expectLuca(data[0]);
    });

    it("fetches user by surname only (get-existing-user-surname-only.hurl)", async () => {
      const res = await getUsers("?surname=Neri");

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBeGreaterThanOrEqual(1);
      expectLuca(data[0]);
    });

    it("fetches user by name and surname (get-existing-user-name-surname.hurl)", async () => {
      const res = await getUsers("?name=Luca&surname=Neri");

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBeGreaterThanOrEqual(1);
      expectLuca(data[0]);
    });

    it("fetches user with uncapitalized name and surname (get-existing-name-surname-uncapitalized.hurl)", async () => {
      const res = await getUsers(
        `?name=${luca.name.toLowerCase()}&surname=${luca.surname!.toLowerCase()}`,
      );

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBeGreaterThanOrEqual(1);
      expectLuca(data[0]);
    });

    it("fetches user by email (get-existing-user-email.hurl)", async () => {
      const res = await getUsers(`?email=${encodeURIComponent(luca.email!)}`);

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBe(1);
      expectLuca(data[0]);
    });

    it("fetches user by phone number (get-existing-user-phone-number.hurl)", async () => {
      const res = await getUsers(
        `?phoneNumber=${encodeURIComponent(luca.phoneNumber!)}`,
      );

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBe(1);
      expectLuca(data[0]);
    });
  });

  describe("Not Found Handling (404 Not Found)", () => {
    it("returns 404 for non-existent user (get-nonexistent.hurl)", async () => {
      const res = await getUsers("?name=asdf");

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "User Not Found" });
    });

    it("returns 404 for empty / whitespace name (get-existing-user-empty-name.hurl)", async () => {
      const res = await getUsers("?name=%20");

      expect(res.statusCode).toBe(404);
    });

    it("returns 404 for empty / whitespace surname (get-existing-user-empty-surname.hurl)", async () => {
      const res = await getUsers("?surname=%20");

      expect(res.statusCode).toBe(404);
    });

    it("returns 404 for empty / whitespace email (get-existing-user-empty-email.hurl)", async () => {
      const res = await getUsers("?email=%20");

      expect(res.statusCode).toBe(404);
    });

    it("returns 404 for empty / whitespace phone number (get-existing-user-empty-phone-number.hurl)", async () => {
      const res = await getUsers("?phoneNumber=%20");

      expect(res.statusCode).toBe(404);
    });
  });
});

// MH-274: the staff find a hiker while typing, without the whole name
describe("GET /api/v1/users?q= (search while typing)", () => {
  let giulia: User;
  let gianni: User;

  async function search(q: string) {
    return app.inject({
      method: "GET",
      url: `/api/v1/users?${new URLSearchParams({ q })}`,
      headers: { cookie: employeeCookie },
    });
  }

  const names = (res: { json: () => { name: string }[] }) =>
    res.json().map((user) => user.name);

  beforeEach(async () => {
    giulia = await seedUser(testDb, {
      email: "giulia.verdi@example.com",
      name: "Giulia",
      surname: "Verdi",
      phoneNumber: "+393337778899",
      type: "HIKER",
    });
    gianni = await seedUser(testDb, {
      email: null,
      passwordHash: null,
      name: "Gianni",
      surname: null,
      phoneNumber: null,
      notes: null,
      emergencyContact: null,
      type: "THROWAWAY",
    });
  });

  it.each(["gi", "GI", "Giu"])(
    "finds the people whose name starts with %j",
    async (q) => {
      const res = await search(q);

      expect(res.statusCode).toBe(200);
      expect(names(res)).toContain(giulia.name);
    },
  );

  it("also finds people without surname, email or phone", async () => {
    const res = await search("gian");

    expect(res.statusCode).toBe(200);
    expect(names(res)).toEqual([gianni.name]);
  });

  it("matches the start of the surname and of the email", async () => {
    expect(
      names(await search(giulia.surname!.slice(0, 4).toLowerCase())),
    ).toEqual([giulia.name]);
    expect(names(await search(luca.email!.slice(0, 7)))).toEqual([luca.name]);
  });

  it("needs every word to match, in any order", async () => {
    expect(
      names(await search(`${giulia.name} ${giulia.surname!.slice(0, 3)}`)),
    ).toEqual([giulia.name]);
    expect(names(await search(`${giulia.surname} g`))).toEqual([giulia.name]);
    expect((await search(`${giulia.name} ${luca.surname}`)).statusCode).toBe(
      404,
    );
  });

  it("does not match the middle of a word", async () => {
    expect((await search(giulia.name.slice(2).toLowerCase())).statusCode).toBe(
      404,
    );
  });

  it.each(["333 7778", "+39 333 7778899", "7778899"])(
    "finds the phone numbers that contain the digits of %j",
    async (q) => {
      expect(names(await search(q))).toEqual([giulia.name]);
    },
  );

  it("treats % and _ as plain characters, not as wildcards", async () => {
    expect((await search("%%")).statusCode).toBe(404);
    expect((await search("g_")).statusCode).toBe(404);
  });

  it("refuses a search shorter than 2 characters", async () => {
    expect((await search("g")).statusCode).toBe(400);
  });

  it("returns at most 20 people, sorted by surname", async () => {
    await testDb.insert(usersTable).values(
      Array.from({ length: 25 }, (_, i) => ({
        email: `walker${i}@example.com`,
        passwordHash: employee.passwordHash,
        name: "Walker",
        surname: `Surname ${String(i).padStart(2, "0")}`,
        phoneNumber: `+3934000000${String(i).padStart(2, "0")}`,
        type: "HIKER" as const,
      })),
    );

    const res = await search("walker");

    expect(res.statusCode).toBe(200);
    const surnames = res
      .json()
      .map((user: { surname: string }) => user.surname);
    expect(surnames).toHaveLength(20);
    expect(surnames[0]).toBe("Surname 00");
    expect(surnames[19]).toBe("Surname 19");
  });

  it("is for staff only", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/users?q=gi",
      headers: { cookie: hikerCookie },
    });

    expect(res.statusCode).toBe(403);
  });
});
