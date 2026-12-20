import { useEffect, useState } from "react";
import { Link } from "react-router";
import Icon, { type IconName } from "../../shared/components/Icon.tsx";
import OccupancyBar from "../../shared/components/OccupancyBar.tsx";
import Notice from "../../shared/components/Notice.tsx";
import PageHeader from "../../shared/components/PageHeader.tsx";
import SectionTitle from "../../shared/components/SectionTitle.tsx";
import { sectionCard as card } from "../../shared/styles.ts";
import { shiftDate, todayString } from "../../shared/utils/date.ts";
import { useCalendarShortcuts } from "../../shared/hooks/useCalendarShortcuts.ts";
import ShortcutsHint from "../../shared/components/ShortcutsHint.tsx";
import { getOccupancy } from "../api/occupancy-api.ts";
import DayDetails from "../components/DayDetails.tsx";
import MonthCalendar from "../components/MonthCalendar.tsx";
import WeekCalendar from "../components/WeekCalendar.tsx";
import type { CalendarView, DataState, OccupancySlot, OccupancyStatus } from "../types/occupancy.ts";
import { formatMonth, formatWeek, isSameMonth, shiftMonth, visibleRange } from "../utils/calendar.ts";
import { STATUS_STYLE, occupancyOf, slotsByDate } from "../utils/occupancy.ts";

// withDay: the link opens the page on the day picked in the calendar (?date=YYYY-MM-DD)
const SHORTCUTS: { to: string; label: string; hint: string; icon: IconName; withDay?: boolean }[] = [
  { to: "/employee/slots", label: "Manage slots", hint: "Opening times and tables", icon: "calendar" },
  { to: "/employee/menus", label: "Manage menus", hint: "Dishes and allergens", icon: "book" },
  {
    to: "/employee/reservations",
    label: "Manage reservations",
    hint: "See, search and create reservations",
    icon: "tables",
    withDay: true,
  },
];

const LEGEND: OccupancyStatus[] = ["no-slots", "no-bookings", "partly-booked", "full"];

const toolbarButton =
  "flex items-center justify-center h-10 min-w-10 rounded-lg border border-stone-300 bg-white px-2 text-stone-700 shadow-xs transition-all hover:border-green-600 hover:text-green-800 hover:bg-green-50 active:scale-95 cursor-pointer";

interface Loaded {
  key: string; // the range the slots belong to: while it differs, the new range is loading
  slots: OccupancySlot[];
  error: string | null;
  updatedAt: Date; // when the server answered
}

// "14:05"
const formatTime = (date: Date) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

