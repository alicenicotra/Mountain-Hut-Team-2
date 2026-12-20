import { createContext, useContext } from "react";
import type { OverdueHikeAlert, OverdueResolution } from "../types/overdue.ts";

// The alert shown in the banner, with what the banner can do with it
export interface OverdueBanner {
  alert: OverdueHikeAlert;
  others: number; // other overdue hikers waiting behind this one
  error: string | null; // why the last "OK, I'm on it" failed
  acknowledge: () => void;
  snooze: () => void;
}

// MH-24: the notice that an overdue hiker returned safely
export interface OverdueResolutionNotice {
  resolution: OverdueResolution;
  others: number; // other solved emergencies waiting behind this one
  error: string | null; // why the last acknowledgement failed
  acknowledge: () => void;
}

export interface OverdueAlertsValue {
  count: number; // hikes with unread alerts
  showAll: () => void; // shows again the alerts put off with "Remind me later"
  banner: OverdueBanner | null;
  resolved?: OverdueResolutionNotice | null;
}

// Outside the provider (e.g. in tests of single components) there are no alerts
export const OverdueAlertsContext = createContext<OverdueAlertsValue>({
  count: 0,
  showAll: () => {},
  banner: null,
  resolved: null,
});

export const useOverdueAlerts = () => useContext(OverdueAlertsContext);
