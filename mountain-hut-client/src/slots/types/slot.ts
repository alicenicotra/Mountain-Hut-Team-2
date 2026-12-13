import type { ActiveMenu } from "../../menus/types/menu.ts";

// Matches the backend table and slot API (MH-33)
export interface Table {
  id: number;
  code: string; // e.g. "T1"
  seats: number;
}

export type SlotMenu = Pick<ActiveMenu, "id" | "name" | "type">;

// A table as listed in a slot of GET /slots (MH-120)
export interface SlotTable extends Table {
  booked: number; // seats taken on this table, canceled bookings not counted
}

export interface TimeSlot {
  id: number;
  date: string; // "YYYY-MM-DD"
  from: string; // "HH:MM"
  to: string; // "HH:MM"
  totalSeats: number;
  tables: SlotTable[];
  menus?: SlotMenu[] | null;
}

export interface CreateTableRequest {
  code: string;
  seats: number;
}

export interface CreateSlotRequest {
  date: string;
  from: string;
  to: string;
  tableIds: number[];
  menuIds?: number[]; // menus offered for this slot
}

// MH-125 weekly schedule API contract
export interface CopyWeekRequest {
  sourceWeekStart: string; // Monday YYYY-MM-DD
  targetWeekStart: string; // Monday YYYY-MM-DD
  weeks: number; // 1 to 12
}

export interface CopyWeekResult extends CopyWeekRequest {
  copiedSlots: number;
}
