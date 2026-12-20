import { ApiError, apiFetch } from "../../shared/api/client.ts";
import type { CreatedHiker, HikerMatch, NewHiker } from "../types/hiker.ts";

type UserMatch = HikerMatch & { type: string };

// Hikers with an account, and the ones the staff created at the hut (MH-07)
const HIKER_TYPES = ["HIKER", "TEMPORARY", "THROWAWAY"];

// GET /api/v1/users?q= (staff only), MH-274: the API matches the start of every word
// of name, surname and email, in any order, or the digits of the phone number,
// so "gi" already finds Giulia Verdi
export async function searchHikers(query: string): Promise<HikerMatch[]> {
  let users: UserMatch[];
  try {
    users = await apiFetch<UserMatch[]>(`/users?${new URLSearchParams({ q: query.trim() })}`);
  } catch (err) {
    // The API answers 404 when nobody matches
    if (err instanceof ApiError && err.status === 404) return [];
    throw err;
  }
  // Only hikers can have a booking, not the staff
  return users.filter((user) => HIKER_TYPES.includes(user.type));
}

// POST /api/v1/users (staff only): a hiker who has no account yet
export function createHiker(hiker: NewHiker): Promise<CreatedHiker> {
  return apiFetch<CreatedHiker>("/users", {
    method: "POST",
    body: JSON.stringify(hiker),
  });
}
