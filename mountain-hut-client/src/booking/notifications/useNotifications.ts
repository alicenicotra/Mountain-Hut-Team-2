import { useContext } from "react";
import { NotificationsContext } from "./notifications-context.ts";

export function useNotifications() {
  return useContext(NotificationsContext);
}
