import type { InferSelectModel } from "drizzle-orm";
import { createSelectSchema } from "drizzle-orm/zod";
import z from "zod";

import { tablesTable } from "#src/db/schema";

// MH-89: keep in sync with MAX_TABLE_SEATS in the client's AddTableForm
export const MAX_TABLE_SEATS = 20;

export const createTableSchema = z
  .object({
    code: z
      .string()
      .trim()
      .max(20)
      .toUpperCase()
      .regex(/^T\d+$/, "Table code must match T followed by digits (e.g. T1)"),
    seats: z.number().int().positive().max(MAX_TABLE_SEATS),
  })
  .strict();

export type CreateTableInput = z.infer<typeof createTableSchema>;

export const tableSchema = createSelectSchema(tablesTable);
export type Table = InferSelectModel<typeof tablesTable>;
