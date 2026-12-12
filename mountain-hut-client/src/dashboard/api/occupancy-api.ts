import { apiFetch } from "../../shared/api/client.ts";
import { shiftDate } from "../../shared/utils/date.ts";
import type { OccupancySlot, OccupancyTable } from "../types/occupancy.ts";

const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === "true";
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Slots of every day from `from` to `to` (both included), with the booked seats of each table
export async function getOccupancy(from: string, to: string): Promise<OccupancySlot[]> {
  if (USE_MOCKS) {
    await delay(300);
    return mockOccupancy(from, to);
  }
  const query = new URLSearchParams({ from, to });
  return apiFetch<OccupancySlot[]>(`/slots?${query}`);
}

// --- Demo data, only with VITE_USE_MOCKS=true ---

const MOCK_TABLES = [
  { id: 1, code: "T1", seats: 2 },
  { id: 2, code: "T2", seats: 2 },
  { id: 3, code: "T3", seats: 4 },
  { id: 4, code: "T4", seats: 4 },
];

// Same number for the same text, so a day always looks the same
function hash(text: string): number {
  let h = 0;
  for (const char of text) h = (h * 31 + char.charCodeAt(0)) % 1_000_003;
  return h;
}

function mockTables(seed: number): OccupancyTable[] {
  return MOCK_TABLES.map((table, i) => {
    const level = (seed + i * 7) % 5; // 0 = empty ... 4 = full
    return { ...table, booked: Math.min(table.seats, Math.round((table.seats * level) / 4)) };
  });
}

function mockOccupancy(from: string, to: string): OccupancySlot[] {
  const slots: OccupancySlot[] = [];
  let id = 1;
  for (let date = from; date <= to; date = shiftDate(date, 1)) {
    const seed = hash(date);
    if (seed % 6 === 0) continue; // some days have no slots
    for (const [start, end] of [["12:00", "14:00"], ["19:00", "21:00"]]) {
      const tables =
        seed % 4 === 0
          ? MOCK_TABLES.map((t) => ({ ...t, booked: 0 })) // no bookings yet
          : seed % 5 === 0
            ? MOCK_TABLES.map((t) => ({ ...t, booked: t.seats })) // full
            : mockTables(seed + id);
      slots.push({ id: id++, date, from: start, to: end, totalSeats: 12, tables, menus: [] });
    }
  }
  return slots;
}
