import { z } from "zod";

import {
  bookingPartySizeField,
  dateField,
  positiveIdField,
} from "#src/shared/fields";
import {
  allergensTable,
  RESERVATION_STATUS,
  tablesTable,
  timeSlotTable,
  usersTable,
} from "#src/db/schema";
import { createSelectSchema } from "drizzle-orm/zod";

export const listRangeQuerySchema = z
  .object({
    from: dateField,
    to: dateField,
  })
  .refine((value) => value.from <= value.to, {
    message: "`from` must be on or before `to`",
    path: ["from"],
  });

export const bookingListItemSchema = z.object({
  bookingId: positiveIdField,
  status: z.enum(RESERVATION_STATUS),
  partySize: bookingPartySizeField,
  description: z.string().nullable(),
  allergens: z.array(createSelectSchema(allergensTable)),
  date: dateField,
  slot: createSelectSchema(timeSlotTable).omit({ date: true }),
  hiker: createSelectSchema(usersTable).omit({
    passwordHash: true,
    type: true,
    notes: true,
    emergencyContact: true,
  }),
  tables: z.array(createSelectSchema(tablesTable)),
});

export type BookingListItem = z.infer<typeof bookingListItemSchema>;
