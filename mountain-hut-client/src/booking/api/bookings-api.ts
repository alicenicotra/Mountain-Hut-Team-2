import { apiFetch } from "../../shared/api/client.ts";
import type {
  BookingResult,
  CancelBookingResult,
  CancelStaffBookingRequest,
  ChangeBookingRequest,
  ChangeBookingResult,
  CreateBookingRequest,
  CreateStaffBookingRequest,
  MyBooking,
  ReservationNotification,
  StaffBooking,
  UpdateStaffBookingRequest,
} from "../types/booking.ts";

// optional extras for a booking (MH-05)
export interface BookingExtras {
  allergenIds?: number[];
  description?: string;
}

// POST /api/v1/bookings: create a booking for the logged-in hiker
export function createBooking(slotId: number, partySize: number, extras: BookingExtras = {}) {
  const body: CreateBookingRequest = { slotId, partySize };

  // only send what was actually filled in
  if (extras.allergenIds && extras.allergenIds.length > 0) {
    body.allergenIds = extras.allergenIds;
  }
  const description = extras.description?.trim();
  if (description) {
    body.description = description;
  }

  return apiFetch<BookingResult>("/bookings", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// POST /api/v1/staff/bookings: staff book for an existing hiker (MH-07)
export function createStaffBooking(body: CreateStaffBookingRequest) {
  return apiFetch<BookingResult>("/staff/bookings", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// GET /api/v1/bookings: all reservations between two dates, both included,
// sorted by date and slot time (staff only)
export function getStaffBookings(from: string, to: string) {
  const params = new URLSearchParams({ from, to });
  return apiFetch<StaffBooking[]>(`/bookings?${params}`);
}

// PATCH /api/v1/bookings/:id: staff change the party size, notes or
// allergens of a placed booking (MH-240); returns the updated booking
export function updateStaffBooking(bookingId: number, changes: UpdateStaffBookingRequest) {
  return apiFetch<StaffBooking>(`/bookings/${bookingId}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

// GET /api/v1/bookings/mine: the logged-in hiker's bookings
export function getMyBookings() {
  return apiFetch<MyBooking[]>("/bookings/mine");
}

// PATCH /api/v1/bookings/:id: change slot and/or party size of a booking
export function changeBooking(bookingId: number, changes: ChangeBookingRequest) {
  return apiFetch<ChangeBookingResult>(`/bookings/${bookingId}`, {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

// DELETE /api/v1/bookings/:id as WARDEN (story MH-15): cancel any placed booking,
// with an optional reason for the hiker; returns the updated booking
export function cancelStaffBooking(bookingId: number, reason?: string) {
  const body: CancelStaffBookingRequest = {};
  const trimmed = reason?.trim();
  if (trimmed) {
    body.reason = trimmed;
  }

  // without a reason there is no body, and so no JSON content type either
  return apiFetch<StaffBooking>(
    `/bookings/${bookingId}`,
    body.reason ? { method: "DELETE", body: JSON.stringify(body) } : { method: "DELETE", headers: {} },
  );
}

// DELETE /api/v1/bookings/:id: cancel a booking
export function cancelBooking(bookingId: number) {
  return apiFetch<CancelBookingResult>(`/bookings/${bookingId}`, {
    method: "DELETE",
    headers: {},
  });
}

// GET /api/v1/reservation-notifications: the hiker's reservation change notifications (MH-245)
export function listReservationNotifications(unreadOnly = false) {
  const query = unreadOnly ? "?unreadOnly=true" : "";
  return apiFetch<ReservationNotification[]>(`/reservation-notifications${query}`);
}

// PATCH /api/v1/reservation-notifications/:id/read: mark one notification as read
export function markReservationNotificationRead(id: number) {
  return apiFetch<{ id: number; read: true }>(`/reservation-notifications/${id}/read`, {
    method: "PATCH",
    headers: {}, // no body, so no JSON content type (same as cancelBooking)
  });
}
