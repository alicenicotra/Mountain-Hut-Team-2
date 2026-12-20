import Fastify, { type FastifyRequest } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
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
import * as schema from "#src/db/schema";

vi.mock("#src/db/database", async () => {
  const { drizzle } = await import("drizzle-orm/libsql");
  return { db: drizzle(":memory:") };
});

import { db as testDb } from "#src/db/database";
import { dishRoutes } from "#src/menus/dishes/dish-routes";
import { menuRoutes } from "#src/menus/menu-routes";
import { MenuRepository } from "#src/menus/menu-repository";
import { slotRoutes } from "#src/slots/slot-routes";
import { tableRoutes } from "#src/slots/tables/table-routes";
import { errorHandlerPlugin } from "#src/shared/plugins/error-handler";

let app: ReturnType<typeof Fastify>;

beforeAll(async () => {
  await testDb.$client.executeMultiple(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE dishes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      course TEXT NOT NULL
    );
    CREATE TABLE menus (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL
    );
    CREATE TABLE menu_dishes (
      menu_id INTEGER NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
      dish_id INTEGER NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
      PRIMARY KEY (menu_id, dish_id)
    );
    CREATE TABLE tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      seats INTEGER NOT NULL
    );
    CREATE TABLE time_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      "from" TEXT NOT NULL,
      "to" TEXT NOT NULL,
      UNIQUE(date, "from", "to")
    );
    CREATE TABLE table_availability (
      slot_id INTEGER NOT NULL REFERENCES time_slots(id) ON DELETE CASCADE,
      table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
      PRIMARY KEY (slot_id, table_id)
    );
    CREATE TABLE timeslot_menu (
      slot_id INTEGER NOT NULL REFERENCES time_slots(id) ON DELETE CASCADE,
      menu_id INTEGER NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
      PRIMARY KEY (slot_id, menu_id)
    );
  `);
});

beforeEach(async () => {
  await testDb.delete(schema.timeSlotMenuTable);
  await testDb.delete(schema.tableAvailabilityTable);
  await testDb.delete(schema.timeSlotTable);
  await testDb.delete(schema.tablesTable);
  await testDb.delete(schema.menuDishesTable);
  await testDb.delete(schema.menusTable);
  await testDb.delete(schema.dishesTable);

  await testDb.insert(schema.dishesTable).values([
    { id: 1, name: "Polenta", description: null, course: "MAIN" },
    { id: 2, name: "Strudel", description: null, course: "DESSERT" },
  ]);

  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.register(errorHandlerPlugin);
  app.addHook("preHandler", async (request: FastifyRequest) => {
    request.user = { id: 1, type: "EMPLOYEE" } as FastifyRequest["user"];
  });
  await app.register(menuRoutes, { prefix: "/menus" });
  await app.register(dishRoutes, { prefix: "/dishes" });
  await app.register(slotRoutes);
  await app.register(tableRoutes, { prefix: "/tables" });
  await app.ready();
});

afterEach(async () => {
  vi.useRealTimers();
  await app.close();
});

afterAll(() => {
  testDb.$client.close();
});

function assertNoSqlText(body: unknown) {
  const text = JSON.stringify(body);
  expect(text).not.toMatch(/SQLITE|insert into|select |constraint failed/i);
}

describe("MH-182: menu and slot validation fixes", () => {
  it("returns 409 with no SQL text when creating a menu whose name already exists", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/menus",
      payload: { name: "Alpine", type: "TEMPLATE", dishes: [1] },
    });
    expect(first.statusCode).toBe(201);

    const duplicate = await app.inject({
      method: "POST",
      url: "/menus",
      payload: { name: "Alpine", type: "TEMPLATE", dishes: [2] },
    });
    expect(duplicate.statusCode).toBe(409);
    assertNoSqlText(duplicate.json());
    expect(duplicate.json()).toEqual({
      error: "A menu with this name already exists",
    });
  });

  it("returns 400 with no SQL text when creating a menu with a non-existent dish ID", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/menus",
      payload: { name: "Ghost Dish Menu", type: "TEMPLATE", dishes: [1, 999] },
    });
    expect(res.statusCode).toBe(400);
    assertNoSqlText(res.json());
    expect(res.json()).toEqual({ error: "Dishes not found: 999" });
  });

  it("returns 400 with no SQL text when creating a menu with the same dish listed twice", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/menus",
      payload: {
        name: "Duplicate Dish Menu",
        type: "TEMPLATE",
        dishes: [1, 1],
      },
    });
    expect(res.statusCode).toBe(400);
    assertNoSqlText(res.json());
  });

  it("returns 400 with no SQL text when creating a slot with duplicate menuIds", async () => {
    await testDb.insert(schema.menusTable).values({
      id: 1,
      name: "Menu 1",
      type: "TEMPLATE",
    });

    const res = await app.inject({
      method: "POST",
      url: "/slots",
      payload: {
        date: "2099-12-01",
        from: "12:00",
        to: "14:00",
        tableIds: [],
        menuIds: [1, 1],
      },
    });
    expect(res.statusCode).toBe(400);
    assertNoSqlText(res.json());
  });

  it("rejects linking a slot to a CANCELED menu in MenuRepository.verifyIds and POST /slots", async () => {
    await testDb.insert(schema.menusTable).values([
      { id: 1, name: "Active Menu", type: "TEMPLATE" },
      { id: 2, name: "Cancelled Menu", type: "CANCELED" },
    ]);

    expect(await MenuRepository.verifyIds([1, 2])).toEqual([2]);

    const res = await app.inject({
      method: "POST",
      url: "/slots",
      payload: {
        date: "2099-12-01",
        from: "12:00",
        to: "14:00",
        tableIds: [],
        menuIds: [1, 2],
      },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Invalid menus: 2" });
  });

  it("blocks creating a slot whose start time has already passed today", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T18:30:00+01:00"));

    const pastToday = await app.inject({
      method: "POST",
      url: "/slots",
      payload: {
        date: "2026-11-30",
        from: "08:00",
        to: "10:00",
        tableIds: [],
        menuIds: [],
      },
    });
    expect(pastToday.statusCode).toBe(400);
    expect(pastToday.json()).toEqual({
      error: "Cannot create a slot in the past",
    });

    const laterToday = await app.inject({
      method: "POST",
      url: "/slots",
      payload: {
        date: "2026-11-30",
        from: "19:00",
        to: "21:00",
        tableIds: [],
        menuIds: [],
      },
    });
    expect(laterToday.statusCode).toBe(201);
  });

  it("compares table codes case-insensitively (T7 and t7 cannot both exist)", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/tables",
      payload: { code: "T7", seats: 4 },
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: "POST",
      url: "/tables",
      payload: { code: "t7", seats: 4 },
    });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({ error: "Table code T7 already exists" });
  });
});

describe("MH-172: menu and dish routes coverage", () => {
  it("GET /dishes returns all dishes", async () => {
    const res = await app.inject({ method: "GET", url: "/dishes" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { id: 1, name: "Polenta", description: null, course: "MAIN" },
      { id: 2, name: "Strudel", description: null, course: "DESSERT" },
    ]);
  });

  it("GET /menus returns empty array when none exist, then returns menus with dishes and supports type filter", async () => {
    const empty = await app.inject({ method: "GET", url: "/menus" });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual([]);

    await app.inject({
      method: "POST",
      url: "/menus",
      payload: { name: "Regular", type: "TEMPLATE", dishes: [1, 2] },
    });
    await app.inject({
      method: "POST",
      url: "/menus",
      payload: { name: "Custom", type: "MODIFIED", dishes: [1] },
    });

    const all = await app.inject({ method: "GET", url: "/menus" });
    expect(all.statusCode).toBe(200);
    expect(all.json()).toHaveLength(2);
    expect(all.json()[0].dishes).toHaveLength(2);

    const templates = await app.inject({
      method: "GET",
      url: "/menus?type=TEMPLATE",
    });
    expect(templates.statusCode).toBe(200);
    expect(templates.json()).toHaveLength(1);
    expect(templates.json()[0].name).toBe("Regular");
  });

  it("DELETE /menus/:id soft-deletes an existing menu (204) and returns 404 when missing", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/menus",
      payload: { name: "To Cancel", type: "TEMPLATE", dishes: [1] },
    });
    const { id } = created.json() as { id: number };

    const del = await app.inject({ method: "DELETE", url: `/menus/${id}` });
    expect(del.statusCode).toBe(204);

    const canceled = await app.inject({
      method: "GET",
      url: "/menus?type=CANCELED",
    });
    expect(canceled.json()).toHaveLength(1);
    expect(canceled.json()[0].id).toBe(id);

    const missing = await app.inject({
      method: "DELETE",
      url: "/menus/99999",
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: "Menu not found" });
  });

  it("MenuRepository.verifyIds returns empty array for empty input", async () => {
    expect(await MenuRepository.verifyIds([])).toEqual([]);
  });
});
