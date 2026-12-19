import Icon from "../../shared/components/Icon.tsx";
import { formatDay } from "../../shared/utils/date.ts";
import { people } from "../../shared/utils/formatting.ts";
import type { SlotAvailability } from "../types/availability.ts";

interface WaitingListSummaryProps {
  date: string;
  slot: SlotAvailability;
  partySize: number;
}

// What joining means (story MH-16, PO answer on course issue #65)
export default function WaitingListSummary({ date, slot, partySize }: WaitingListSummaryProps) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-base text-amber-950 animate-pop-in">
      <Icon name="clock" className="w-5 h-5 mt-0.5 shrink-0 text-amber-700" />
      <div className="space-y-1">
        <p>
          {formatDay(date)} · {slot.from}–{slot.to} · {people(partySize)} ·{" "}
          <span className="font-semibold">waiting list</span>
        </p>
        <p className="text-sm text-amber-900">
          This slot is full. If seats free up, you get an offer by email and in My bookings: you then have 6 hours
          to accept it, and no later than the start of the meal.
        </p>
      </div>
    </div>
  );
}
