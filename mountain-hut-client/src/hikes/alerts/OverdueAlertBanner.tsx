import { useId } from "react";
import { Link } from "react-router";
import Icon from "../../shared/components/Icon.tsx";
import { hoursLate } from "./group-alerts.ts";
import { useOverdueAlerts, type OverdueBanner } from "./overdue-alerts-context.ts";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function PhoneLink({ phone }: { phone: string | null }) {
  if (!phone) return <span className="text-stone-500">Not provided</span>;
  return (
    <a href={`tel:${phone}`} className="font-semibold text-green-700 underline">
      {phone}
    </a>
  );
}

function Banner({ alert, others, error, acknowledge, snooze }: OverdueBanner) {
  const titleId = useId();
  const { hike } = alert.latest;
  const name = [hike.hiker.name, hike.hiker.surname].filter(Boolean).join(" ");

  return (
    <section aria-labelledby={titleId} className="border-b border-red-200 bg-red-50 animate-fade-up print:hidden">
      {/* On phones everything stacks; from md the buttons go on the right */}
      <div className="max-w-5xl mx-auto px-4 py-3 flex flex-col gap-3 md:flex-row md:items-center md:gap-x-6">
        {/* Read aloud when it appears or changes, without moving the focus */}
        <div aria-live="assertive" aria-atomic="true" className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-6">
          <div className="flex items-start gap-3">
            <span className="flex shrink-0 items-center justify-center w-9 h-9 rounded-full bg-red-100 text-red-700">
              <Icon name="warning" className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 id={titleId} className="font-semibold text-stone-900">
                {name} is overdue
              </h2>
              <p className="text-sm font-semibold text-red-700">
                {hoursLate(alert.latest.sequenceNumber)} hours late · expected back {formatDateTime(hike.expectedReturnAt)}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-sm">
            <dt className="text-stone-500">Destination</dt>
            <dd>{hike.destination}</dd>
            <dt className="text-stone-500">Hiker phone</dt>
            <dd>
              <PhoneLink phone={hike.hiker.phoneNumber} />
            </dd>
            <dt className="text-stone-500">Emergency contact</dt>
            <dd>
              <PhoneLink phone={hike.emergencyContactPhone} />
            </dd>
          </dl>

          {(others > 0 || error) && (
            <div className="space-y-1 text-sm">
              {others > 0 && (
                <p>
                  {/* All the overdue hikers are listed, in red, on Active hikes */}
                  <Link to="/employee/hikes" className="font-medium text-stone-700 underline hover:text-red-700">
                    +{others} more overdue {others === 1 ? "hiker" : "hikers"}
                  </Link>
                </p>
              )}
              {error && <p className="text-red-700">Could not mark it as read: {error}. Please try again.</p>}
            </div>
          )}
        </div>

        {/* Two rows: the two answers to the alert, then the emergency details under them */}
        <div className="flex flex-col items-end gap-2 md:ml-auto">
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={snooze}
              className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50 cursor-pointer"
            >
              Remind me later
            </button>
            <button
              type="button"
              onClick={acknowledge}
              className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-red-700 cursor-pointer"
            >
              OK, I'm on it
            </button>
          </div>
          {/* MH-260: everything rescue services need. Does not mark the alert as read */}
          <Link
            to={`/employee/hikes/${alert.hikeId}/emergency`}
            aria-label={`Emergency details for ${name}`}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-100"
          >
            <Icon name="shield" className="w-4 h-4" />
            Emergency details
          </Link>
        </div>
      </div>
    </section>
  );
}

/**
 * MH-205: overdue hiker alert at the top of the page, under the navbar. It is
 * part of the page and pushes the content down, so it never covers a button and
 * does not take the focus. It stays until somebody handles it: it is an emergency.
 */
export default function OverdueAlertBanner() {
  const { banner } = useOverdueAlerts();
  if (!banner) return null;
  // A new banner for each hike, so that a screen reader reads the new one
  return <Banner key={banner.alert.hikeId} {...banner} />;
}
