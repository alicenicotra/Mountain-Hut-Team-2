import { describe, expect, it, vi } from "vitest";
vi.mock("#src/menus/dishes/dish-repository", () => ({
  DishRepository: {},
  DishError: class extends Error {},
}));
import { createDishSchema } from "#src/menus/dishes/dish-routes";

describe("MH-181 dish creation schema", () => {
  it("trims fields and defaults the optional allergen list", () => {
    expect(
      createDishSchema.parse({
        name: " Rice ",
        course: "SIDE",
        description: " Plain ",
      }),
    ).toEqual({
      name: "Rice",
      course: "SIDE",
      description: "Plain",
      allergenIds: [],
    });
  });
  it("accepts a nullable description and valid allergen IDs", () => {
    expect(
      createDishSchema.safeParse({
        name: "Cake",
        course: "DESSERT",
        description: null,
        allergenIds: [1, 2],
      }).success,
    ).toBe(true);
  });
  it("rejects blank names, invalid courses, invalid IDs and unrecognized fields", () => {
    for (const input of [
      { name: " ", course: "MAIN" },
      { name: "Soup", course: "OTHER" },
      { name: "Soup", course: "MAIN", allergenIds: [0] },
      { name: "Soup", course: "MAIN", ingredients: ["Milk"] },
    ])
      expect(createDishSchema.safeParse(input).success).toBe(false);
  });
});
