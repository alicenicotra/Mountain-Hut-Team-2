import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { allergensTable } from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { getMockedDatabase } from "../helpers/db.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

const { db: testDb, client, cleanup } = await getMockedDatabase();
const { buildApp } = await import("#src/server");
const { AllergenRepository } =
  await import("#src/menus/allergens/allergen-repository");

const app = buildApp({ logger: false });

const SEED_ALLERGENS = [
  { id: 1, name: "Milk" },
  { id: 2, name: "Eggs" },
  { id: 3, name: "Peanuts" },
  { id: 4, name: "Tree Nuts" },
  { id: 5, name: "Soybeans" },
  { id: 6, name: "Wheat" },
  { id: 7, name: "Fish" },
  { id: 8, name: "Shellfish" },
];

async function seedAllergens() {
  await resetTestDatabase(client);
  await testDb.insert(allergensTable).values(SEED_ALLERGENS);
}

beforeAll(async () => {
  await app.ready();
});

beforeEach(async () => {
  await seedAllergens();
});

afterAll(async () => {
  await app.close();
  client.close();
  cleanup();
});

describe("Allergens API & Service", () => {
  describe("listAllergens", () => {
    it("returns all allergens ordered by id", async () => {
      const result = await AllergenRepository.listAllergens();
      expect(result).toHaveLength(8);
      expect(result).toEqual(SEED_ALLERGENS);
    });

    it("returns an empty list when no allergens exist", async () => {
      await resetTestDatabase(client);
      const result = await AllergenRepository.listAllergens();
      expect(result).toEqual([]);
    });
  });

  describe("GET /api/v1/allergens", () => {
    it("returns 200 with the list of available allergens", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/allergens",
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body).toEqual(SEED_ALLERGENS);
    });
  });
});
