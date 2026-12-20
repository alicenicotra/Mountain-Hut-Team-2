import { apiFetch } from "../../shared/api/client.ts";
import type { BookingResult } from "../types/booking.ts";
import type {
  JoinWaitingListRequest,
  JoinWaitingListResult,
  WaitingListEntry,
  WaitingListUpdate,
} from "../types/waiting-list.ts";
import type { BookingExtras } from "./bookings-api.ts";

// Requests without a body must not say "application/json": the backend refuses an empty JSON body
const NO_BODY: RequestInit = { headers: {} };

// POST /api/v1/waiting-list: join the waiting list of a slot that has no room for the party (MH-16)
export function joinWaitingList(slotId: number, partySize: number, extras: BookingExtras = {}) {
  const body: JoinWaitingListRequest = { slotId, partySize };

  // only send what was actually filled in, as for a booking
  if (extras.allergenIds && extras.allergenIds.length > 0) {
    body.allergenIds = extras.allergenIds;
  }
  const description = extras.description?.trim();
  if (description) {
    body.description = description;
  }

  return apiFetch<JoinWaitingListResult>("/waiting-list", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// GET /api/v1/waiting-list/mine: the logged-in hiker's requests and offers
export function getMyWaitingList() {
  return apiFetch<WaitingListEntry[]>("/waiting-list/mine");
}

// DELETE /api/v1/waiting-list/:id: withdraw a request (also one with a pending offer)
export function withdrawFromWaitingList(id: number) {
  return apiFetch<WaitingListUpdate>(`/waiting-list/${id}`, { method: "DELETE", ...NO_BODY });
}

// POST /api/v1/waiting-list/:id/accept: turn the offer into a booking
export function acceptOffer(id: number) {
  return apiFetch<BookingResult>(`/waiting-list/${id}/accept`, { method: "POST", ...NO_BODY });
}

// POST /api/v1/waiting-list/:id/decline: give the held seats back; the request leaves the list
export function declineOffer(id: number) {
  return apiFetch<WaitingListUpdate>(`/waiting-list/${id}/decline`, { method: "POST", ...NO_BODY });
}
