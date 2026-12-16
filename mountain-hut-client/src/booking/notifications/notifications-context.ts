import { createContext } from "react";
import type { ReservationNotification } from "../types/booking.ts";

// MH-245: one shared source of reservation change notifications for the hiker
export interface NotificationsContextValue {
  notifications: ReservationNotification[];
  unread: ReservationNotification[];
  unreadCount: number;
  // unread notifications grouped by reservation id (for My bookings)
  unreadByReservation: Map<number, ReservationNotification[]>;
  markRead: (id: number) => Promise<void>;
  refresh: () => Promise<void>;
}

// default = no notifications, so staff, guests and tests without a provider see nothing
export const NotificationsContext = createContext<NotificationsContextValue>({
  notifications: [],
  unread: [],
  unreadCount: 0,
  unreadByReservation: new Map(),
  markRead: async () => {},
  refresh: async () => {},
});

// poll interval while a hiker is logged in and the tab is visible
export const NOTIFICATIONS_POLL_MS = 60_000;

export function groupUnreadByReservation(notifications: ReservationNotification[]) {
  const map = new Map<number, ReservationNotification[]>();
  for (const n of notifications) {
    if (n.read) continue;
    const list = map.get(n.reservationId) ?? [];
    list.push(n);
    map.set(n.reservationId, list);
  }
  return map;
}
