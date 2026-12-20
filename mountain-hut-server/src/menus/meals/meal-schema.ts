import { allergenSchema } from "#src/menus/allergens/allergen-schema";
import { dishSchema } from "#src/menus/dishes/dish-schema";
import { z } from "zod";
import { MENU_TYPES } from "#src/db/schema";

export const mealQuerySchema = z.object({
  date: z.iso.date(),
});

const mealDishSchema = dishSchema.extend({
  allergens: z.array(allergenSchema),
});

const mealMenuSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  type: z.enum(MENU_TYPES),
  allergens: z.array(allergenSchema),
  dishes: z.array(mealDishSchema),
});

export const mealSlotSchema = z.object({
  slotId: z.number().int(),
  date: z.string(),
  from: z.string(),
  to: z.string(),
  menus: z.array(mealMenuSchema),
});