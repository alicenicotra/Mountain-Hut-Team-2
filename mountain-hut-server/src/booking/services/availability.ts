import { nonCanceledReservation } from "../repositories/booking-repository.ts";

import { and, eq, inArray } from "drizzle-orm";

import { db } from "../../db/database.ts";
import {
  reservationsTable,
  tableAvailabilityTable,
  tablesTable,
  timeSlotTable,
} from "../../db/schema.ts";

import { allocateTables } from "../rules/allocation.ts";
import { calculateFreeTables, type ConfiguredTable, type SeatReservation } from "../rules/free-tables.ts";
import { appendToGroup } from "../../shared/collections.ts";
import { loadActiveOfferHolds } from "../../waiting-list/waiting-list-capacity.ts";

export async function getAvailability(
  date: string,
  partySize: number
) {
  return db.transaction(async (tx) => {
    const now = new Date();
    // Find slots belonging to the requested date
    const slots = await tx
      .select()
      .from(timeSlotTable)
      .where(eq(timeSlotTable.date, date));

    if (slots.length === 0) {
      return { date, partySize, slots: [] };
    }

    const slotIds = slots.map(slot => slot.id);

    // Load tables, configurations and active reservations
    const [tables, configuredTables, reservations, holds] =
      await Promise.all([
        tx.select().from(tablesTable),

        tx.select()
          .from(tableAvailabilityTable)
          .where(
            inArray(tableAvailabilityTable.slotId, slotIds)
          ),

        tx.select()
          .from(reservationsTable)
          .where(
            and(
              inArray(reservationsTable.slotId, slotIds),
              nonCanceledReservation()
            )
          ),
        loadActiveOfferHolds(tx, slotIds, now),
      ]);

    const tablesById = new Map(
      tables.map(table => [table.id, table])
    );

    const reservationsBySlot = new Map<number, SeatReservation[]>();
    for (const reservation of [...reservations, ...holds]) {
      appendToGroup(reservationsBySlot, reservation.slotId, reservation);
    }

    const configuredBySlot = new Map<number, ConfiguredTable[]>();
    for (const entry of configuredTables) {
      const table = tablesById.get(entry.tableId);
      if (!table) continue;
      appendToGroup(configuredBySlot, entry.slotId, {
        tableId: table.id, code: table.code, seats: table.seats,
      });
    }

    // Include slots with no tables (zero available seats)
    return {
      date,
      partySize,

      slots: slots
        .sort(
          (a, b) =>
            a.from.localeCompare(b.from) ||
            a.id - b.id
        )
        .map(slot => {
          const slotTables = calculateFreeTables(
            configuredBySlot.get(slot.id) ?? [], reservationsBySlot.get(slot.id) ?? [],
          );

          const availableSeats = slotTables.reduce(
            (sum, table) => sum + table.freeSeats,
            0
          );

          const allocation = allocateTables(
            slotTables,
            partySize
          );

          return {
            slotId: slot.id,
            from: slot.from,
            to: slot.to,
            availableSeats,
            available: allocation !== null,
            tables: slotTables,
            allocation,
          };
        }),
    };
  }, { behavior: "deferred" });
}
