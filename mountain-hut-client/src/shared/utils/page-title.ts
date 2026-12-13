const APP_NAME = "Mountain Hut";

// One title per route, so browser tabs, history and screen readers can tell the pages apart
const TITLES: Record<string, string> = {
  "/login": "Log in",
  "/register": "Create an account",
  "/forgot-password": "Forgot password",
  "/reset-password": "Reset password",
  "/meals": "Meal times & menus",
  "/booking": "Book a table",
  "/my-bookings": "My bookings",
  "/hikes": "Register a hike",
  "/my-hikes": "My hikes",
  "/employee": "Dashboard",
  "/employee/slots": "Manage slots",
  "/employee/menus": "Manage menus",
  "/employee/reservations": "New reservation",
  "/employee/hikes": "Active hikes",
};

export function pageTitle(pathname: string): string {
  if (pathname === "/") return APP_NAME;
  // "/booking/" is the same page as "/booking"
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const title = TITLES[path] ??
    (/^\/employee\/slots\/[^/]+\/menus$/.test(path) ? "Manage slot menus" : "Page not found");
  return `${title} · ${APP_NAME}`;
}
