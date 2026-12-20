import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { cancelBooking, getMyBookings } from "../api/bookings-api.ts";
import { getTables } from "../../slots/api/slots-api.ts";
import AuthShell from "../../shared/components/AuthShell.tsx";
import ConfirmDialog from "../../shared/components/ConfirmDialog.tsx";
import Icon, { type IconName } from "../../shared/components/Icon.tsx";
import ChangeBookingPanel from "../components/ChangeBookingPanel.tsx";
import OfferBanner from "../components/OfferBanner.tsx";
import WaitingList, { type WaitingListAction } from "../components/WaitingList.tsx";
import { useMyWaitingList } from "../hooks/useMyWaitingList.ts";
import { isLiveOffer } from "../rules/waiting-list-rules.ts";
import type { WaitingListEntry } from "../types/waiting-list.ts";
import { CHANGE_WINDOW_MS, changeBlockReason, isPast, slotStartMs } from "../rules/booking-rules.ts";
import type { MyBooking, ReservationNotification } from "../types/booking.ts";
import { useNotifications } from "../notifications/useNotifications.ts";
import { changeValue, fieldLabel } from "../notifications/describe-notification.ts";
import type { Table } from "../../slots/types/slot.ts";
import Notice from "../../shared/components/Notice.tsx";
import { formatDay, parseDate } from "../../shared/utils/date.ts";

const STATUS_STYLE: Record<MyBooking["status"], { label: string; className: string; icon: IconName; accent: string }> = {
  PLACED: { label: "Confirmed", className: "bg-green-100 text-green-800 border-green-200", icon: "check", accent: "before:bg-green-500" },
  FULFILLED: { label: "Completed", className: "bg-stone-100 text-stone-700 border-stone-200", icon: "check", accent: "before:bg-stone-300" },
  CANCELED: { label: "Cancelled", className: "bg-red-50 text-red-700 border-red-200", icon: "close", accent: "before:bg-red-300" },
};

const smallButton =
  "inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50";

