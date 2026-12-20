import { apiFetch } from "../../shared/api/client.ts";
import type { EmergencyDetails, Hike, HikeParty, HikePartyRequest, RegisterHikeRequest, StaffHike } from "../types/hike.ts";

export function registerHike(data: RegisterHikeRequest): Promise<Hike> {
  return apiFetch<Hike>("/hikes", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function getMyHikes(): Promise<Hike[]> {
  return apiFetch<Hike[]>("/hikes/mine");
}

// MH-217: the party of a hike (the hiker's own, or any hike for staff)
export function getHikeParty(hikeId: number): Promise<HikeParty> {
  return apiFetch<HikeParty>(`/hikes/${hikeId}/party-members`);
}

// MH-23: change the party until the hike starts
export function updateHikeParty(hikeId: number, party: HikePartyRequest): Promise<HikeParty> {
  return apiFetch<HikeParty>(`/hikes/${hikeId}/party-members`, {
    method: "PUT",
    body: JSON.stringify(party),
  });
}

export interface StaffHikeFilters {
  /** Latest departure, inclusive (ISO 8601). */
  departureAt?: string;
  /** Earliest expected return, inclusive (ISO 8601). */
  expectedReturnAt?: string;
  status?: "active";
}

// Staff only, sorted by expected return. No filters returns all hikes.
export function getRegisteredHikes(
  filters: StaffHikeFilters = {},
): Promise<StaffHike[]> {
  const params = new URLSearchParams();
  if (filters.departureAt !== undefined)
    params.set("departureAt", filters.departureAt);
  if (filters.expectedReturnAt !== undefined)
    params.set("expectedReturnAt", filters.expectedReturnAt);
  if (filters.status !== undefined) params.set("status", filters.status);
  const query = params.toString();
  return apiFetch<StaffHike[]>(query ? `/hikes?${query}` : "/hikes");
}

// MH-25: everything rescue services need about one hike (staff only, 404 if unknown)
export function getHikeEmergencyDetails(hikeId: number): Promise<EmergencyDetails> {
  return apiFetch<EmergencyDetails>(`/hikes/${hikeId}/emergency-details`);
}

// MH-191: mark a hike as completed (or cancelled if before departure)
export function completeHike(id: number): Promise<Hike> {
  return apiFetch<Hike>(`/hikes/${id}/complete`, {
    method: "PATCH",
    // Override default Content-Type: application/json since there is no body (Fastify rejects empty JSON bodies with 400)
    headers: {},
  });
}
