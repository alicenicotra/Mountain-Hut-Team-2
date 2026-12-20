import { sql } from "drizzle-orm";
import {
  sqliteTable,
  int,
  text,
  unique,
  primaryKey,
  check,
} from "drizzle-orm/sqlite-core";

export const USER_TYPES = [
  "HIKER",
  "EMPLOYEE",
  "WARDEN",

  // hiker accounts that were created by an employee.
  // they get promoted to regular hikers once the user changes the automatically generated password.
  "TEMPORARY",

  // accounts created by an employee by only inserting the hiker's name and (optional) phone number.
  "THROWAWAY",
] as const;
export type UserType = (typeof USER_TYPES)[number];

export const RESERVATION_STATUS = ["PLACED", "FULFILLED", "CANCELED"] as const;
export type ReservationStatusType = (typeof RESERVATION_STATUS)[number];

export const MENU_TYPES = [
  "TEMPLATE", // "regular" menus offered by the Hut.
  "MODIFIED", // template menu with some added/removed dishes.
  "EXTRAORDINARY", // copy-on-write menu customized for a single slot.
  "CANCELED", // menus that the Hut doesn't serve anymore.
] as const;
export type MenuType = (typeof MENU_TYPES)[number];

export const DISH_TYPE = [
  "APPETIZER",
  "MAIN",
  "SIDE",
  "DESSERT",
  "BEVERAGE",
] as const;
export type DishType = (typeof DISH_TYPE)[number];

export const usersTable = sqliteTable(
  "users",
  {
    id: int().primaryKey({ autoIncrement: true }),
    email: text().unique(),
    passwordHash: text("password_hash"),
    name: text().notNull(),
    surname: text(),
    phoneNumber: text("phone_number"),
    type: text().notNull().$type<UserType>().default("HIKER"),
    notes: text(),
    emergencyContact: text("emergency_contact"),
  },
  (t) => [
    check(
      "user_fields_by_type_check",
      sql`
        ${t.type} = 'THROWAWAY'
        OR (
          ${t.email} IS NOT NULL AND
          ${t.passwordHash} IS NOT NULL AND
          ${t.surname} IS NOT NULL
        )
      `,
    ),
  ],
);

// One row per slot on a given day: date is "YYYY-MM-DD", from/to are "HH:MM"
export const timeSlotTable = sqliteTable(
  "time_slots",
  {
    id: int().primaryKey({ autoIncrement: true }),
    date: text().notNull(),
    from: text().notNull(),
    to: text().notNull(),
  },
  (t) => [unique().on(t.date, t.from, t.to)],
);

export const tablesTable = sqliteTable("tables", {
  id: int().primaryKey({ autoIncrement: true }),
  code: text().notNull().unique(),
  seats: int().notNull(),
});

// TODO: remove, since now allergens are associated to dishes rather than reservations.
export const reservationAllergensTable = sqliteTable(
  "reservation_allergens",
  {
    allergenId: int("allergen_id")
      .notNull()
      .references(() => allergensTable.id, {
        onDelete: "cascade",
      }),

    reservationId: int("reservation_id")
      .notNull()
      .references(() => reservationsTable.id, {
        onDelete: "cascade",
      }),
  },
  (t) => [primaryKey({ columns: [t.allergenId, t.reservationId] })],
);

export const reservationsTable = sqliteTable("reservations", {
  id: int().primaryKey({ autoIncrement: true }),
  userId: int("user_id")
    .notNull()
    .references(() => usersTable.id, {}),
  slotId: int("slot_id")
    .notNull()
    .references(() => timeSlotTable.id, {}),
  tableId: int("table_id")
    .notNull()
    .references(() => tablesTable.id, {}),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(CURRENT_TIMESTAMP)`),
  partySize: int("party_size").notNull().default(1),
  status: text().notNull().$type<ReservationStatusType>().default("PLACED"),
  description: text(),
});

// Registered hikes are independent from dining reservations.
// Timestamps are UTC ISO 8601 instants for unambiguous comparison.
export const hikesTable = sqliteTable("hikes", {
  id: int().primaryKey({ autoIncrement: true }),
  userId: int("user_id")
    .notNull()
    .references(() => usersTable.id),
  departureAt: text("departure_at").notNull(),
  expectedReturnAt: text("expected_return_at").notNull(),
  destination: text("destination").notNull(),
  routeDescription: text("route_description").notNull(),
  intermediatePoints: text("intermediate_points", { mode: "json" })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  emergencyContactPhone: text("emergency_contact_phone"),
  partySize: int("party_size").notNull().default(1),
  completedAt: text("completed_at"),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(CURRENT_TIMESTAMP)`),
});

