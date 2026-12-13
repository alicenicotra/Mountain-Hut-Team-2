// --- shared ---

// Same limit as the backend
export const MAX_PARTY_SIZE = 20;
export const BOOKING_DEADLINE_MS = 2 * 60 * 60 * 1000; // 2h before slot start

export interface Reservation {
  reservationId: number;
  tableId: number;
  seats: number;
}

// GET /api/v1/allergens (MH-05)
export interface Allergen {
  id: number;
  name: string;
}

// --- POST /api/v1/bookings (MH-18, MH-05) ---

export interface CreateBookingRequest {
  slotId: number;
  partySize: number;
  allergenIds?: number[]; // ticked allergens, ids from GET /api/v1/allergens
  description?: string; // free-text requirements, max 1000 chars
}

export interface BookingResult {
  status: "PLACED";
  userId: number;
  slotId: number;
  date?: string;
  from?: string;
  to?: string;
  partySize: number;
  description?: string | null;
  allergens?: Allergen[];
  reservations: Reservation[];
}

// --- POST /api/v1/staff/bookings (MH-07) ---

export interface CreateStaffBookingRequest {
  hikerId: number;
  slotId: number;
  partySize: number;
}

// --- GET /api/v1/bookings/mine (MH-36) ---

export interface MyBooking {
  id: number;
  date: string; // "YYYY-MM-DD"
  slotId: number;
  from: string; // "HH:MM"
  to: string; // "HH:MM"
  partySize: number;
  status: "PLACED" | "FULFILLED" | "CANCELED";
  description?: string | null;
  allergens?: Allergen[];
  createdAt: string; // "YYYY-MM-DD HH:MM:SS" in UTC
  reservations: Reservation[];
}

// --- PATCH /api/v1/bookings/:id (MH-39) ---

// send only what changes, at least one field
export interface ChangeBookingRequest {
  slotId?: number;
  partySize?: number;
  description?: string | null;
}

export interface ChangeBookingResult {
  bookingId: number;
  status: "PLACED";
  userId: number;
  slotId: number;
  partySize: number;
  description?: string | null;
  reservations: Reservation[];
}

// --- DELETE /api/v1/bookings/:id (MH-08) ---

export interface CancelBookingResult {
  id: number;
  status: "CANCELED";
}

// --- GET /api/v1/reservation-notifications (MH-243 / MH-245) ---

export type ReservationNotificationType = "MODIFIED" | "CANCELLED";

// one changed field, old and new value as display strings
export interface ReservationChange {
  field: string;
  before: string | null;
  after: string | null;
}

export interface ReservationNotification {
  id: number;
  reservationId: number;
  type: ReservationNotificationType;
  changes: ReservationChange[];
  reason: string | null;
  read: boolean;
  createdAt: string;
  // the reservation as it is now (after the change)
  reservation: {
    id: number;
    date: string;
    from: string;
    to: string;
    tableCode: string;
    partySize: number;
    status: "PLACED" | "FULFILLED" | "CANCELED";
  };
}
