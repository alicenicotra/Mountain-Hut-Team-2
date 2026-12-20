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
import {
  dishesTable,
  menuDishesTable,
  menusTable,
  timeSlotMenuTable,
  timeSlotTable,
  usersTable,
} from "#src/db/schema";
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

const FUTURE_DATE = "2099-07-15";
const PAST_DATE = "2020-01-01";
const TEST_PASSWORD = "Password123!";

let passwordHash: string;
let employeeCookie = "";
let wardenCookie = "";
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
      email: "warden@hut.test",
      passwordHash,
      name: "Hut",
      surname: "Warden",
      phoneNumber: "+393334445555",
      type: "WARDEN",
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

async function seedFixture() {
  const [dish1, dish2, dish3] = await testDb
    .insert(dishesTable)
    .values([
      { name: "Polenta", course: "MAIN" },
      { name: "Strudel", course: "DESSERT" },
      { name: "Soup", course: "APPETIZER" },
    ])
    .returning();

  const [templateMenu] = await testDb
    .insert(menusTable)
    .values({ name: "Alpine Lunch", type: "TEMPLATE" })
    .returning();

  await testDb.insert(menuDishesTable).values([
    { menuId: templateMenu.id, dishId: dish1.id },
    { menuId: templateMenu.id, dishId: dish2.id },
  ]);

  const [slot1, slot2] = await testDb
    .insert(timeSlotTable)
    .values([
      { date: FUTURE_DATE, from: "12:00", to: "13:30" },
      { date: FUTURE_DATE, from: "13:30", to: "15:00" },
    ])
    .returning();

  await testDb.insert(timeSlotMenuTable).values([
    { slotId: slot1.id, menuId: templateMenu.id },
    { slotId: slot2.id, menuId: templateMenu.id },
  ]);

  return { dish1, dish2, dish3, templateMenu, slot1, slot2 };
}

beforeAll(async () => {
  passwordHash = await argon2.hash(TEST_PASSWORD);
  await app.ready();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await seedUsers();
  employeeCookie = await login("staff@hut.test");
  wardenCookie = await login("warden@hut.test");
  hikerCookie = await login("hiker@hut.test");
});

afterAll(async () => {
  await app.close();
  client.close();
  cleanup();
});

