import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../../auth/hooks/useAuth.ts";
import { listReservationNotifications, markReservationNotificationRead } from "../api/bookings-api.ts";
import type { ReservationNotification } from "../types/booking.ts";
import {
  NOTIFICATIONS_POLL_MS,
  NotificationsContext,
  groupUnreadByReservation,
  type NotificationsContextValue,
} from "./notifications-context.ts";

// MH-245: loads the hiker's notifications after login and polls every 60 s
// while the tab is visible. Staff and guests: nothing is loaded.
export function NotificationsProvider({ children }: Readonly<{ children: ReactNode }>) {
  const { user } = useAuth();
  const isHiker = user?.type === "HIKER";
  const userId = user?.id ?? null;
  const [notifications, setNotifications] = useState<ReservationNotification[]>([]);
  // ignore responses that arrive after logout / user switch
  const activeUser = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    const requestedFor = activeUser.current;
    if (requestedFor === null) return;
    try {
      const list = await listReservationNotifications();
      if (activeUser.current === requestedFor) setNotifications(list);
    } catch {
      // keep the last known list; the next poll tries again
    }
  }, []);

  useEffect(() => {
    if (!isHiker || userId === null) {
      activeUser.current = null;
      setNotifications([]);
      return;
    }
    activeUser.current = userId;

    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer !== null) return;
      void refresh();
      timer = setInterval(() => void refresh(), NOTIFICATIONS_POLL_MS);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isHiker, userId, refresh]);

  const markRead = useCallback(
    async (id: number) => {
      // optimistic: the badge goes down right away
      setNotifications((list) => list.map((n) => (n.id === id ? { ...n, read: true } : n)));
      try {
        await markReservationNotificationRead(id);
      } catch {
        await refresh(); // get the real state back
      }
    },
    [refresh],
  );

  const value = useMemo<NotificationsContextValue>(() => {
    const unread = notifications.filter((n) => !n.read);
    return {
      notifications,
      unread,
      unreadCount: unread.length,
      unreadByReservation: groupUnreadByReservation(notifications),
      markRead,
      refresh,
    };
  }, [notifications, markRead, refresh]);

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}
