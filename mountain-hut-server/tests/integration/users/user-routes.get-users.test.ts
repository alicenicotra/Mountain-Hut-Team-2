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
import { usersTable } from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { getMockedDatabase } from "../helpers/db.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

const { db: testDb, client, cleanup } = await getMockedDatabase();
const { buildApp } = await import("#src/server");

const app = buildApp({ logger: false });

const TEST_PASSWORD = "Password123!";
let passwordHash: string;
let employeeCookie = "";
let hikerCookie = "";

const LUCA_USER = {
  email: "luca.neri@example.com",
  name: "Luca",
  surname: "Neri",
  phoneNumber: "+393335554433",
  type: "EMPLOYEE" as const,
};

async function seedUsers() {
  await resetTestDatabase(client);

  await testDb.insert(usersTable).values([
    {
      ...LUCA_USER,
      passwordHash,
    },
    {
      email: "staff@hut.test",
      passwordHash,
      name: "Staff",
      surname: "Member",
      phoneNumber: "+393330001111",
      type: "EMPLOYEE",
    },
    {
      email: "hiker@hut.test",
      passwordHash,
      name: "Hiker",
      surname: "One",
      phoneNumber: "+393332223333",
      type: "HIKER",
    },
  ]);
}

async function login(email: string): Promise<string> {
  return loginAndGetCookie(app, email, TEST_PASSWORD);
}

beforeAll(async () => {
  passwordHash = await argon2.hash(TEST_PASSWORD);
  await app.ready();
});

beforeEach(async () => {
  await seedUsers();
  employeeCookie = await login("staff@hut.test");
  hikerCookie = await login("hiker@hut.test");
});

afterAll(async () => {
  await app.close();
  await client.close();
  cleanup();
});

describe("GET /api/v1/users integration tests", () => {
  describe("Authentication & Authorization", () => {
    it("returns 401 Unauthorized when unauthenticated", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?name=Luca",
      });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "Authentication required" });
    });

    it("returns 403 Forbidden when requested by a HIKER", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?name=Luca",
        headers: { cookie: hikerCookie },
      });

      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "Insufficient permissions" });
    });
  });

  describe("Successful User Retrieval (200 OK)", () => {
    it("fetches user by name only (get-existing-user-name-only.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?name=Luca",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBeGreaterThanOrEqual(1);
      expect(data[0].email).toBe("luca.neri@example.com");
      expect(data[0].name).toBe("Luca");
      expect(data[0].surname).toBe("Neri");
    });

    it("fetches user by surname only (get-existing-user-surname-only.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?surname=Neri",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBeGreaterThanOrEqual(1);
      expect(data[0].email).toBe("luca.neri@example.com");
      expect(data[0].name).toBe("Luca");
      expect(data[0].surname).toBe("Neri");
    });

    it("fetches user by name and surname (get-existing-user-name-surname.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?name=Luca&surname=Neri",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBeGreaterThanOrEqual(1);
      expect(data[0].email).toBe("luca.neri@example.com");
      expect(data[0].name).toBe("Luca");
      expect(data[0].surname).toBe("Neri");
    });

    it("fetches user with uncapitalized name and surname (get-existing-name-surname-uncapitalized.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?name=luca&surname=neri",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBeGreaterThanOrEqual(1);
      expect(data[0].email).toBe("luca.neri@example.com");
      expect(data[0].name).toBe("Luca");
      expect(data[0].surname).toBe("Neri");
    });

    it("fetches user by email (get-existing-user-email.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?email=luca.neri@example.com",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBe(1);
      expect(data[0].email).toBe("luca.neri@example.com");
      expect(data[0].name).toBe("Luca");
      expect(data[0].surname).toBe("Neri");
    });

    it("fetches user by phone number (get-existing-user-phone-number.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?phoneNumber=%2B393335554433",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data).toBeInstanceOf(Array);
      expect(data.length).toBe(1);
      expect(data[0].email).toBe("luca.neri@example.com");
      expect(data[0].name).toBe("Luca");
      expect(data[0].surname).toBe("Neri");
    });
  });

  describe("Not Found Handling (404 Not Found)", () => {
    it("returns 404 for non-existent user (get-nonexistent.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?name=asdf",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "User Not Found" });
    });

    it("returns 404 for empty / whitespace name (get-existing-user-empty-name.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?name=%20",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(404);
    });

    it("returns 404 for empty / whitespace surname (get-existing-user-empty-surname.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?surname=%20",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(404);
    });

    it("returns 404 for empty / whitespace email (get-existing-user-empty-email.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?email=%20",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(404);
    });

    it("returns 404 for empty / whitespace phone number (get-existing-user-empty-phone-number.hurl)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/users?phoneNumber=%20",
        headers: { cookie: employeeCookie },
      });

      expect(res.statusCode).toBe(404);
    });
  });
});

// MH-274: the staff find a hiker while typing, without the whole name
describe("GET /api/v1/users?q= (search while typing)", () => {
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
    await testDb.insert(usersTable).values([
      {
        email: "giulia.verdi@example.com",
        passwordHash,
        name: "Giulia",
        surname: "Verdi",
        phoneNumber: "+393337778899",
        type: "HIKER",
      },
      // created at the hut, without email or phone
      {
        email: null,
        passwordHash: null,
        name: "Gianni",
        surname: null,
        phoneNumber: null,
        type: "THROWAWAY",
      },
    ]);
  });

  it.each(["gi", "GI", "Giu"])(
    "finds the people whose name starts with %j",
    async (q) => {
      const res = await search(q);

      expect(res.statusCode).toBe(200);
      expect(names(res)).toContain("Giulia");
    },
  );

  it("also finds people without surname, email or phone", async () => {
    const res = await search("gian");

    expect(res.statusCode).toBe(200);
    expect(names(res)).toEqual(["Gianni"]);
  });

  it("matches the start of the surname and of the email", async () => {
    expect(names(await search("verd"))).toEqual(["Giulia"]);
    expect(names(await search("luca.ne"))).toEqual(["Luca"]);
  });

  it("needs every word to match, in any order", async () => {
    expect(names(await search("giulia ver"))).toEqual(["Giulia"]);
    expect(names(await search("verdi g"))).toEqual(["Giulia"]);
    expect((await search("giulia neri")).statusCode).toBe(404);
  });

  it("does not match the middle of a word", async () => {
    expect((await search("ulia")).statusCode).toBe(404);
  });

  it.each(["333 7778", "+39 333 7778899", "7778899"])(
    "finds the phone numbers that contain the digits of %j",
    async (q) => {
      expect(names(await search(q))).toEqual(["Giulia"]);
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
        passwordHash,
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
