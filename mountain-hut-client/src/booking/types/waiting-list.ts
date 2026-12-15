import type { Allergen } from "./booking.ts";

// Story MH-16: a request "on hold" for a full slot. The backend (MH-265, MH-266, MH-267)
// is not merged yet: this is the contract agreed in the group chat.

// WAITING: in the queue. OFFERED: seats were freed and are held for this hiker until offerExpiresAt.
// Expired, declined, withdrawn and accepted requests are no longer listed.
export type WaitingListStatus = "WAITING" | "OFFERED";

// --- GET /api/v1/waiting-list/mine ---
export interface WaitingListEntry {
  id: number;
  slotId: number;
  date: string; // "YYYY-MM-DD"
  from: string; // "HH:MM"
  to: string; // "HH:MM"
  partySize: number;
  description?: string | null;
  allergens?: Allergen[];
  status: WaitingListStatus;
  offerExpiresAt: string | null; // ISO 8601 instant, only for OFFERED: 6 h after the offer, at most the slot start
  createdAt: string;
}

// --- POST /api/v1/waiting-list ---
// The answer is the stored request (backend PR #138): it has no date or times, only the slot id
export interface JoinWaitingListResult {
  id: number;
  slotId: number;
  partySize: number;
  status: WaitingListStatus;
}

export interface JoinWaitingListRequest {
  slotId: number;
  partySize: number;
  allergenIds?: number[];
  description?: string;
}

// --- DELETE /api/v1/waiting-list/:id and POST /api/v1/waiting-list/:id/decline ---
export interface WaitingListUpdate {
  id: number;
  status: "WITHDRAWN" | "DECLINED";
}
