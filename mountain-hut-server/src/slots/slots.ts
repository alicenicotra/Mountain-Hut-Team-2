import { appendToGroup } from "#src/shared/collections";
import { AppError } from "#src/shared/errors";
import { nonCanceledReservation } from "../booking/repositories/booking-repository.ts";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  lte,
  sql,
  type InferSelectModel,
} from "drizzle-orm";

import { db } from "#src/db/database";
import {
  reservationsTable,
  tableAvailabilityTable,
  tablesTable,
  timeSlotMenuTable,
  timeSlotTable,
} from "#src/db/schema";
import { MenuRepository } from "#src/menus/menu-repository";
import { isPastSlot, slotsOverlap, totalSeats } from "./slot-rules.ts";

export interface CreateSlotInput {
  date: string;
  from: string;
  to: string;
  tableIds: number[];
  menuIds: number[];
}

export type Table = InferSelectModel<typeof tablesTable>;

interface SlotTable {
  id: number;
  code: string;
  seats: number;
  booked: number;
}

export class SlotError extends AppError<400 | 404 | 409> {}

function toSlotResponse(
  slot: typeof timeSlotTable.$inferSelect,
  tables: SlotTable[],
) {
  return {
    id: slot.id,
    date: slot.date,
    from: slot.from,
    to: slot.to,
    totalSeats: totalSeats(tables),
    tables,
  };
}

// Tables configured for each of the given slots, including booked seats per table
async function loadSlotTables(slotIds: number[]) {
  const bySlot = new Map<number, SlotTable[]>();
  if (slotIds.length === 0) return bySlot;

  const [rows, bookedByTable] = await Promise.all([
    db
      .select({
        slotId: tableAvailabilityTable.slotId,
        id: tablesTable.id,
        code: tablesTable.code,
        seats: tablesTable.seats,
      })
      .from(tableAvailabilityTable)
      .innerJoin(
        tablesTable,
        eq(tableAvailabilityTable.tableId, tablesTable.id),
      )
      .where(inArray(tableAvailabilityTable.slotId, slotIds))
      .orderBy(asc(tablesTable.id)),
    loadSlotBookedSeats(slotIds),
  ]);

  for (const { slotId, ...table } of rows) {
    appendToGroup(bySlot, slotId, {
      ...table,
      booked: bookedByTable.get(`${slotId}:${table.id}`) ?? 0,
    });
  }

  return bySlot;
}

async function loadSlotBookedSeats(slotIds: number[]) {
  const bySlotTable = new Map<string, number>();
  if (slotIds.length === 0) return bySlotTable;

  const rows = await db
    .select({
      slotId: reservationsTable.slotId,
      tableId: reservationsTable.tableId,
      booked: sql<number>`COALESCE(SUM(${reservationsTable.partySize}), 0)`,
    })
    .from(reservationsTable)
    .where(
      and(
        inArray(reservationsTable.slotId, slotIds),
        nonCanceledReservation(),
      ),
    )
    .groupBy(reservationsTable.slotId, reservationsTable.tableId);

  for (const row of rows) {
    bySlotTable.set(`${row.slotId}:${row.tableId}`, Number(row.booked));
  }

  return bySlotTable;
}

export async function listSlots(from: string, to: string) {
  const slots = await db
    .select()
    .from(timeSlotTable)
    .where(and(gte(timeSlotTable.date, from), lte(timeSlotTable.date, to)))
    .orderBy(asc(timeSlotTable.date), asc(timeSlotTable.from));

  const tablesBySlot = await loadSlotTables(slots.map((slot) => slot.id));

  // A slot without tables is still returned, with 0 seats
  return slots.map((slot) =>
    toSlotResponse(slot, tablesBySlot.get(slot.id) ?? []),
  );
}

export async function getSlot(id: number) {
  const [slot] = await db
    .select()
    .from(timeSlotTable)
    .where(eq(timeSlotTable.id, id))
    .limit(1);

  if (!slot) {
    throw new SlotError(404, "Time slot not found");
  }

  const tablesBySlot = await loadSlotTables([slot.id]);
  return toSlotResponse(slot, tablesBySlot.get(slot.id) ?? []);
}

export async function createSlot(input: CreateSlotInput, now = new Date()) {
  const { date, from, to, tableIds, menuIds } = input;

  if (isPastSlot(date, from, now)) {
    throw new SlotError(400, "Cannot create a slot in the past");
  }

  if (new Set(menuIds).size !== menuIds.length) {
    throw new SlotError(400, "menuIds must not contain duplicates");
  }

  // "immediate" takes the write lock up front, so two requests cannot
  // both pass the overlap check and insert clashing slots
  return db.transaction(
    async (tx) => {
      const sameDay = await tx
        .select()
        .from(timeSlotTable)
        .where(eq(timeSlotTable.date, date));

      const clash = sameDay.find((slot) => slotsOverlap(slot, { from, to }));
      if (clash) {
        throw new SlotError(
          409,
          `Slot overlaps with existing slot ${clash.from}-${clash.to}`,
        );
      }

      let tables: Table[] = [];
      if (tableIds.length > 0) {
        tables = await tx
          .select()
          .from(tablesTable)
          .where(inArray(tablesTable.id, tableIds))
          .orderBy(asc(tablesTable.id));

        const missing = tableIds.filter(
          (id) => !tables.some((table) => table.id === id),
        );
        if (missing.length > 0) {
          throw new SlotError(404, `Tables not found: ${missing.join(", ")}`);
        }
      }

      const [slot] = await tx
        .insert(timeSlotTable)
        .values({ date, from, to })
        .returning();

      if (tables.length > 0) {
        await tx
          .insert(tableAvailabilityTable)
          .values(
            tables.map((table) => ({ slotId: slot.id, tableId: table.id })),
          );
      }

      if (menuIds.length > 0) {
        let invalidMenuIds = await MenuRepository.verifyIds(menuIds, tx);
        if (invalidMenuIds.length > 0) {
          throw new SlotError(
            404,
            `Invalid menus: ${invalidMenuIds.join(", ")}`,
          );
        }
        await tx
          .insert(timeSlotMenuTable)
          .values(
            menuIds.map((menuId) => ({ slotId: slot.id, menuId: menuId })),
          );
      }

      return toSlotResponse(
        slot,
        tables.map((table) => ({ ...table, booked: 0 })),
      );
    },
    { behavior: "immediate" },
  );
}
