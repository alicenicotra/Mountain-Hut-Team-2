import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Client } from "@libsql/client";
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import {
  allergensTable,
  dishAllergenTable,
  dishesTable,
  usersTable,
} from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";

vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return {
    db,
    __integrationTestClient: client,
    __integrationTestCleanup: cleanup,
  };
});
const { db } = await import("#src/db/database");
const { __integrationTestClient: client, __integrationTestCleanup: cleanup } =
  (await import("#src/db/database")) as unknown as {
    __integrationTestClient: Client;
    __integrationTestCleanup: () => void;
  };
const { buildApp } = await import("#src/server");
const app = buildApp({ logger: false });
const password = "mh181-test-password";
let passwordHash = "";
const employee = "employee@example.test";
const hiker = "hiker@example.test";

beforeAll(async () => {
  passwordHash = await argon2.hash(password);
  await app.ready();
});
beforeEach(async () => {
  await resetTestDatabase(client);
  await db.insert(usersTable).values([
    {
      id: 1,
      email: employee,
      passwordHash,
      name: "Staff",
      surname: "Member",
      type: "EMPLOYEE",
    },
    {
      id: 2,
      email: hiker,
      passwordHash,
      name: "Test",
      surname: "Hiker",
      type: "HIKER",
    },
  ]);
  await db.insert(allergensTable).values([
    { id: 1, name: "Milk" },
    { id: 2, name: "Eggs" },
  ]);
});
afterAll(async () => {
  await app.close();
  await client.close();
  cleanup();
});

async function cookie(email: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password },
  });
  expect(response.statusCode).toBe(200);
  const header = response.headers["set-cookie"];
  return (Array.isArray(header) ? header : [header])
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.split(";")[0])
    .join("; ");
}
const payload = {
  name: "Gnocchi",
  course: "MAIN",
  description: "Potato gnocchi",
  allergenIds: [1, 2],
};
async function post(
  body: Record<string, unknown>,
  email: string | null = employee,
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/dishes",
    payload: body,
    ...(email ? { headers: { cookie: await cookie(email) } } : {}),
  });
}

describe("MH-181 POST /api/v1/dishes", () => {
  it("creates a reusable dish and persists its allergen links", async () => {
    const response = await post(payload);
    expect(response.statusCode).toBe(201);
    const dish = response.json();
    expect(dish).toMatchObject({
      name: "Gnocchi",
      description: "Potato gnocchi",
      course: "MAIN",
    });
    expect(
      await db
        .select()
        .from(dishAllergenTable)
        .where(eq(dishAllergenTable.dishId, dish.id)),
    ).toEqual(
      expect.arrayContaining([
        { dishId: dish.id, allergenId: 1 },
        { dishId: dish.id, allergenId: 2 },
      ]),
    );
    const list = await app.inject({ method: "GET", url: "/api/v1/dishes" });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toContainEqual(dish);
    const menu = await app.inject({
      method: "POST",
      url: "/api/v1/menus",
      headers: { cookie: await cookie(employee) },
      payload: { name: "New menu", type: "MODIFIED", dishes: [dish.id] },
    });
    expect(menu.statusCode).toBe(201);
  });
  it("requires staff authorization", async () => {
    expect((await post(payload, null)).statusCode).toBe(401);
    expect((await post(payload, hiker)).statusCode).toBe(403);
    expect(await db.select().from(dishesTable)).toHaveLength(0);
  });
  it("rejects duplicate names without inserting another dish", async () => {
    expect((await post(payload)).statusCode).toBe(201);
    expect((await post({ ...payload, name: " gnocchi " })).statusCode).toBe(
      409,
    );
    expect(await db.select().from(dishesTable)).toHaveLength(1);
  });
  it("rejects invalid names, courses and allergen IDs without partial writes", async () => {
    for (const body of [
      { ...payload, name: " " },
      { ...payload, course: "OTHER" },
      { ...payload, allergenIds: [999] },
      { ...payload, allergenIds: [1, 1] },
    ]) {
      expect((await post(body)).statusCode).toBe(400);
    }
    expect(await db.select().from(dishesTable)).toHaveLength(0);
    expect(await db.select().from(dishAllergenTable)).toHaveLength(0);
  });
  it("allows a dish with no allergens and no description", async () => {
    const response = await post({ name: "Rice", course: "SIDE" });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      name: "Rice",
      description: null,
      course: "SIDE",
    });
    expect(await db.select().from(dishAllergenTable)).toHaveLength(0);
  });
});
