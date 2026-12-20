import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "../../auth/hooks/useAuth.ts";
import * as overdueApi from "../api/overdue-api.ts";
import type {
  OverdueHikeAlert,
  OverdueNotification,
  OverdueResolution,
} from "../types/overdue.ts";
import { groupByHike } from "./group-alerts.ts";
import { OverdueAlertsContext } from "./overdue-alerts-context.ts";

export const POLL_INTERVAL_MS = 30 * 1000;
const STAFF = ["EMPLOYEE", "WARDEN"];

/**
 * MH-205: asks the server for overdue alerts while a staff member is logged in
 * (at login and then every POLL_INTERVAL_MS), one alert per hike. The alert is
 * shown by OverdueAlertBanner and the count by the navbar badge.
 * "OK, I'm on it" marks the alerts as read for the whole staff, so the alert
 * does not come back; "Remind me later" hides it until a newer alert arrives.
 * MH-24: the same poll reads the notices that overdue hikers returned safely.
 */
export default function OverdueAlertsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const isStaff = user != null && STAFF.includes(user.type);
  const [notifications, setNotifications] = useState<OverdueNotification[]>([]);
  const [resolutions, setResolutions] = useState<OverdueResolution[]>([]);
  // Alerts marked as read here, hidden before the next poll confirms it
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<number>>(new Set());
  const [snoozed, setSnoozed] = useState<ReadonlySet<number>>(new Set());
  const [acknowledgedResolutions, setAcknowledgedResolutions] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [resolutionError, setResolutionError] = useState<string | null>(null);

  useEffect(() => {
    if (!isStaff) return;
    let ignore = false;
    const loadAlerts = () =>
      overdueApi
        .getOverdueNotifications()
        .then((list) => {
          if (!ignore) setNotifications(list);
        })
        // A failed poll shows nothing: the next one tries again
        .catch(() => {});
    const loadResolutions = () =>
      typeof overdueApi.getOverdueResolutions === "function"
        ? overdueApi
            .getOverdueResolutions()
            .then((list) => {
              if (!ignore) setResolutions(list);
            })
            .catch(() => {})
        : Promise.resolve();
    const load = () => void Promise.all([loadAlerts(), loadResolutions()]);

    load();
    const timer = setInterval(load, POLL_INTERVAL_MS);
    return () => {
      ignore = true;
      clearInterval(timer);
    };
  }, [isStaff, user?.id]);

  const alerts = useMemo(
    () => (isStaff ? groupByHike(notifications.filter((n) => !acknowledged.has(n.id))) : []),
    [isStaff, notifications, acknowledged],
  );
  // A newer alert of a hike put off with "Remind me later" shows the pop-up again
  const current = alerts.find((alert) => alert.ids.some((id) => !snoozed.has(id)));

  const openResolutions = useMemo(
    () =>
      isStaff ? resolutions.filter((resolution) => !acknowledgedResolutions.has(resolution.id)) : [],
    [isStaff, resolutions, acknowledgedResolutions],
  );
  const currentResolution = openResolutions[0];

  async function acknowledge(alert: OverdueHikeAlert) {
    setError(null);
    setAcknowledged((ids) => new Set([...ids, ...alert.ids]));
    try {
      await Promise.all(alert.ids.map((id) => overdueApi.markOverdueNotificationRead(id)));
    } catch (err) {
      // Show it again, with the reason: the alert must not get lost
      setAcknowledged((ids) => new Set([...ids].filter((id) => !alert.ids.includes(id))));
      setError(err instanceof Error ? err.message : "Could not save");
    }
  }

  function snooze(alert: OverdueHikeAlert) {
    setError(null);
    setSnoozed((ids) => new Set([...ids, ...alert.ids]));
  }

  async function acknowledgeResolution(resolution: OverdueResolution) {
    setResolutionError(null);
    setAcknowledgedResolutions((ids) => new Set([...ids, resolution.id]));
    try {
      await overdueApi.markOverdueResolutionRead(resolution.id);
    } catch (err) {
      // Show it again, with the reason: the solved notice must not get lost
      setAcknowledgedResolutions((ids) => {
        const next = new Set(ids);
        next.delete(resolution.id);
        return next;
      });
      setResolutionError(err instanceof Error ? err.message : "Could not save");
    }
  }

  const value = useMemo(
    () => ({
      count: alerts.length,
      showAll: () => setSnoozed(new Set()),
      banner: current
        ? {
            alert: current,
            others: alerts.length - 1,
            error,
            acknowledge: () => void acknowledge(current),
            snooze: () => snooze(current),
          }
        : null,
      resolved: currentResolution
        ? {
            resolution: currentResolution,
            others: openResolutions.length - 1,
            error: resolutionError,
            acknowledge: () => void acknowledgeResolution(currentResolution),
          }
        : null,
    }),
    [alerts, current, error, currentResolution, openResolutions.length, resolutionError],
  );

  return (
    <OverdueAlertsContext.Provider value={value}>
      {children}
    </OverdueAlertsContext.Provider>
  );
}
