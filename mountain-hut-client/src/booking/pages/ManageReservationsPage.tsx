import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { cancelStaffBooking, getStaffBookings } from "../api/bookings-api.ts";
import CancelReservationDialog from "../components/CancelReservationDialog.tsx";
import NewReservationForm from "../components/NewReservationForm.tsx";
import StaffReservationList from "../components/StaffReservationList.tsx";
import { matchesReservation } from "../rules/reservation-search.ts";
import type { StaffBooking } from "../types/booking.ts";
import DayBar from "../../shared/components/DayBar.tsx";
import PageHeader from "../../shared/components/PageHeader.tsx";
import SectionTitle from "../../shared/components/SectionTitle.tsx";
import Icon from "../../shared/components/Icon.tsx";
import ShortcutsHint from "../../shared/components/ShortcutsHint.tsx";
import Spinner from "../../shared/components/Spinner.tsx";
import { useCalendarShortcuts } from "../../shared/hooks/useCalendarShortcuts.ts";
import { useAuth } from "../../auth/hooks/useAuth.ts";
import { inputBase, primaryButton, sectionCard as card } from "../../shared/styles.ts";
import { isDateString, shiftDate, todayString } from "../../shared/utils/date.ts";

const emptyLine =
  "rounded-xl border-2 border-dashed border-stone-300 px-4 py-4 text-center text-base text-stone-500";

function countText(count: number): string {
  return `${count} ${count === 1 ? "reservation" : "reservations"}`;
}

// Remembers which day the reservations belong to: while it differs from the
// chosen day, the reservations of the new day are still loading
interface BookingsResult {
  date: string;
  bookings: StaffBooking[];
  error: string | null;
}

// The outcome of the last cancellation, shown above the list of its own day only
interface CancelNotice {
  date: string;
  ok: boolean;
  text: string;
}