describe("Slot menu customization and removal", () => {
  it("requires staff role for POST and DELETE", async () => {
    const { templateMenu, slot1 } = await seedFixture();

    const unauthPost = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot1.id}/menus/${templateMenu.id}`,
      payload: { dishes: [] },
    });
    expect(unauthPost.statusCode).toBe(StatusCodes.UNAUTHORIZED);

    const hikerPost = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot1.id}/menus/${templateMenu.id}`,
      headers: { cookie: hikerCookie },
      payload: { dishes: [] },
    });
    expect(hikerPost.statusCode).toBe(StatusCodes.FORBIDDEN);

    const hikerDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/slots/${slot1.id}/menus/${templateMenu.id}`,
      headers: { cookie: hikerCookie },
    });
    expect(hikerDelete.statusCode).toBe(StatusCodes.FORBIDDEN);
  });

  it("performs copy-on-write for a single slot without affecting other slots", async () => {
    const { dish1, dish3, templateMenu, slot1, slot2 } = await seedFixture();

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot1.id}/menus/${templateMenu.id}`,
      headers: { cookie: employeeCookie },
      payload: { dishes: [dish1.id, dish3.id] },
    });

    expect(res.statusCode).toBe(StatusCodes.CREATED);
    const created = res.json();
    expect(created.type).toBe("EXTRAORDINARY");
    expect(created.id).not.toBe(templateMenu.id);
    expect(created.dishIds).toEqual([dish1.id, dish3.id]);

    // Original TEMPLATE menu is untouched, and slot2 still uses it
    const mealsRes = await app.inject({
      method: "GET",
      url: `/api/v1/meals?date=${FUTURE_DATE}`,
    });
    expect(mealsRes.statusCode).toBe(StatusCodes.OK);
    const meals = mealsRes.json();

    const mealSlot1 = meals.find(
      (s: { slotId: number }) => s.slotId === slot1.id,
    );
    const mealSlot2 = meals.find(
      (s: { slotId: number }) => s.slotId === slot2.id,
    );

    expect(mealSlot1.menus).toHaveLength(1);
    expect(mealSlot1.menus[0].id).toBe(created.id);
    expect(mealSlot1.menus[0].type).toBe("EXTRAORDINARY");
    expect(
      mealSlot1.menus[0].dishes.map((d: { id: number }) => d.id).sort(),
    ).toEqual([dish1.id, dish3.id].sort());

    expect(mealSlot2.menus).toHaveLength(1);
    expect(mealSlot2.menus[0].id).toBe(templateMenu.id);
    expect(mealSlot2.menus[0].type).toBe("TEMPLATE");
    expect(mealSlot2.menus[0].dishes).toHaveLength(2);
  });

  it("updates an exclusively assigned EXTRAORDINARY menu in place", async () => {
    const { dish1, dish2, dish3, templateMenu, slot1 } = await seedFixture();

    const firstRes = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot1.id}/menus/${templateMenu.id}`,
      headers: { cookie: wardenCookie },
      payload: { name: "Special One", dishes: [dish1.id] },
    });
    expect(firstRes.statusCode).toBe(StatusCodes.CREATED);
    const firstMenuId = firstRes.json().id;

    const secondRes = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot1.id}/menus/${firstMenuId}`,
      headers: { cookie: wardenCookie },
      payload: { name: "Special One", dishes: [dish2.id, dish3.id] },
    });
    expect(secondRes.statusCode).toBe(StatusCodes.OK);
    expect(secondRes.json().id).toBe(firstMenuId);
    expect(secondRes.json().name).toBe("Special One");

    const renamedRes = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot1.id}/menus/${firstMenuId}`,
      headers: { cookie: wardenCookie },
      payload: { name: "Special Two", dishes: [dish1.id] },
    });
    expect(renamedRes.statusCode).toBe(StatusCodes.OK);
    expect(renamedRes.json().id).toBe(firstMenuId);

    const oldMenus = await testDb
      .select()
      .from(menusTable)
      .where(eq(menusTable.id, firstMenuId));
    expect(oldMenus).toHaveLength(1);
    expect(oldMenus[0].name).toBe("Special Two");
    const updatedDishes = await testDb
      .select()
      .from(menuDishesTable)
      .where(eq(menuDishesTable.menuId, firstMenuId));
    expect(updatedDishes.map((row) => row.dishId)).toEqual([dish1.id]);
  });

  it("generates a unique name when the source menu name is unchanged", async () => {
    const { dish1, templateMenu, slot1 } = await seedFixture();

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot1.id}/menus/${templateMenu.id}`,
      headers: { cookie: employeeCookie },
      payload: { name: templateMenu.name, dishes: [dish1.id] },
    });

    expect(response.statusCode).toBe(StatusCodes.CREATED);
    expect(response.json().name).toBe(`${templateMenu.name} (${FUTURE_DATE} 12:00)`);
  });

  it("lists full menu details assigned to a slot", async () => {
    const { templateMenu, slot1 } = await seedFixture();

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/slots/${slot1.id}/menus`,
    });

    expect(response.statusCode).toBe(StatusCodes.OK);
    expect(response.json()).toHaveLength(1);
    expect(response.json()[0]).toMatchObject({
      id: templateMenu.id,
      name: templateMenu.name,
      type: "TEMPLATE",
      dishes: expect.arrayContaining([
        expect.objectContaining({ name: "Polenta" }),
        expect.objectContaining({ name: "Strudel" }),
      ]),
    });
  });

  it("deletes a menu only for the given slot and cleans up orphaned EXTRAORDINARY menus", async () => {
    const { dish3, templateMenu, slot1, slot2 } = await seedFixture();

    // Deleting TEMPLATE menu from slot1 leaves templateMenu and slot2 intact
    const delTemplateRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/slots/${slot1.id}/menus/${templateMenu.id}`,
      headers: { cookie: employeeCookie },
    });
    expect(delTemplateRes.statusCode).toBe(StatusCodes.NO_CONTENT);

    const remainingTemplate = await testDb
      .select()
      .from(menusTable)
      .where(eq(menusTable.id, templateMenu.id));
    expect(remainingTemplate).toHaveLength(1);

    const slot2Links = await testDb
      .select()
      .from(timeSlotMenuTable)
      .where(eq(timeSlotMenuTable.slotId, slot2.id));
    expect(slot2Links).toHaveLength(1);

    // Customize slot2 then delete its EXTRAORDINARY menu -> menu row is also deleted
    const customRes = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot2.id}/menus/${templateMenu.id}`,
      headers: { cookie: employeeCookie },
      payload: { dishes: [dish3.id] },
    });
    expect(customRes.statusCode).toBe(StatusCodes.CREATED);
    const customId = customRes.json().id;

    const delCustomRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/slots/${slot2.id}/menus/${customId}`,
      headers: { cookie: employeeCookie },
    });
    expect(delCustomRes.statusCode).toBe(StatusCodes.NO_CONTENT);

    const orphaned = await testDb
      .select()
      .from(menusTable)
      .where(eq(menusTable.id, customId));
    expect(orphaned).toHaveLength(0);
  });

  it("returns appropriate errors for missing assignments, duplicate names, and past slots", async () => {
    const { dish1, templateMenu, slot1 } = await seedFixture();
    await testDb.insert(menusTable).values({ name: "Already Taken", type: "MODIFIED" });

    // A name already used by another menu -> 409
    const dupRes = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${slot1.id}/menus/${templateMenu.id}`,
      headers: { cookie: employeeCookie },
      payload: { name: "Already Taken", dishes: [dish1.id] },
    });
    expect(dupRes.statusCode).toBe(StatusCodes.CONFLICT);

    // Past slot -> 400
    const [pastSlot] = await testDb
      .insert(timeSlotTable)
      .values({ date: PAST_DATE, from: "12:00", to: "13:00" })
      .returning();
    await testDb
      .insert(timeSlotMenuTable)
      .values({ slotId: pastSlot.id, menuId: templateMenu.id });

    const pastPost = await app.inject({
      method: "POST",
      url: `/api/v1/slots/${pastSlot.id}/menus/${templateMenu.id}`,
      headers: { cookie: employeeCookie },
      payload: { dishes: [dish1.id] },
    });
    expect(pastPost.statusCode).toBe(StatusCodes.BAD_REQUEST);

    const pastDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/slots/${pastSlot.id}/menus/${templateMenu.id}`,
      headers: { cookie: employeeCookie },
    });
    expect(pastDelete.statusCode).toBe(StatusCodes.BAD_REQUEST);
  });
});
