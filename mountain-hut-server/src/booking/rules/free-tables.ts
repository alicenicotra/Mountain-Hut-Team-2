import type { FreeTable } from "./allocation.ts";

export interface ConfiguredTable {
  tableId: number;
  code: string;
  seats: number;
}

export interface SeatReservation {
  tableId: number;
  partySize: number;
}

/** Calculate free seats using only reservations that consume capacity. */
export function calculateFreeTables(
  tables: readonly ConfiguredTable[],
  reservations: readonly SeatReservation[],
): FreeTable[] {
  const occupied = new Map<number, number>();
  for (const reservation of reservations) {
    occupied.set(reservation.tableId,
      (occupied.get(reservation.tableId) ?? 0) + reservation.partySize);
  }
  return tables.map((table) => ({
    tableId: table.tableId,
    code: table.code,
    freeSeats: Math.max(0, table.seats - (occupied.get(table.tableId) ?? 0)),
  }));
}