// Staff home page (story MH-12): booked and free seats of every slot, by month or by week
export default function EmployeeDashboardPage() {
  const today = todayString();
  const [view, setView] = useState<CalendarView>("month");
  const [selected, setSelected] = useState(today);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // true while Refresh reloads the period: the current data stays on screen meanwhile
  const [refreshing, setRefreshing] = useState(false);

  const { from, to } = visibleRange(view, selected);
  const rangeKey = `${from}/${to}`;
  const loading = loaded?.key !== rangeKey;

  useEffect(() => {
    let ignore = false;
    const key = `${from}/${to}`;

    getOccupancy(from, to)
      .then((slots) => {
        if (!ignore) {
          setLoaded({ key, slots, error: null, updatedAt: new Date() });
          setRefreshing(false);
        }
      })
      .catch((err: Error) => {
        if (!ignore) {
          setLoaded({ key, slots: [], error: err.message, updatedAt: new Date() });
          setRefreshing(false);
        }
      });

    return () => {
      ignore = true;
    };
  }, [from, to, reloadKey]);

  const slots = loading ? [] : loaded.slots;
  const byDate = slotsByDate(slots);
  const error = loading ? null : loaded.error;
  const dataState: DataState = loading ? "loading" : error ? "error" : "ready";

  // Days of the calendar that belong to the period (the month view also shows nearby days)
  const periodSlots = view === "month" ? slots.filter((slot) => isSameMonth(slot.date, selected)) : slots;
  const period = occupancyOf(periodSlots);

  function move(step: -1 | 1) {
    if (view === "week") {
      setSelected(shiftDate(selected, step * 7));
      return;
    }
    const first = shiftMonth(selected, step);
    // back on the current month, select today again
    setSelected(isSameMonth(first, today) ? today : first);
  }

  function refresh() {
    setRefreshing(true);
    setReloadKey((k) => k + 1);
  }

  const unit = view === "month" ? "month" : "week";

  useCalendarShortcuts({ onPrevious: () => move(-1), onNext: () => move(1), onToday: () => setSelected(today) });

  return (
    // Wider than the default layout column, like Manage slots: the calendar needs room
    <div className="relative left-1/2 -translate-x-1/2 w-[min(80rem,calc(100vw-2rem))] space-y-6">
      <PageHeader
        icon="calendar"
        eyebrow="Staff · Overview"
        title="Dashboard"
        subtitle="Booked and free seats of every slot, at a glance."
      />

      <nav aria-label="Shortcuts" className="grid gap-3 sm:grid-cols-3">
        {SHORTCUTS.map((shortcut, i) => (
          <Link
            key={shortcut.to}
            to={shortcut.withDay ? `${shortcut.to}?date=${selected}` : shortcut.to}
            style={{ animationDelay: `${i * 60}ms` }}
            className="group flex items-center gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm transition-all hover:border-green-600 hover:shadow-md animate-fade-up"
          >
            <span className="flex items-center justify-center w-10 h-10 rounded-lg bg-green-100 text-green-800 transition-colors group-hover:bg-green-700 group-hover:text-white">
              <Icon name={shortcut.icon} className="w-5 h-5" />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold text-stone-900">{shortcut.label}</span>
              <span className="block text-sm text-stone-500">{shortcut.hint}</span>
            </span>
            <Icon name="chevronRight" className="ml-auto w-5 h-5 text-stone-400 transition-transform group-hover:translate-x-0.5" />
          </Link>
        ))}
      </nav>

      <div className="grid gap-6 lg:grid-cols-[1fr_24rem] items-start">
        <section className={`${card} space-y-4`} aria-labelledby="calendar-title">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button type="button" aria-label={`Previous ${unit}`} onClick={() => move(-1)} className={toolbarButton}>
                <Icon name="chevronLeft" className="w-5 h-5" />
              </button>
              <button type="button" aria-label={`Next ${unit}`} onClick={() => move(1)} className={toolbarButton}>
                <Icon name="chevronRight" className="w-5 h-5" />
              </button>
              <h2 id="calendar-title" className="ml-1 text-xl font-semibold text-stone-900">
                {view === "month" ? formatMonth(selected) : formatWeek(selected)}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setSelected(today)} className={`${toolbarButton} px-3 text-sm font-medium`}>
                Today
              </button>
              <button
                type="button"
                onClick={refresh}
                disabled={loading || refreshing}
                aria-label="Refresh occupancy"
                className={`${toolbarButton} gap-1.5 px-3 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                <Icon name="repeat" className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">{refreshing ? "Refreshing…" : "Refresh"}</span>
              </button>
              <div role="group" aria-label="Calendar view" className="flex rounded-lg border border-stone-300 bg-stone-100 p-0.5">
                {(["month", "week"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={view === option}
                    onClick={() => setView(option)}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                      view === option ? "bg-white text-green-800 shadow-xs" : "text-stone-600 hover:text-green-800"
                    }`}
                  >
                    {option === "month" ? "Month" : "Week"}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-stone-600" aria-label="Legend">
              {LEGEND.map((status) => (
                <li key={status} className="flex items-center gap-1.5">
                  <span className={`w-2.5 h-2.5 rounded-full ${STATUS_STYLE[status].dot}`} aria-hidden="true" />
                  {STATUS_STYLE[status].label}
                </li>
              ))}
            </ul>
            {dataState === "ready" && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-sm text-stone-600">
                  This {unit}: <span className="font-semibold text-stone-900">{period.booked}</span> of {period.total} seats booked
                </p>
                <div className="w-24">
                  <OccupancyBar booked={period.booked} total={period.total} size="sm" />
                </div>
                <p className="text-xs text-stone-500">Updated at {formatTime(loaded.updatedAt)}</p>
              </div>
            )}
          </div>

          {error && (
            <Notice size="lg" className="flex-wrap">
              <span>Could not load the slots: {error}</span>
              <button
                type="button"
                onClick={() => {
                  setLoaded(null);
                  setReloadKey((k) => k + 1);
                }}
                className="ml-auto text-sm font-semibold underline cursor-pointer"
              >
                Try again
              </button>
            </Notice>
          )}

          {view === "month" ? (
            <MonthCalendar selected={selected} today={today} byDate={byDate} state={dataState} onSelect={setSelected} />
          ) : (
            <WeekCalendar selected={selected} today={today} byDate={byDate} state={dataState} onSelect={setSelected} />
          )}
          <ShortcutsHint unit={unit} />
        </section>

        <section className={`${card} space-y-4 lg:sticky lg:top-20`} style={{ animationDelay: "80ms" }} aria-label="Selected day">
          <SectionTitle icon="clock" title="Day details" hint="Click a day in the calendar" />
          <DayDetails date={selected} slots={byDate.get(selected) ?? []} state={dataState} />
        </section>
      </div>
    </div>
  );
}
