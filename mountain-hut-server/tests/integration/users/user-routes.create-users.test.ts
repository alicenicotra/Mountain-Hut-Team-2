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
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { usersTable, passwordResetTokensTable } from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { emailSender } from "#src/notifications/sender";
import { getMockedDatabase } from "../helpers/db.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

vi.spyOn(emailSender, "send").mockResolvedValue(undefined);

const { db: testDb, client, cleanup } = await getMockedDatabase();

const { buildApp } = await import("#src/server");
const app = buildApp({ logger: false });

const TEST_PASSWORD = "Password123!";
let passwordHash: string;
let employeeCookie = "";
let hikerCookie = "";

async function seedUsers() {
  await resetTestDatabase(client);

  await testDb.insert(usersTable).values([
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
  vi.clearAllMocks();
  await seedUsers();
  employeeCookie = await login("staff@hut.test");
  hikerCookie = await login("hiker@hut.test");
});

afterAll(async () => {
  await app.close();
  await client.close();
  cleanup();
});

describe("POST /api/v1/users integration tests (create users)", () => {
  describe("Authentication & Authorization", () => {
    it("returns 401 Unauthorized when unauthenticated", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        payload: {
          type: "TEMPORARY",
          name: "Paolo",
          surname: "Bianchi",
          email: "paolo.temp@example.com",
          phoneNumber: "+39333444555",
        },
      });

      expect(res.statusCode).toBe(StatusCodes.UNAUTHORIZED);
      expect(res.json()).toEqual({ error: "Authentication required" });
    });

    it("returns 403 Forbidden when requested by a HIKER", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { cookie: hikerCookie },
        payload: {
          type: "TEMPORARY",
          name: "Paolo",
          surname: "Bianchi",
          email: "paolo.temp@example.com",
          phoneNumber: "+39333444555",
        },
      });

      expect(res.statusCode).toBe(StatusCodes.FORBIDDEN);
      expect(res.json()).toEqual({
        error: "Insufficient permissions",
      });
    });
  });

  describe("Temporary Accounts (created by employee)", () => {
    it("creates a temporary account with an automatically generated password", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { cookie: employeeCookie },
        payload: {
          email: "paolo.temp@example.com",
          name: "Paolo",
          surname: "Bianchi",
          phoneNumber: "+39333444555",
          type: "TEMPORARY",
        },
      });

      expect(res.statusCode).toBe(StatusCodes.CREATED);

      const body = res.json();
      expect(body.id).toBeTypeOf("number");
      expect(body.type).toBe("TEMPORARY");
      expect(body.email).toBe("paolo.temp@example.com");
      expect(body.name).toBe("Paolo");
      expect(body.surname).toBe("Bianchi");
      expect(body.phoneNumber).toBe("+39333444555");
      expect(body.temporaryPassword).toMatch(/^PaoloBianchi\d{3}$/);

      // Verify user in database
      const [savedUser] = await testDb
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, body.id));
      expect(savedUser).toBeDefined();
      expect(savedUser.email).toBe("paolo.temp@example.com");
      expect(savedUser.type).toBe("TEMPORARY");
      expect(savedUser.passwordHash).not.toBeNull();
      const passwordValid = await argon2.verify(
        savedUser.passwordHash!,
        body.temporaryPassword,
      );
      expect(passwordValid).toBe(true);

      // Verify password reset token was created for user
      const [tokenRow] = await testDb
        .select()
        .from(passwordResetTokensTable)
        .where(eq(passwordResetTokensTable.userId, body.id));
      expect(tokenRow).toBeDefined();

      // Verify setup email with temporary password and reset link was sent
      expect(emailSender.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "paolo.temp@example.com",
          subject: "Mountain Hut — Your temporary password and setup link",
          text: expect.stringContaining(body.temporaryPassword),
        }),
      );
    });

    it("returns 409 Conflict if email already exists", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { cookie: employeeCookie },
        payload: {
          email: "staff@hut.test",
          name: "Duplicate",
          surname: "Staff",
          phoneNumber: "+39333999999",
          type: "TEMPORARY",
        },
      });

      expect(res.statusCode).toBe(StatusCodes.CONFLICT);
      expect(res.json()).toEqual({
        error: "An account with this email already exists",
      });
    });
  });

  describe("Throwaway Accounts (name and optional phone number)", () => {
    it("creates a throwaway account with only name and valid user_id", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { cookie: employeeCookie },
        payload: {
          type: "THROWAWAY",
          name: "Quick Booking Guest",
        },
      });

      expect(res.statusCode).toBe(StatusCodes.CREATED);
      const body = res.json();
      expect(body.id).toBeTypeOf("number");
      expect(body.email).toBeNull();
      expect(body.name).toBe("Quick Booking Guest");
      expect(body.surname).toBeNull();
      expect(body.phoneNumber).toBeNull();
      expect(body.type).toBe("THROWAWAY");

      // Verify user in database
      const [savedUser] = await testDb
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, body.id));
      expect(savedUser).toBeDefined();
      expect(savedUser.email).toBeNull();
      expect(savedUser.passwordHash).toBeNull();
      expect(savedUser.type).toBe("THROWAWAY");
    });

    it("creates a throwaway account with name and phone number", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { cookie: employeeCookie },
        payload: {
          type: "THROWAWAY",
          name: "John",
          phoneNumber: "+39333888777",
        },
      });

      expect(res.statusCode).toBe(StatusCodes.CREATED);
      const body = res.json();
      expect(body.id).toBeTypeOf("number");
      expect(body.email).toBeNull();
      expect(body.name).toBe("John");
      expect(body.surname).toBeNull();
      expect(body.phoneNumber).toBe("+39333888777");
      expect(body.type).toBe("THROWAWAY");

      // Verify user in database
      const [savedUser] = await testDb
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, body.id));
      expect(savedUser).toBeDefined();
      expect(savedUser.email).toBeNull();
      expect(savedUser.phoneNumber).toBe("+39333888777");
      expect(savedUser.passwordHash).toBeNull();
      expect(savedUser.type).toBe("THROWAWAY");
    });

    it("persists optional notes and emergencyContact when creating a user", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { cookie: employeeCookie },
        payload: {
          email: "notes.temp@example.com",
          name: "Elena",
          surname: "Neri",
          phoneNumber: "+39333555666",
          type: "TEMPORARY",
          notes: "Arriving late",
          emergencyContact: "+39 333 777 8888",
        },
      });

      expect(res.statusCode).toBe(StatusCodes.CREATED);
      const body = res.json();
      expect(body.notes).toBe("Arriving late");
      expect(body.emergencyContact).toBe("+39 333 777 8888");

      const [savedUser] = await testDb
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, body.id));
      expect(savedUser.notes).toBe("Arriving late");
      expect(savedUser.emergencyContact).toBe("+39 333 777 8888");
    });
  });
});
