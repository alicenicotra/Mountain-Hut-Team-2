import { formatOfferExpiry } from "../rules/waiting-list-rules.ts";
import type { WaitingListEntry } from "../types/waiting-list.ts";
import Icon from "../../shared/components/Icon.tsx";
import { formatDay } from "../../shared/utils/date.ts";

interface OfferBannerProps {
  offers: WaitingListEntry[]; // live offers only
  onShow: () => void;
}

// MH-269: seats offered from the waiting list must not go unnoticed, whatever tab is open
export default function OfferBanner({ offers, onShow }: OfferBannerProps) {
  if (offers.length === 0) return null;

  // the first offer to expire decides the deadline shown
  const first = [...offers].sort((a, b) => (a.offerExpiresAt ?? "").localeCompare(b.offerExpiresAt ?? ""))[0];
  const deadline = formatOfferExpiry(first.offerExpiresAt!);

  return (
    <div
      role="status"
      className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3.5 text-sky-950 animate-pop-in"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sky-700">
        <Icon name="clock" className="w-5 h-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {offers.length === 1
            ? `Seats are free for you on ${formatDay(first.date, "short")}, ${first.from}–${first.to}`
            : `You have ${offers.length} offers from the waiting list`}
        </p>
        <p className="text-sm text-sky-900">
          {offers.length === 1 ? "Accept" : "The first one expires"} by {deadline}, or the seats go to the next hiker.
        </p>
      </div>
      <button
        type="button"
        onClick={onShow}
        className="w-full sm:w-auto justify-center sm:ml-auto inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-800 cursor-pointer"
      >
        {offers.length === 1 ? "See the offer" : "See the offers"}
      </button>
    </div>
  );
}
