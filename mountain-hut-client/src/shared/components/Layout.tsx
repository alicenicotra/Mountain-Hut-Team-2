import { useEffect, useRef, type MouseEvent } from "react";
import { Outlet, useLocation } from "react-router";
import Navbar from "./Navbar";
import { BrandIcon } from "./Logo.tsx";
import OverdueAlertsProvider from "../../hikes/alerts/OverdueAlertsProvider.tsx";
import OverdueAlertBanner from "../../hikes/alerts/OverdueAlertBanner.tsx";
import OverdueResolutionBanner from "../../hikes/alerts/OverdueResolutionBanner.tsx";
import NotificationToast from "../../booking/notifications/NotificationToast.tsx";
import { pageTitle } from "../utils/page-title.ts";

export default function Layout() {
  const location = useLocation();
  const isHome = location.pathname === "/";
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    document.title = pageTitle(location.pathname);
  }, [location.pathname]);

  // Keyboard users can jump over the navbar. Focusing <main> keeps "#main" out of the URL
  function skipToContent(e: MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    mainRef.current?.focus();
  }

  return (
    // MH-205: overdue hiker alerts on every page, for staff only
    <OverdueAlertsProvider>
      <div className="min-h-screen flex flex-col bg-stone-50 text-stone-800 pt-14 overflow-x-clip print:bg-white print:text-black print:pt-0">
        <a
          href="#main"
          onClick={skipToContent}
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-60 focus:rounded-lg focus:bg-green-700 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg focus:outline-hidden focus:ring-2 focus:ring-white"
        >
          Skip to main content
        </a>
        <Navbar />
        <OverdueAlertBanner />
        {/* MH-24: overdue hikers who confirmed a safe return, for staff only */}
        <OverdueResolutionBanner />

        <main
          id="main"
          ref={mainRef}
          tabIndex={-1}
          className={`flex-1 w-full focus:outline-hidden ${isHome ? "" : "max-w-5xl mx-auto px-4 py-8 flex flex-col"}`}
        >
          <Outlet />
        </main>

        {/* MH-245: reservation change popup, hikers only (renders nothing otherwise) */}
        <NotificationToast />

        <footer className="relative z-20 text-sm text-stone-600 py-4 bg-white/85 backdrop-blur-lg backdrop-saturate-150 border-t border-white/50">
          <div className="max-w-5xl mx-auto px-4 flex flex-wrap items-center justify-center sm:justify-between gap-x-6 gap-y-1">
            <span className="flex items-center gap-2 font-semibold text-[#175735]">
              <BrandIcon className="w-7 h-7" />
              Mountain Hut
            </span>
            <span className="text-stone-500">
              High altitude hut · 2,354 m · © {new Date().getFullYear()}
            </span>
          </div>
        </footer>
      </div>
    </OverdueAlertsProvider>
  );
}
