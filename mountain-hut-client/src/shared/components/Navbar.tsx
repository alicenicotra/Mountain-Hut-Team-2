import { useState } from "react";
import { matchPath, NavLink, useLocation, useNavigate } from "react-router";
import { useAuth } from "../../auth/hooks/useAuth.ts";
import Icon from "./Icon.tsx";
import Logo from "./Logo.tsx";
import LogoutConfirmDialog from "./LogoutConfirmDialog.tsx";
import NavDropdown from "./NavDropdown.tsx";
import { useOverdueAlerts } from "../../hikes/alerts/overdue-alerts-context.ts";
import { useNotifications } from "../../booking/notifications/useNotifications.ts";

type Role = string | null; // null = guest

const STAFF = ["EMPLOYEE", "WARDEN"];
const MAIL_SERVICE_URL =
  import.meta.env.VITE_MAIL_SERVICE_URL ||
  "https://accounts.google.com/AccountChooser?Email=mountain.hut.team2%40gmail.com&continue=https%3A%2F%2Fmail.google.com%2Fmail%2F";


type NavPlace = "bar" | "manage" | "account";

const navItems: { path: string; label: string; end?: boolean; place: NavPlace; show: (role: Role) => boolean }[] = [
  { path: "/", label: "Home", end: true, place: "bar", show: () => true },
  { path: "/meals", label: "Meals", place: "bar", show: (role) => role === null || role === "HIKER" },
  { path: "/booking", label: "Book a table", place: "bar", show: (role) => role === null || role === "HIKER" },
  { path: "/my-bookings", label: "My bookings", place: "account", show: (role) => role === "HIKER" },
  { path: "/hikes", label: "Register a hike", place: "bar", show: (role) => role === "HIKER" },
  { path: "/my-hikes", label: "My hikes", place: "account", show: (role) => role === "HIKER" },
  { path: "/employee", label: "Dashboard", end: true, place: "bar", show: (role) => role !== null && STAFF.includes(role) },
  { path: "/employee/slots", label: "Manage slots", place: "manage", show: (role) => role !== null && STAFF.includes(role) },
  { path: "/employee/menus", label: "Manage menus", place: "manage", show: (role) => role !== null && STAFF.includes(role) },
  { path: "/employee/reservations", label: "Manage reservations", place: "manage", show: (role) => role !== null && STAFF.includes(role) },
  { path: "/employee/hikes", label: "Active hikes", place: "bar", show: (role) => role !== null && STAFF.includes(role) },
  { path: "/login", label: "Login", place: "bar", show: (role) => role === null },
  { path: "/register", label: "Register", place: "bar", show: (role) => role === null },
];

// The green bar under the link grows in on hover and stays on the current page
const linkClass = ({ isActive }: { isActive: boolean }) =>
  `relative py-1 transition-colors after:absolute after:inset-x-0 after:-bottom-0.5 after:h-0.5 after:rounded-full after:bg-green-600 after:transition-transform after:duration-300 whitespace-nowrap ${
    isActive
      ? "font-semibold text-green-700 after:scale-x-100"
      : "text-stone-700 hover:text-green-700 after:scale-x-0 hover:after:scale-x-100"
  }`;

// a dropdown button gets the same green underline when the current page is one of its links
const dropdownButtonActive = "after:absolute after:inset-x-0 after:-bottom-1.5 after:h-0.5 after:rounded-full after:bg-green-600";

const menuLinkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2 px-4 py-2 text-sm transition-colors ${
    isActive ? "font-semibold text-green-700 bg-green-50/80" : "text-stone-700 hover:text-green-700 hover:bg-stone-50"
  }`;

const mobileHeadingClass = "px-3 pt-1 text-sm font-semibold uppercase tracking-wide text-stone-500";

const mobileLinkClass = ({ isActive }: { isActive: boolean }) =>
  `block px-3 py-2 rounded-md text-base transition-colors ${
    isActive
      ? "font-semibold text-green-700 bg-green-50/80"
      : "text-stone-700 hover:text-green-700 hover:bg-white/60"
  }`;

export default function Navbar() {
  const [isOpen, setIsOpen] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const role: Role = user?.type ?? null;
  const isStaff = role !== null && STAFF.includes(role);
  const visibleItems = navItems.filter((item) => item.show(role));
  const barItems = visibleItems.filter((item) => item.place === "bar");
  const manageItems = visibleItems.filter((item) => item.place === "manage");
  const accountItems = visibleItems.filter((item) => item.place === "account");
  // a dropdown counts as active when the current page is one of its links
  const { pathname } = useLocation();
  const isCurrentIn = (items: typeof navItems) =>
    items.some((item) => matchPath({ path: item.path, end: item.end ?? false }, pathname));
  const isManagePage = isCurrentIn(manageItems);
  const isAccountPage = isCurrentIn(accountItems);
  const overdue = useOverdueAlerts();
  // MH-205: how many hikers are overdue (always 0 if not staff); a click shows their pop-ups again
  const overdueBadge = (extraClass: string) =>
    overdue.count > 0 ? (
      <button
        type="button"
        onClick={() => {
          setIsOpen(false);
          overdue.showAll();
        }}
        aria-label={`${overdue.count} overdue ${overdue.count === 1 ? "hiker" : "hikers"}`}
        className={`inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-red-700 cursor-pointer animate-pop-in ${extraClass}`}
      >
        <Icon name="warning" className="w-4 h-4" />
        {overdue.count}
      </button>
    ) : null;

  // MH-245: hiker's unread reservation changes (always 0 for staff and guests); links to My bookings
  const { unreadCount } = useNotifications();
  const notificationBadge = (extraClass: string) =>
    role === "HIKER" && unreadCount > 0 ? (
      <NavLink
        to="/my-bookings"
        onClick={() => setIsOpen(false)}
        aria-label={`${unreadCount} unread ${unreadCount === 1 ? "notification" : "notifications"}`}
        className={`relative inline-flex items-center justify-center rounded-full p-1.5 text-stone-700 transition-colors hover:bg-stone-100 hover:text-green-700 animate-pop-in ${extraClass}`}
      >
        <Icon name="bell" className="w-6 h-6" />
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-xs font-semibold flex items-center justify-center"
        >
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      </NavLink>
    ) : null;

  const mobileLink = (item: (typeof navItems)[number]) => (
    <NavLink key={item.path} to={item.path} end={item.end} onClick={() => setIsOpen(false)} className={mobileLinkClass}>
      {item.label}
    </NavLink>
  );

  // the Logout buttons only ask for confirmation; the dialog does the logout
  function askLogout() {
    setIsOpen(false);
    setConfirmingLogout(true);
  }

  async function handleLogout() {
    setConfirmingLogout(false);
    await logout();
    navigate("/");
  }

  return (
    <nav className="print:hidden fixed top-0 left-0 right-0 z-50 bg-white/85 backdrop-blur-lg backdrop-saturate-150 border-b border-white/50 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-8">
        <NavLink to="/" className="group -ml-5 flex translate-y-0.5 items-center">
          <Logo className="h-8" />
        </NavLink>

        {/* Desktop navigation */}
        <div className="hidden lg:flex items-center gap-6">
          {barItems.map((item) => (
            <NavLink key={item.path} to={item.path} end={item.end} className={linkClass}>
              {item.label}
            </NavLink>
          ))}

          {/* Staff: the setup pages sit in a "Manage" dropdown that looks like the other links */}
          {manageItems.length > 0 && (
            <NavDropdown
              label="Manage"
              buttonClassName={`${linkClass({ isActive: isManagePage })} inline-flex items-center gap-1 cursor-pointer`}
              menuClassName="absolute left-0 top-full mt-2 w-52 bg-white rounded-xl shadow-lg border border-stone-200 py-1.5 z-50 animate-pop-in origin-top-left"
              button={(isManageOpen) => (
                <>
                  <span>Manage</span>
                  <svg
                    className={`w-4 h-4 transition-transform ${isManageOpen ? "rotate-180" : ""}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth="2"
                    stroke="currentColor"
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                  </svg>
                </>
              )}
            >
              {(close) =>
                manageItems.map((item) => (
                  <NavLink key={item.path} to={item.path} end={item.end} role="menuitem" onClick={close} className={menuLinkClass}>
                    {item.label}
                  </NavLink>
                ))
              }
            </NavDropdown>
          )}

          {user && (
            <>
              {overdueBadge("")}
              {notificationBadge("")}
              {/* User dropdown menu: profile, personal pages (hikers) or Hut Mail (staff), Logout */}
              <NavDropdown
                label="User menu"
                buttonClassName={`relative inline-flex items-center gap-2 px-3 py-1.5 rounded-full border bg-white/70 hover:bg-white transition-all cursor-pointer shadow-xs ${
                  isAccountPage
                    ? `border-green-200 text-green-700 ${dropdownButtonActive}`
                    : "border-stone-200 text-stone-700 hover:text-green-800"
                }`}
                menuClassName="absolute right-0 top-full mt-2 w-60 bg-white rounded-xl shadow-lg border border-stone-200 py-1.5 z-50 animate-pop-in origin-top-right"
                button={(isUserMenuOpen) => (
                  <>
                    <span className="w-6 h-6 rounded-full bg-green-700 text-white text-xs font-semibold flex items-center justify-center">
                      {user.name.charAt(0).toUpperCase()}
                    </span>
                    <span className="font-medium text-sm">{user.name}</span>
                    <svg
                      className={`w-4 h-4 text-stone-500 transition-transform ${isUserMenuOpen ? "rotate-180" : ""}`}
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2"
                      stroke="currentColor"
                      aria-hidden="true"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                    </svg>
                  </>
                )}
              >
                {(close) => (
                <>
                <div className="px-4 py-2 border-b border-stone-100">
                  <p className="text-sm font-semibold text-stone-900 truncate">
                    {user.name} {user.surname}
                  </p>
                  <p className="text-xs text-stone-500 truncate">{user.email}</p>
                  <span className="inline-block mt-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 capitalize">
                    {user.type.toLowerCase()}
                  </span>
                </div>

                {(accountItems.length > 0 || isStaff) && (
                  <div className="py-1 border-b border-stone-100">
                    {accountItems.map((item) => (
                      <NavLink key={item.path} to={item.path} end={item.end} role="menuitem" onClick={close} className={menuLinkClass}>
                        {item.label}
                      </NavLink>
                    ))}
                    {isStaff && (
                      <a
                        href={MAIL_SERVICE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        role="menuitem"
                        onClick={close}
                        title="Open Hut Email Service"
                        className={menuLinkClass({ isActive: false })}
                      >
                        <Icon name="mail" className="w-4 h-4" />
                        <span>Hut Mail</span>
                      </a>
                    )}
                  </div>
                )}

                <div className="py-1">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      askLogout();
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75"
                      />
                    </svg>
                    Logout
                  </button>
                </div>
                </>
                )}
              </NavDropdown>
            </>
          )}
        </div>

        {/* Mobile: the overdue badge stays visible next to the menu toggle */}
        <div className="lg:hidden ml-auto mr-2 flex items-center gap-2">
          {overdueBadge("")}
          {notificationBadge("")}
        </div>

        {/* Mobile menu toggle */}
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          className="lg:hidden inline-flex items-center justify-center p-2 rounded-md text-stone-700 hover:text-stone-900 hover:bg-white/60 focus:outline-hidden focus:ring-2 focus:ring-green-700 cursor-pointer"
          aria-expanded={isOpen}
          aria-label="Toggle navigation menu"
        >
          <svg
            className="h-6 w-6"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth="1.5"
            stroke="currentColor"
            aria-hidden="true"
          >
            {isOpen ? (
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            ) : (
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5"
              />
            )}
          </svg>
        </button>
      </div>

      {isOpen && (
        <div className="lg:hidden border-t border-white/40 bg-white/80 backdrop-blur-md px-4 pt-2 pb-3 space-y-1 shadow-lg animate-fade-up">
          {barItems.map(mobileLink)}

          {manageItems.length > 0 && (
            <div role="group" aria-labelledby="mobile-nav-manage" className="border-t border-white/50 mt-2 pt-2 space-y-1">
              <p id="mobile-nav-manage" className={mobileHeadingClass}>
                Manage
              </p>
              {manageItems.map(mobileLink)}
            </div>
          )}

          {user && (
            <div role="group" aria-labelledby="mobile-nav-account" className="border-t border-white/50 mt-2 pt-2 space-y-1">
              <p id="mobile-nav-account" className={mobileHeadingClass}>
                My account
              </p>
              <p className="px-3 py-1 text-sm text-stone-600">Logged in as {user.name}</p>
              {accountItems.map(mobileLink)}
              {isStaff && (
                <a
                  href={MAIL_SERVICE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setIsOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 rounded-md text-base text-stone-700 hover:text-green-700 hover:bg-white/60 transition-colors"
                >
                  <Icon name="mail" className="w-5 h-5" />
                  <span>Hut Mail</span>
                </a>
              )}
              <button
                type="button"
                onClick={askLogout}
                className="block w-full text-left px-3 py-2 rounded-md text-base text-stone-700 hover:text-green-700 hover:bg-white/60 transition-colors cursor-pointer"
              >
                Logout
              </button>
            </div>
          )}
        </div>
      )}

      <LogoutConfirmDialog
        open={confirmingLogout}
        onConfirm={() => void handleLogout()}
        onCancel={() => setConfirmingLogout(false)}
      />
    </nav>
  );
}