// The hike owner is the party leader; only additional members are stored here.
export const hikePartyMembersTable = sqliteTable("hike_party_members", {
  id: int().primaryKey({ autoIncrement: true }),
  hikeId: int("hike_id")
    .notNull()
    .references(() => hikesTable.id, { onDelete: "cascade" }),
  name: text().notNull(),
  surname: text(),
  phoneNumber: text("phone_number"),
});

export const passwordResetTokensTable = sqliteTable("password_reset_tokens", {
  id: int().primaryKey({ autoIncrement: true }),
  userId: int("user_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(CURRENT_TIMESTAMP)`),
});

// Defines which tables are available in a slot
export const tableAvailabilityTable = sqliteTable(
  "table_availability",
  {
    tableId: int("table_id")
      .notNull()
      .references(() => tablesTable.id, {
        onDelete: "cascade",
      }),

    slotId: int("slot_id")
      .notNull()
      .references(() => timeSlotTable.id, {
        onDelete: "cascade",
      }),
  },
  (t) => [primaryKey({ columns: [t.slotId, t.tableId] })],
);

export const menusTable = sqliteTable("menus", {
  id: int().primaryKey({ autoIncrement: true }),
  name: text().notNull().unique(),
  type: text().notNull().$type<MenuType>().default("MODIFIED"),
});

export const dishesTable = sqliteTable("dishes", {
  id: int().primaryKey({ autoIncrement: true }),
  name: text().notNull().unique(),
  description: text(),
  course: text().notNull().$type<DishType>(),
});

export const allergensTable = sqliteTable("allergens", {
  id: int().primaryKey({ autoIncrement: true }),
  name: text().notNull().unique(),
});

export const timeSlotMenuTable = sqliteTable(
  "timeslot_menu",
  {
    slotId: int("slot_id")
      .notNull()
      .references(() => timeSlotTable.id, {
        onDelete: "cascade",
      }),
    menuId: int("menu_id")
      .notNull()
      .references(() => menusTable.id, {
        onDelete: "cascade",
      }),
  },
  (t) => [primaryKey({ columns: [t.slotId, t.menuId] })],
);

export const menuDishesTable = sqliteTable(
  "menu_dishes",
  {
    menuId: int("menu_id")
      .notNull()
      .references(() => menusTable.id, {
        onDelete: "cascade",
      }),
    dishId: int("dish_id")
      .notNull()
      .references(() => dishesTable.id, {
        onDelete: "cascade",
      }),
  },
  (t) => [primaryKey({ columns: [t.menuId, t.dishId] })],
);

export const dishAllergenTable = sqliteTable(
  "dish_allergen",
  {
    dishId: int("dish_id")
      .notNull()
      .references(() => dishesTable.id, {
        onDelete: "cascade",
      }),
    allergenId: int("allergen_id")
      .notNull()
      .references(() => allergensTable.id, {
        onDelete: "cascade",
      }),
  },
  (t) => [primaryKey({ columns: [t.dishId, t.allergenId] })],
);

export const SCHEDULED_NOTIFICATION_STATUSES = [
  "PENDING",
  "SENT",
  "CANCELLED",
] as const;
export type ScheduledNotificationStatus =
  (typeof SCHEDULED_NOTIFICATION_STATUSES)[number];

export const scheduledNotificationsTable = sqliteTable(
  "scheduled_notifications",
  {
    id: int().primaryKey({ autoIncrement: true }),
    hikeId: int("hike_id")
      .notNull()
      .references(() => hikesTable.id, { onDelete: "cascade" }),
    fireAt: text("fire_at").notNull(),
    sequenceNumber: int("sequence_number").notNull(),
    status: text()
      .notNull()
      .$type<ScheduledNotificationStatus>()
      .default("PENDING"),
  },
  (t) => [
    unique().on(t.hikeId, t.sequenceNumber),
    check(
      "scheduled_notifications_sequence_check",
      sql`${t.sequenceNumber} BETWEEN 1 AND 5`,
    ),
    check(
      "scheduled_notifications_status_check",
      sql`${t.status} IN ('PENDING', 'SENT', 'CANCELLED')`,
    ),
  ],
);

export const SCHEDULED_NOTIFICATION_DELIVERY_STATUSES = [
  "PENDING",
  "FAILED",
  "SENT",
] as const;
export type ScheduledNotificationDeliveryStatus =
  (typeof SCHEDULED_NOTIFICATION_DELIVERY_STATUSES)[number];

export const scheduledNotificationDeliveriesTable = sqliteTable(
  "scheduled_notification_deliveries",
  {
    id: int().primaryKey({ autoIncrement: true }),
    scheduledNotificationId: int("scheduled_notification_id")
      .notNull()
      .references(() => scheduledNotificationsTable.id, { onDelete: "cascade" }),
    recipientEmail: text("recipient_email").notNull(),
    status: text()
      .notNull()
      .$type<ScheduledNotificationDeliveryStatus>()
      .default("PENDING"),
    lastError: text("last_error"),
  },
  (t) => [
    unique().on(t.scheduledNotificationId, t.recipientEmail),
    check(
      "scheduled_notification_deliveries_status_check",
      sql`${t.status} IN ('PENDING', 'FAILED', 'SENT')`,
    ),
  ],
);

// MH-202: in-app alerts of story MH-24, saved when a scheduled notification fires
export const overdueNotificationsTable = sqliteTable(
  "overdue_notifications",
  {
    id: int().primaryKey({ autoIncrement: true }),
    hikeId: int("hike_id")
      .notNull()
      .references(() => hikesTable.id, { onDelete: "cascade" }),
    sequenceNumber: int("sequence_number").notNull(),
    createdAt: text("created_at").notNull(),
    // One flag for the whole staff
    read: int({ mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    // A failed email is tried again, but its alert must appear only once
    unique().on(t.hikeId, t.sequenceNumber),
    check(
      "overdue_notifications_sequence_check",
      sql`${t.sequenceNumber} BETWEEN 1 AND 5`,
    ),
  ],
);

// MH-24: when an overdue hiker confirms safe arrival, staff get a solved notice
export const overdueResolutionsTable = sqliteTable(
  "overdue_resolutions",
  {
    id: int().primaryKey({ autoIncrement: true }),
    hikeId: int("hike_id")
      .notNull()
      .references(() => hikesTable.id, { onDelete: "cascade" }),
    resolvedAt: text("resolved_at").notNull(),
    // One flag for the whole staff
    read: int({ mode: "boolean" }).notNull().default(false),
  },
  (t) => [unique().on(t.hikeId)],
);

export type ReservationNotificationType = "MODIFIED" | "CANCELLED";

export interface ReservationChangeItem {
  field: string;
  before: string | null;
  after: string | null;
}

// MH-241 / MH-243: in-app notifications for hikers when staff modify or cancel a reservation
export const reservationNotificationsTable = sqliteTable(
  "reservation_notifications",
  {
    id: int().primaryKey({ autoIncrement: true }),
    reservationId: int("reservation_id")
      .notNull()
      .references(() => reservationsTable.id, { onDelete: "cascade" }),
    userId: int("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    type: text().notNull().$type<ReservationNotificationType>(),
    changes: text({ mode: "json" })
      .$type<ReservationChangeItem[]>()
      .notNull()
      .default(sql`'[]'`),
    reason: text(),
    read: int({ mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
  },
);

// MH-265: a queued request is independent of confirmed table reservations.
export const WAITING_LIST_STATUSES = ["WAITING", "OFFERED"] as const;
export type WaitingListStatus = (typeof WAITING_LIST_STATUSES)[number];

export const waitingListTable = sqliteTable("waiting_list", {
  id: int().primaryKey({ autoIncrement: true }),
  userId: int("user_id").notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  slotId: int("slot_id").notNull()
    .references(() => timeSlotTable.id, { onDelete: "cascade" }),
  partySize: int("party_size").notNull(),
  description: text(),
  allergenIds: text("allergen_ids", { mode: "json" }).$type<number[]>()
    .notNull().default(sql`'[]'`),
  createdAt: text("created_at").notNull(),
  status: text().notNull().$type<WaitingListStatus>().default("WAITING"),
  offerExpiresAt: text("offer_expires_at"),
  offerEmailSentAt: text("offer_email_sent_at"),
  allocation: text({ mode: "json" }).$type<Array<{ tableId: number; seats: number }>>()
    .notNull().default(sql`'[]'`),
}, (t) => [
  unique().on(t.userId, t.slotId),
  check("waiting_list_party_size_check", sql`${t.partySize} BETWEEN 1 AND 1000`),
  check("waiting_list_status_check", sql`${t.status} IN ('WAITING', 'OFFERED')`),
  check("waiting_list_offer_state_check", sql`
    (${t.status} = 'WAITING' AND ${t.offerExpiresAt} IS NULL AND ${t.offerEmailSentAt} IS NULL)
    OR (${t.status} = 'OFFERED' AND ${t.offerExpiresAt} IS NOT NULL)
  `),
]);
