import { z } from "zod";
import { DISH_TYPE } from "#src/db/schema";

export const dishSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  course: z.enum(DISH_TYPE),
});

export const createDishSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000).nullable().optional(),
  course: z.enum(DISH_TYPE),
  allergenIds: z.array(z.number().int().positive()).max(100).default([]),
}).strict();
