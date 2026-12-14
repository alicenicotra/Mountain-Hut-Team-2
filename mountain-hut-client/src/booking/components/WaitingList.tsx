import { useState } from "react";
import { acceptOffer, declineOffer, withdrawFromWaitingList } from "../api/waiting-list-api.ts";
import { byUrgency, formatOfferExpiry, isLiveOffer } from "../rules/waiting-list-rules.ts";
import type { WaitingListEntry } from "../types/waiting-list.ts";
import ConfirmDialog from "../../shared/components/ConfirmDialog.tsx";
import Icon from "../../shared/components/Icon.tsx";
import Notice from "../../shared/components/Notice.tsx";
import { formatDay, parseDate } from "../../shared/utils/date.ts";
import { people } from "../../shared/utils/formatting.ts";

const smallButton =
  "inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50";

export type WaitingListAction = "accept" | "decline" | "withdraw";

type PendingAction = { entry: WaitingListEntry; action: "withdraw" | "decline" };

interface WaitingListProps {
  entries: WaitingListEntry[];
  onDone: (entry: WaitingListEntry, action: WaitingListAction) => void;
  onStale: () => void; // an action failed: the list may be out of date
}

// MH-269 (story MH-16): the hiker's waiting list requests, shown like bookings with an evident
// "waiting list" mark (PO answer on course issue #65). Offers can be accepted or declined, requests withdrawn.
export default function WaitingList({ entries, onDone, onStale }: WaitingListProps) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<PendingAction | null>(null);

  async function run(entry: WaitingListEntry, action: WaitingListAction) {
    setActionError(null);
    setBusyId(entry.id);
    try {
      if (action === "accept") await acceptOffer(entry.id);
      else if (action === "decline") await declineOffer(entry.id);
      else await withdrawFromWaitingList(entry.id);
      onDone(entry, action);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      // the offer may have expired or the request may be gone: show the current state
      onStale();
    } finally {
      setBusyId(null);
    }
  }

  function renderEntry(entry: WaitingListEntry, index: number) {
    const day = parseDate(entry.date);
    const live = isLiveOffer(entry);
    const expired = entry.status === "OFFERED" && !live;
    const busy = busyId === entry.id;

    return (
      <li
        key={entry.id}
        aria-label={`Waiting list, ${formatDay(entry.date)}, ${entry.from}–${entry.to}`}
        style={{ animationDelay: `${index * 60}ms` }}
        className={`relative overflow-hidden rounded-2xl border bg-white p-5 pl-6 shadow-xs animate-fade-up before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${
          live ? "border-sky-300 ring-1 ring-sky-200 before:bg-sky-500" : "border-dashed border-amber-300 before:bg-amber-400"
        }`}
      >
        <div className="flex gap-5">
          {/* the date is also in the title: on phones the block only takes room */}
          <div
            className={`hidden sm:flex w-16 shrink-0 flex-col items-center justify-center self-start rounded-xl border py-2.5 shadow-xs ${
              live ? "bg-sky-50 border-sky-100" : "bg-amber-50 border-amber-100"
            }`}
          >
            <span className={`text-xs font-bold uppercase tracking-wider ${live ? "text-sky-700" : "text-amber-700"}`}>
              {day.toLocaleDateString("en-GB", { month: "short" })}
            </span>
            <span className="text-3xl font-extrabold leading-none text-stone-900">{day.getDate()}</span>
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-lg font-semibold text-stone-900">{formatDay(entry.date)}</p>
              {live ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-200 bg-sky-100 px-2.5 py-1 text-sm font-semibold text-sky-800">
                  <Icon name="clock" className="w-4 h-4" />
                  Seats offered
                </span>
              ) : (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-100 px-2.5 py-1 text-sm font-semibold text-amber-900">
                  <Icon name="clock" className="w-4 h-4" />
                  Waiting list
                </span>
              )}
            </div>

            <p className="flex items-center gap-2 text-base font-medium text-stone-700">
              <Icon name="clock" className="w-5 h-5 text-stone-400" />
              {entry.from}–{entry.to} · {people(entry.partySize)}
            </p>

            {entry.allergens && entry.allergens.length > 0 && (
              <p className="flex items-center gap-2 text-sm text-stone-500">
                <Icon name="warning" className="w-4 h-4 text-amber-500" />
                Allergens: {entry.allergens.map((a) => a.name).join(", ")}
              </p>
            )}

            {entry.description && (
              <p className="flex items-start gap-2 text-sm text-stone-500">
                <Icon name="info" className="w-4 h-4 mt-0.5 text-stone-400" />
                Notes: {entry.description}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 mt-2 border-t border-stone-100">
              {live && entry.offerExpiresAt && (
                <>
                  <p className="text-sm font-medium text-sky-900">
                    Seats are held for you until {formatOfferExpiry(entry.offerExpiresAt)}. Accept to confirm the
                    booking.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => run(entry, "accept")}
                      disabled={busy}
                      className={`${smallButton} border-green-700 bg-green-700 text-white hover:bg-green-800`}
                    >
                      <Icon name="check" className="w-4 h-4" />
                      {busy ? "Saving…" : "Accept"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming({ entry, action: "decline" })}
                      disabled={busy}
                      className={`${smallButton} border-stone-300 text-stone-700 hover:bg-stone-50`}
                    >
                      <Icon name="close" className="w-4 h-4" />
                      Decline
                    </button>
                  </div>
                </>
              )}

              {expired && <p className="text-sm text-stone-500">This offer has expired.</p>}

              {entry.status === "WAITING" && (
                <>
                  <p className="text-sm text-stone-600">
                    Not booked yet: you'll get an offer by email and here if seats free up.
                  </p>
                  <button
                    type="button"
                    onClick={() => setConfirming({ entry, action: "withdraw" })}
                    disabled={busy}
                    className={`${smallButton} ml-auto border-red-600 text-red-700 hover:bg-red-50`}
                  >
                    <Icon name="trash" className="w-4 h-4" />
                    {busy ? "Leaving…" : "Leave waiting list"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </li>
    );
  }

  const declining = confirming?.action === "decline";

  return (
    <>
      {actionError && <Notice className="mb-4">{actionError}</Notice>}

      <ul className="space-y-4">{[...entries].sort(byUrgency).map(renderEntry)}</ul>

      <ConfirmDialog
        open={confirming !== null}
        title={declining ? "Decline this offer?" : "Leave the waiting list?"}
        message={
          confirming &&
          `${formatDay(confirming.entry.date)}, ${confirming.entry.from}–${confirming.entry.to}. ${
            declining
              ? "The seats go to the next hiker in the waiting list, and your request is removed."
              : "Your request is removed: you will not get an offer for this meal."
          }`
        }
        confirmLabel={declining ? "Decline offer" : "Leave waiting list"}
        cancelLabel={declining ? "Keep offer" : "Stay on the list"}
        icon={declining ? "close" : "trash"}
        onConfirm={() => {
          const pending = confirming;
          setConfirming(null);
          if (pending) void run(pending.entry, pending.action);
        }}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}