function formatDeadline(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: "Europe/Rome",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// short explanation under each booking about whether it can still be changed
function changeInfo(b: MyBooking): { text: string; open: boolean } | null {
  switch (changeBlockReason(b)) {
    case null: {
      const deadline = slotStartMs(b.date, b.from) - CHANGE_WINDOW_MS;
      return { open: true, text: `You can change this booking until ${formatDeadline(deadline)}.` };
    }
    case "window-expired":
      return { open: false, text: "Changes closed: less than 48 hours before your slot." };
    default:
      return null; // fulfilled or cancelled: nothing to say
  }
}

// MH-269: one list at a time instead of one long page
type TabId = "upcoming" | "waiting-list" | "past";

const TABS: { id: TabId; title: string; label: string; icon: IconName }[] = [
  { id: "upcoming", title: "Upcoming", label: "Upcoming bookings", icon: "calendar" },
  { id: "waiting-list", title: "Waiting list", label: "Waiting list requests", icon: "clock" },
  { id: "past", title: "Past", label: "Past and cancelled bookings", icon: "archive" },
];

// ?tab=waiting-list opens that tab directly (e.g. from an offer email)
function tabFromUrl(value: string | null): TabId | null {
  return TABS.some((t) => t.id === value) ? (value as TabId) : null;
}

const emptyPanel =
  "rounded-xl border-2 border-dashed border-stone-300 bg-stone-50/60 px-4 py-8 text-center text-base text-stone-500";

// a booking is in Upcoming until its slot starts, then (or once canceled) in Past
function tabOf(b: MyBooking): TabId {
  return b.status === "PLACED" && !isPast(b) ? "upcoming" : "past";
}

// MH-245: notifications belong to a booking by its id (or one of its table reservations)
function notificationsFor(b: MyBooking, byReservation: Map<number, ReservationNotification[]>) {
  const ids = new Set([b.id, ...b.reservations.map((r) => r.reservationId)]);
  return [...ids].flatMap((id) => byReservation.get(id) ?? []);
}

// which booking lines to highlight for a set of changes
function changedFields(list: ReservationNotification[]) {
  const labels = new Set(list.flatMap((n) => n.changes.map((c) => fieldLabel(c.field))));
  return { slot: labels.has("Time slot") || labels.has("Date"), party: labels.has("Party size"), table: labels.has("Table") };
}

const highlightLine = "rounded-md bg-amber-50 ring-1 ring-amber-200 px-1.5 -mx-1.5";

interface Loaded {
  bookings: MyBooking[];
  tableCodes: Map<number, string>;
  reloadKey: number; // the load it comes from
}

export default function MyBookingsPage() {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0); // bump to load the list again
  const [editingId, setEditingId] = useState<number | null>(null);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState<MyBooking | null>(null); // booking waiting for confirmation
  const [notice, setNotice] = useState<string | null>(null);
  const waiting = useMyWaitingList(); // MH-269
  const [waitingActionError, setWaitingActionError] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<TabId | null>(() => tabFromUrl(searchParams.get("tab"))); // null: not chosen yet
  const { unreadByReservation, markRead } = useNotifications();
  // MH-245: changes seen on this page stay highlighted until the hiker leaves,
  // even though they are marked as read right away (so the badge goes down)
  const [seenChanges, setSeenChanges] = useState<ReservationNotification[]>([]);
  // changes the list was already loaded again for
  const [reloadedFor, setReloadedFor] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    let ignore = false;

    Promise.all([
      getMyBookings(),
      getTables().catch((): Table[] => []), // table codes are nice to have, not essential
    ])
      .then(([bookings, tables]) => {
        if (ignore) return;
        setError(null);
        setData({
          bookings,
          tableCodes: new Map(tables.map((t) => [t.id, t.code])),
          reloadKey,
        });
      })
      .catch((err: Error) => {
        if (!ignore) setError(err.message);
      });

    return () => {
      ignore = true;
    };
  }, [reloadKey]);

  function handleChanged() {
    setEditingId(null);
    setWaitingActionError(null);
    setNotice("Your booking has been updated.");
    setReloadKey((k) => k + 1);
  }

  // MH-269: the request leaves the list; an accepted offer becomes a booking, shown in Upcoming
  function handleWaitingListDone(entry: WaitingListEntry, action: WaitingListAction) {
    waiting.remove(entry.id);
    setNotice(
      {
        accept: "Offer accepted: your booking is confirmed.",
        decline: "You declined the offer and left the waiting list.",
        withdraw: "You left the waiting list.",
      }[action],
    );
    if (action === "accept") {
      setTab("upcoming");
      setReloadKey((k) => k + 1);
    }
  }

  function handleWaitingListStart() {
    setNotice(null);
    setWaitingActionError(null);
  }

  function handleWaitingListFailed(message: string) {
    setWaitingActionError(message);
    // the offer may have expired or the request may be gone: show the current state
    waiting.reload();
  }

  async function handleCancel(bookingId: number) {
    setNotice(null);
    setWaitingActionError(null);
    setError(null);
    setCancellingId(bookingId);
    try {
      await cancelBooking(bookingId);
      setNotice("Your booking has been cancelled.");
      setReloadKey((k) => k + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to cancel booking");
    } finally {
      setCancellingId(null);
    }
  }

  const upcoming = (data?.bookings ?? [])
    .filter((b) => tabOf(b) === "upcoming")
    .sort((a, b) => `${a.date} ${a.from}`.localeCompare(`${b.date} ${b.from}`));

  const past = (data?.bookings ?? [])
    .filter((b) => tabOf(b) === "past")
    .sort((a, b) => `${b.date} ${b.from}`.localeCompare(`${a.date} ${a.from}`));

  const tableLabel = (tableId: number) => data?.tableCodes.get(tableId) ?? `#${tableId}`;

  const waitingEntries = waiting.entries ?? [];
  const liveOffers = waitingEntries.filter((e) => isLiveOffer(e));
  const counts: Record<TabId, number> = {
    upcoming: upcoming.length,
    "waiting-list": waitingEntries.length,
    past: past.length,
  };
  const loaded = data !== null && waiting.settled;
  const hasAnything = (data?.bookings.length ?? 0) > 0 || waitingEntries.length > 0;

  // open on the first tab with something in it, once everything is loaded
  // (React's "adjust state while rendering" pattern: no extra effect and no flash of the wrong tab)
  if (tab === null && loaded) {
    setTab(TABS.find((t) => counts[t.id] > 0)?.id ?? "upcoming");
  }
  const activeTab = tab ?? "upcoming";
  const currentTab = TABS.find((t) => t.id === activeTab)!;

  const unreadChanges = useMemo(
    () =>
      (data?.bookings ?? []).flatMap((b) =>
        notificationsFor(b, unreadByReservation).map((notification) => ({ notification, tab: tabOf(b) })),
      ),
    [data, unreadByReservation],
  );
  // the list may be older than a change: load it again first, so it shows the new values
  // and the booking is in its right tab (one canceled by the staff moves to Past)
  const notReloaded = unreadChanges.filter((c) => !reloadedFor.has(c.notification.id));
  if (notReloaded.length > 0) {
    setReloadedFor(new Set([...reloadedFor, ...notReloaded.map((c) => c.notification.id)]));
    setReloadKey((k) => k + 1);
  }
  const upToDate = loaded && data.reloadKey === reloadKey && notReloaded.length === 0;

  // only the changes in the open tab are seen: the others stay unread, with a mark on their tab
  const visibleUnread = useMemo(
    () =>
      upToDate && tab !== null
        ? unreadChanges.filter((c) => c.tab === tab).map((c) => c.notification)
        : [],
    [upToDate, unreadChanges, tab],
  );
  const newlySeen = visibleUnread.filter((n) => !seenChanges.some((s) => s.id === n.id));
  if (newlySeen.length > 0) {
    setSeenChanges([...seenChanges, ...newlySeen]);
  }

  useEffect(() => {
    for (const n of visibleUnread) void markRead(n.id);
  }, [visibleUnread, markRead]);

  const seenByReservation = new Map<number, ReservationNotification[]>();
  for (const n of seenChanges) {
    seenByReservation.set(n.reservationId, [...(seenByReservation.get(n.reservationId) ?? []), n]);
  }

  function renderBooking(b: MyBooking, index: number) {
    const status = STATUS_STYLE[b.status];
    const day = parseDate(b.date);
    const info = changeInfo(b);
    const editing = editingId === b.id;
    const changes = notificationsFor(b, seenByReservation);
    const hasChanges = changes.length > 0;
    const wasCancelled = changes.some((n) => n.type === "CANCELLED");
    const changed = changedFields(changes);

    return (
      <li
        key={b.id}
        style={{ animationDelay: `${index * 60}ms` }}
        className={`relative overflow-hidden rounded-2xl border ${hasChanges ? "border-amber-300 ring-2 ring-amber-200" : "border-stone-200"} bg-white p-5 pl-6 shadow-xs transition-shadow hover:shadow-md animate-fade-up before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${status.accent}`}
      >
        <div className="flex gap-5">
          {/* calendar-style date block */}
          <div className="flex w-16 shrink-0 flex-col items-center justify-center self-start rounded-xl bg-green-50 border border-green-100 py-2.5 shadow-xs">
            <span className="text-xs font-bold uppercase tracking-wider text-green-700">
              {day.toLocaleDateString("en-GB", { month: "short" })}
            </span>
            <span className="text-3xl font-extrabold leading-none text-stone-900">{day.getDate()}</span>
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-lg font-semibold text-stone-900">{formatDay(b.date)}</p>
              <div className="flex shrink-0 flex-wrap justify-end gap-2">
              {hasChanges && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-1 text-sm font-semibold text-amber-800">
                  <Icon name="bell" className="w-4 h-4" />
                  {wasCancelled ? "Cancelled by staff" : "Changed"}
                </span>
              )}
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-sm font-semibold ${status.className}`}
              >
                <Icon name={status.icon} className="w-4 h-4" />
                {status.label}
              </span>
              </div>
            </div>

            <p className={`flex items-center gap-2 text-base font-medium text-stone-700 ${changed.slot || changed.party ? highlightLine : ""}`}>
              <Icon name="clock" className="w-5 h-5 text-stone-400" />
              {b.from}–{b.to} · {b.partySize} {b.partySize === 1 ? "person" : "people"}
            </p>

            {b.reservations.length > 0 && (
              <p className={`flex items-center gap-2 text-sm text-stone-500 ${changed.table ? highlightLine : ""}`}>
                <Icon name="tables" className="w-4 h-4 text-stone-400" />
                Table{b.reservations.length > 1 ? "s" : ""}:{" "}
                {b.reservations.map((r) => `${tableLabel(r.tableId)} (${r.seats})`).join(", ")}
              </p>
            )}

            {hasChanges && (
              <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-stone-700">
                <p className="font-semibold text-amber-900">
                  {wasCancelled ? "The hut staff cancelled this booking." : "The hut staff changed this booking:"}
                </p>
                {changes.map((n) => (
                  <div key={n.id}>
                    {n.changes.length > 0 && (
                      <ul className="mt-1 space-y-0.5">
                        {n.changes.map((c) => (
                          <li key={c.field}>
                            <span className="font-medium">{fieldLabel(c.field)}:</span>{" "}
                            <del className="text-stone-500">{changeValue(c.field, c.before)}</del>
                            <span aria-hidden="true"> → </span>
                            <span className="sr-only"> changed to </span>
                            <ins className="font-semibold text-stone-900 no-underline">{changeValue(c.field, c.after)}</ins>
                          </li>
                        ))}
                      </ul>
                    )}
                    {n.reason && <p className="mt-1 text-stone-600">Reason: {n.reason}</p>}
                  </div>
                ))}
              </div>
            )}

            {b.allergens && b.allergens.length > 0 && (
              <p className="flex items-center gap-2 text-sm text-stone-500">
                <Icon name="warning" className="w-4 h-4 text-amber-500" />
                Allergens: {b.allergens.map((a) => a.name).join(", ")}
              </p>
            )}

            {b.description && (
              <p className="flex items-start gap-2 text-sm text-stone-500">
                <Icon name="info" className="w-4 h-4 mt-0.5 text-stone-400" />
                Notes: {b.description}
              </p>
            )}

            {b.status === "PLACED" && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 mt-2 border-t border-stone-100">
                {!isPast(b) && info && (
                  <p className={`flex items-center gap-1.5 text-sm ${info.open ? "text-green-700" : "text-stone-500"}`}>
                    <Icon name={info.open ? "pencil" : "info"} className="w-4 h-4" />
                    {info.text}
                  </p>
                )}
                {!editing && (
                  <div className="flex items-center gap-2 ml-auto">
                    {!isPast(b) && info?.open && (
                      <button
                        type="button"
                        onClick={() => {
                          setNotice(null);
                          setEditingId(b.id);
                        }}
                        className={`${smallButton} border-green-600 text-green-700 hover:bg-green-50`}
                      >
                        <Icon name="pencil" className="w-4 h-4" />
                        Change
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmingCancel(b)}
                      disabled={cancellingId === b.id}
                      className={`${smallButton} border-red-600 text-red-700 hover:bg-red-50`}
                    >
                      <Icon name="trash" className="w-4 h-4" />
                      {cancellingId === b.id ? "Deleting..." : "Delete"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {editing && (
          <ChangeBookingPanel
            booking={b}
            onCancel={() => setEditingId(null)}
            onChanged={handleChanged}
          />
        )}
      </li>
    );
  }

  return (
    <AuthShell
      width="4xl"
      badge="Your reservations"
      title="My bookings"
      subtitle="Your upcoming meals at the hut and your booking history."
    >
      {notice && (
        <Notice tone="success" className="animate-pop-in mb-5">
          {notice}
        </Notice>
      )}

      {error && (
        <Notice>
          Could not load your bookings: {error}
        </Notice>
      )}

      {waitingActionError && <Notice className="mb-5">{waitingActionError}</Notice>}

      {waiting.error && (
        <Notice size="lg" className="flex-wrap mb-5">
          <span>Could not load your waiting list: {waiting.error}</span>
          <button
            type="button"
            onClick={waiting.reload}
            className="ml-auto text-sm font-semibold underline cursor-pointer"
          >
            Retry
          </button>
        </Notice>
      )}

      {!error && !loaded && (
        <div className="space-y-3" aria-label="Loading bookings">
          {[0, 1].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-stone-200 animate-pulse" />
          ))}
        </div>
      )}

      {loaded && !hasAnything && (
        <div className="flex flex-col items-center gap-4 py-10 text-center">
          <span className="flex items-center justify-center w-16 h-16 rounded-full bg-green-50 text-green-700 animate-pop-in">
            <Icon name="calendar" className="w-8 h-8" />
          </span>
          <p className="text-lg text-stone-600">You don't have any bookings yet.</p>
          <Link
            to="/booking"
            className="inline-flex items-center justify-center gap-2 px-6 py-3 font-semibold text-white bg-green-600 hover:bg-green-500 rounded-xl shadow-lg transition-all hover:shadow-xl"
          >
            <Icon name="plus" className="w-5 h-5" />
            Book a table
          </Link>
        </div>
      )}

      {loaded && hasAnything && (
        <div className="space-y-5">
          {activeTab !== "waiting-list" && (
            <OfferBanner offers={liveOffers} onShow={() => setTab("waiting-list")} />
          )}

          {/* same tabs as My hikes */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div
              role="tablist"
              aria-label="Booking categories"
              className="flex sm:grid flex-1 sm:grid-cols-3 gap-1 sm:gap-1.5 rounded-2xl border border-stone-200 bg-stone-100/80 p-1 sm:p-1.5"
            >
              {TABS.map((t) => {
                const selected = activeTab === t.id;
                const offerWaiting = t.id === "waiting-list" && liveOffers.length > 0;
                const unseenChanges = !selected && upToDate && unreadChanges.some((c) => c.tab === t.id);
                return (
                  <button
                    key={t.id}
                    id={`tab-${t.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`panel-${t.id}`}
                    onClick={() => setTab(t.id)}
                    className={`flex flex-auto items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-xl px-2 py-2.5 text-sm font-semibold transition-all cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-green-600/40 ${
                      selected
                        ? "bg-white text-green-700 shadow-xs border border-stone-200/80"
                        : "text-stone-600 hover:text-stone-900 hover:bg-white/50"
                    }`}
                  >
                    <Icon name={t.icon} className="hidden sm:block w-4 h-4 shrink-0" />
                    <span>{t.title}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        offerWaiting
                          ? "bg-sky-600 text-white"
                          : unseenChanges
                            ? "bg-amber-100 text-amber-900 ring-1 ring-amber-400"
                            : selected
                              ? "bg-green-100 text-green-800"
                              : "bg-stone-200/80 text-stone-600"
                      }`}
                    >
                      {counts[t.id]}
                    </span>
                    {/* MH-245 shows no popup on this page, so the tab says where the change is */}
                    {unseenChanges && (
                      <span className="text-amber-700">
                        <Icon name="bell" className="hidden sm:block w-4 h-4" />
                        <span className="sr-only">, changed by the hut staff</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <Link
              to="/booking"
              className="inline-flex shrink-0 items-center justify-center gap-2 sm:ml-auto rounded-xl bg-green-600 px-5 py-2.5 text-base font-semibold text-white shadow-md transition-all hover:bg-green-500 hover:shadow-lg active:bg-green-700"
            >
              <Icon name="plus" className="w-5 h-5" />
              Book a table
            </Link>
          </div>

          <section
            role="tabpanel"
            id={`panel-${activeTab}`}
            aria-label={currentTab.label}
          >
            {activeTab === "upcoming" &&
              (upcoming.length > 0 ? (
                <ul className="space-y-4">{upcoming.map(renderBooking)}</ul>
              ) : (
                <p className={emptyPanel}>
                  No upcoming bookings.{" "}
                  <Link to="/booking" className="font-semibold text-green-700 underline">
                    Book a table
                  </Link>
                </p>
              ))}

            {activeTab === "waiting-list" &&
              (waitingEntries.length > 0 ? (
                <WaitingList
                  entries={waitingEntries}
                  onStart={handleWaitingListStart}
                  onDone={handleWaitingListDone}
                  onFailed={handleWaitingListFailed}
                />
              ) : (
                <p className={emptyPanel}>
                  You're not on any waiting list. When a meal is full, you can join its waiting list from{" "}
                  <Link to="/booking" className="font-semibold text-green-700 underline">
                    Book a table
                  </Link>
                  .
                </p>
              ))}

            {activeTab === "past" &&
              (past.length > 0 ? (
                <ul className="space-y-4 opacity-80">{past.map(renderBooking)}</ul>
              ) : (
                <p className={emptyPanel}>No past or cancelled bookings.</p>
              ))}
          </section>
        </div>
      )}

      <ConfirmDialog
        open={confirmingCancel !== null}
        icon="trash"
        title="Delete this booking?"
        message={
          confirmingCancel && (
            <>
              {formatDay(confirmingCancel.date)}, {confirmingCancel.from}–{confirmingCancel.to} ·{" "}
              {confirmingCancel.partySize} {confirmingCancel.partySize === 1 ? "person" : "people"}.
              <br />
              Your seats will be released and this cannot be undone.
            </>
          )
        }
        confirmLabel="Yes, delete booking"
        cancelLabel="Keep booking"
        onConfirm={() => {
          const bookingId = confirmingCancel?.id;
          setConfirmingCancel(null);
          if (bookingId !== undefined) void handleCancel(bookingId);
        }}
        onCancel={() => setConfirmingCancel(null)}
      />
    </AuthShell>
  );
}