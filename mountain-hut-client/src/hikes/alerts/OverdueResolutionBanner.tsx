import { useId } from "react";
import Icon from "../../shared/components/Icon.tsx";
import { useOverdueAlerts, type OverdueResolutionNotice } from "./overdue-alerts-context.ts";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Banner({ resolution, others, error, acknowledge }: OverdueResolutionNotice) {
  const titleId = useId();
  const { hike } = resolution;
  const name = [hike.hiker.name, hike.hiker.surname].filter(Boolean).join(" ");

  return (
    <section aria-labelledby={titleId} className="border-b border-green-200 bg-green-50 animate-fade-up print:hidden">
      <div className="max-w-5xl mx-auto px-4 py-3 flex flex-col gap-3 md:flex-row md:items-center md:gap-x-6">
        {/* Read aloud when it appears, without moving the focus */}
        <div aria-live="polite" aria-atomic="true" className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex shrink-0 items-center justify-center w-9 h-9 rounded-full bg-green-100 text-green-700">
            <Icon name="check" className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 id={titleId} className="font-semibold text-stone-900">
              Emergency solved: {name} returned safely
            </h2>
            <p className="text-sm text-green-800">
              {hike.destination} · returned {formatDateTime(resolution.resolvedAt)}
            </p>
            {others > 0 && (
              <p className="text-sm text-stone-700">
                +{others} more returned {others === 1 ? "hiker" : "hikers"}
              </p>
            )}
            {error && (
              <p className="text-sm text-red-700">
                Could not mark the notice as read: {error}. Please try again.
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={acknowledge}
          className="self-end rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-green-800 cursor-pointer md:self-center md:ml-auto"
        >
          OK, got it
        </button>
      </div>
    </section>
  );
}

/**
 * MH-24: an overdue hiker confirmed a safe arrival. Staff get this non-blocking
 * notice at the top of the page; "OK, got it" marks it as read for the whole staff.
 */
export default function OverdueResolutionBanner() {
  const { resolved } = useOverdueAlerts();
  if (!resolved) return null;
  // A new notice for each resolution, so that a screen reader reads the new one
  return <Banner key={resolved.resolution.id} {...resolved} />;
}
