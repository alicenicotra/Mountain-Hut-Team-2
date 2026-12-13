import { useEffect, useId, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import Icon from "../../shared/components/Icon.tsx";
import { describeNotification } from "./describe-notification.ts";
import { useNotifications } from "./useNotifications.ts";

const MY_BOOKINGS = "/my-bookings";

// MH-245: popup listing the hiker's unread reservation changes.
// Shows on load and whenever an unread notification arrives that was not dismissed yet.
// Dismiss / × / Escape only hide it: the notifications stay unread (badge + My bookings).
export default function NotificationToast() {
  const { unread } = useNotifications();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const titleId = useId();
  // ids the hiker closed the popup for; a poll with only these keeps it closed
  const [dismissed, setDismissed] = useState<ReadonlySet<number>>(new Set());

  // on My bookings the changes are already highlighted, no popup needed
  const open = pathname !== MY_BOOKINGS && unread.some((n) => !dismissed.has(n.id));

  const close = () => setDismissed(new Set([...dismissed, ...unread.map((n) => n.id)]));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDismissed((prev) => new Set([...prev, ...unread.map((n) => n.id)]));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, unread]);

  if (!open) return null;

  const title = unread.length === 1 ? "Your reservation was changed" : `${unread.length} reservation updates`;

  return (
    // non-modal dialog: it does not take focus away from the page; the live region announces it
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-50 rounded-xl border border-amber-200 bg-white shadow-lg animate-pop-in"
    >
      <div aria-live="polite" aria-atomic="true" className="p-4">
        <div className="flex items-start gap-3">
          <Icon name="bell" className="w-6 h-6 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="font-semibold text-stone-900">
              {title}
            </h2>
            <ul className="mt-2 space-y-2 text-stone-700">
              {unread.map((n) => (
                <li key={n.id}>
                  {describeNotification(n)}
                  {n.reason && <span className="block text-stone-500">Reason: {n.reason}</span>}
                </li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close notifications"
            className="shrink-0 rounded-md p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-800 cursor-pointer"
          >
            <Icon name="close" className="w-5 h-5" />
          </button>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-stone-100 px-4 py-3">
        <button
          type="button"
          onClick={close}
          className="rounded-lg px-3 py-1.5 font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
        >
          Dismiss
        </button>
        <button
          type="button"
          onClick={() => {
            close();
            navigate(MY_BOOKINGS);
          }}
          className="rounded-lg bg-green-700 px-3 py-1.5 font-medium text-white hover:bg-green-800 cursor-pointer"
        >
          View
        </button>
      </div>
    </div>
  );
}
