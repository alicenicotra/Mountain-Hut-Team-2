import { z } from "zod";

import { coercedPositiveIdField } from "#src/shared/fields";

const time = z.iso.time({ precision: -1 }); // "HH:MM"

export const listSlotsQuerySchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
  })
  .refine((q) => q.from <= q.to, {
    message: "'from' must be on or before 'to'",
    path: ["to"],
  });

export const createSlotSchema = z
  .object({
    date: z.iso.date(),
    from: time,
    to: time,
    // A slot can be created without tables: it then has 0 seats
    tableIds: z.array(z.number().int().positive()).default([]),
    menuIds: z.array(z.number().int().positive()).default([]),
  })
  .strict()
  .refine((slot) => slot.from < slot.to, {
    message: "'from' must be before 'to'",
    path: ["to"],
  })
  .refine((slot) => new Set(slot.tableIds).size === slot.tableIds.length, {
    message: "tableIds must not contain duplicates",
    path: ["tableIds"],
  })
  .refine((slot) => new Set(slot.menuIds).size === slot.menuIds.length, {
    message: "menuIds must not contain duplicates",
    path: ["menuIds"],
  });

export const slotParamsSchema = z.object({ id: coercedPositiveIdField });

export const slotIdParamsSchema = z.object({
  slotId: coercedPositiveIdField,
});

export const slotMenuParamsSchema = z.object({
  slotId: coercedPositiveIdField,
  menuId: coercedPositiveIdField,
});

export const customizeSlotMenuSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    dishes: z
      .array(z.number().int().positive())
      .refine((dishes) => new Set(dishes).size === dishes.length, {
        message: "dishes must not contain duplicates",
      }),
  })
  .strict();

export const copyWeekSchema = z
  .object({
    sourceWeekStart: z.iso.date(),
    targetWeekStart: z.iso.date(),
    weeks: z.number().int().min(1).max(12).default(1),
  })
  .strict();