// MH-249: staff see the reservations of a day, search them, edit them and
// create new ones on that day with the existing flow
export default function ManageReservationsPage() {
  // Like Manage slots: a link can open the page on a day (?date=YYYY-MM-DD)
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(() => {
    const requested = searchParams.get("date");
    return isDateString(requested) ? requested : todayString();
  });
  const [result, setResult] = useState<BookingsResult | null>(null);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  // Story MH-15: only the warden cancels reservations (course issue #60)
  const { user } = useAuth();
  const isWarden = user?.type === "WARDEN";
  const [toCancel, setToCancel] = useState<StaffBooking | null>(null);
  const [cancelingId, setCancelingId] = useState<number | null>(null);
  const [cancelNotice, setCancelNotice] = useState<CancelNotice | null>(null);

  useEffect(() => {
    let active = true;
    getStaffBookings(date, date)
      .then((bookings) => {
        if (active) setResult({ date, bookings, error: null });
      })
      .catch((err: Error) => {
        if (active) setResult({ date, bookings: [], error: err.message });
      });
    return () => {
      active = false;
    };
  }, [date, reload]);

  function changeDate(value: string) {
    setDate(value);
    setEditingId(null);
    setCancelNotice(null);
  }

  useCalendarShortcuts({
    onPrevious: () => changeDate(shiftDate(date, -1)),
    onNext: () => changeDate(shiftDate(date, 1)),
    onToday: () => changeDate(todayString()),
  });

  // After a new reservation: the list stays on screen until the new one arrives
  function refresh() {
    setReload((value) => value + 1);
  }

  function retry() {
    setResult(null);
    setReload((value) => value + 1);
  }

  // MH-240 and story MH-15: the answer is the updated booking, so only its row changes
  function replaceBooking(updated: StaffBooking) {
    setResult((current) =>
      current && {
        ...current,
        bookings: current.bookings.map((booking) => (booking.bookingId === updated.bookingId ? updated : booking)),
      },
    );
  }

  function handleSaved(updated: StaffBooking) {
    replaceBooking(updated);
    setEditingId(null);
  }

  async function cancelReservation(booking: StaffBooking, reason: string) {
    const { bookingId, date: day } = booking;
    setToCancel(null);
    // one cancellation at a time: a second one would overwrite cancelingId
    if (cancelingId !== null) return;
    setCancelingId(bookingId);
    setCancelNotice(null);
    try {
      replaceBooking(await cancelStaffBooking(bookingId, reason));
      setCancelNotice({ date: day, ok: true, text: `Reservation #${bookingId} canceled. The hiker is notified.` });
    } catch (err) {
      setCancelNotice({ date: day, ok: false, text: `Could not cancel reservation #${bookingId}: ${(err as Error).message}` });
    } finally {
      setCancelingId(null);
    }
  }

  const loading = result?.date !== date;
  const bookings = result?.bookings ?? [];
  const matching = bookings.filter((booking) => matchesReservation(booking, query));

  return (
    // Wider than the default layout column, like Manage slots and Manage menus
    <div className="relative left-1/2 -translate-x-1/2 w-[min(80rem,calc(100vw-2rem))] space-y-6">
      <PageHeader
        icon="calendar"
        eyebrow="Staff · Front desk"
        title="Manage reservations"
        subtitle="See and edit the reservations of a day, and add new ones for hikers who call, write or arrive at the hut."
      />

      <div className={`${card} space-y-3`}>
        <DayBar date={date} onChange={changeDate} />
        <ShortcutsHint unit="day" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start">
        <section aria-label="Reservations of the day" className={`${card} space-y-4 lg:sticky lg:top-20`}>
          <SectionTitle
            icon="tables"
            title="Reservations of the day"
            hint={loading || result?.error ? undefined : countText(bookings.length)}
          />
          <div className="relative">
            <Icon
              name="search"
              className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search…"
              aria-label="Search reservations"
              className={`${inputBase} w-full pl-10`}
            />
          </div>

          {cancelNotice?.date === date && (
            <p
              role={cancelNotice.ok ? "status" : "alert"}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-base ${
                cancelNotice.ok ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-700"
              }`}
            >
              <Icon name={cancelNotice.ok ? "check" : "warning"} className="h-5 w-5 shrink-0" />
              {cancelNotice.text}
            </p>
          )}

          {loading ? (
            <p role="status" className="flex items-center gap-3 text-base text-stone-500">
              <Spinner />
              Loading reservations…
            </p>
          ) : result?.error ? (
            <div role="alert" className="space-y-3">
              <p className="flex items-center gap-2 text-base text-red-700">
                <Icon name="warning" className="h-5 w-5" />
                Could not load the reservations: {result.error}
              </p>
              <button type="button" onClick={retry} className={primaryButton}>
                <Icon name="repeat" className="h-5 w-5" />
                Retry
              </button>
            </div>
          ) : bookings.length === 0 ? (
            <p className={emptyLine}>No reservations yet</p>
          ) : matching.length === 0 ? (
            <p className={emptyLine}>No reservations match your search</p>
          ) : (
            // Scrolls inside, so a long day does not push the page down.
            // Taller while editing, so the whole edit card fits
            <div className={`${editingId === null ? "max-h-[32rem]" : "max-h-[44rem]"} overflow-y-auto pr-1`}>
              <StaffReservationList
                bookings={matching}
                editingId={editingId}
                onEdit={setEditingId}
                onCancelEdit={() => setEditingId(null)}
                onSaved={handleSaved}
                onCancelReservation={isWarden ? setToCancel : undefined}
                cancelingId={cancelingId}
              />
            </div>
          )}
        </section>

        <CancelReservationDialog
          key={toCancel?.bookingId ?? "closed"}
          booking={toCancel}
          onConfirm={(reason) => {
            if (toCancel) void cancelReservation(toCancel, reason);
          }}
          onCancel={() => setToCancel(null)}
        />

        {/* Always open, on the day chosen above; works even when the list could not be loaded */}
        <section aria-label="New reservation" className="animate-fade-up" style={{ animationDelay: "80ms" }}>
          <NewReservationForm
            date={date}
            onCreated={refresh}
            heading={<SectionTitle icon="plus" title="New reservation" hint="For hikers who call, write or arrive at the hut" />}
          />
        </section>
      </div>
    </div>
  );
}
