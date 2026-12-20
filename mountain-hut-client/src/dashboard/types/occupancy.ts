import type { SlotMenu } from "../../slots/types/slot.ts";

// Shape of GET /slots?from=&to= agreed with the backend of story MH-12 (task MH-120):
// the slot response of GET /slots, including assigned menus and booked seats per table
export interface OccupancyTable {
  id: number;
  code: string; // e.g. "T1"
  seats: number;
  booked: number; // seats taken by non-cancelled reservations (sum of party sizes)
}

export interface OccupancySlot {
  id: number;
  date: string; // "YYYY-MM-DD"
  from: string; // "HH:MM"
  to: string; // "HH:MM"
  totalSeats: number;
  tables: OccupancyTable[];
  menus?: SlotMenu[] | null;
}

// How full a day (or a slot) is, from the staff point of view
export type OccupancyStatus = "no-slots" | "no-bookings" | "partly-booked" | "full";

export interface Occupancy {
  booked: number;
  total: number;
  free: number;
  status: OccupancyStatus;
}

export type CalendarView = "month" | "week";

// Whether the slots of the period are loading, failed to load, or can be shown.
// On "error" nothing about occupancy is shown: an empty list would look like "No slots"
export type DataState = "loading" | "error" | "ready";
