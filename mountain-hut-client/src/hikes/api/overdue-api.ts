import { apiFetch } from "../../shared/api/client.ts";
import type { OverdueNotification, OverdueResolution } from "../types/overdue.ts";

// MH-205: unread overdue alerts of hikes that are still going on (staff only)
export function getOverdueNotifications(): Promise<OverdueNotification[]> {
  return apiFetch<OverdueNotification[]>("/hikes/overdue-notifications");
}

// Read for the whole staff: nobody gets the pop-up again
export function markOverdueNotificationRead(id: number): Promise<{ id: number; read: true }> {
  return apiFetch(`/hikes/overdue-notifications/${id}/read`, {
    method: "PATCH",
    // No body: without this the client sends Content-Type: application/json
    // and Fastify rejects the empty JSON body with 400
    headers: {},
  });
}

// MH-24: unread notices that overdue hikers returned safely (staff only)
export function getOverdueResolutions(): Promise<OverdueResolution[]> {
  return apiFetch<OverdueResolution[]>("/hikes/overdue-notifications/resolved");
}

// Read for the whole staff: nobody gets the solved notice again
export function markOverdueResolutionRead(id: number): Promise<{ id: number; read: true }> {
  return apiFetch(`/hikes/overdue-notifications/resolved/${id}/read`, {
    method: "PATCH",
    // No body: avoid Content-Type: application/json with an empty payload
    headers: {},
  });
}
