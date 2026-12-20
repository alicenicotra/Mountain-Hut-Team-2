import Icon from "../../shared/components/Icon.tsx";
import { isEvening } from "../../shared/utils/date.ts";
import { people } from "../../shared/utils/formatting.ts";
import type { SlotAvailability } from "../types/availability.ts";

interface FullSlotsPickerProps {
  slots: SlotAvailability[]; // slots with tables but no room for the party
  partySize: number;
  selectedId: string;
  hasBookable: boolean; // other slots of the day can be booked right away
  onSelect: (slotId: string) => void;
}

// MH-269 (story MH-16): a full slot is not a dead end, the hiker can join its waiting list
export default function FullSlotsPicker({ slots, partySize, selectedId, hasBookable, onSelect }: FullSlotsPickerProps) {
  if (slots.length === 0) return null;

  return (
    <div className={`space-y-3 ${hasBookable ? "mt-5" : ""}`}>
      <p className="text-sm text-stone-600">
        {hasBookable
          ? `Full for ${people(partySize)}: join the waiting list`
          : `No slot has room for ${people(partySize)} on this day. Choose one to join its waiting list.`}
      </p>
      <div role="group" aria-label="Full slots" className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {slots.map((s) => {
          const selected = selectedId === String(s.slotId);
          const evening = isEvening(s.from);
          return (
            <button
              key={s.slotId}
              type="button"
              aria-pressed={selected}
              aria-label={`${s.from}–${s.to}, full: join the waiting list`}
              onClick={() => onSelect(String(s.slotId))}
              className={`flex flex-col items-center gap-1 rounded-xl px-3 py-3 transition-all cursor-pointer animate-fade-up ${
                selected
                  ? "bg-amber-100 text-amber-950 ring-2 ring-amber-600 ring-offset-2"
                  : "bg-stone-50 border border-dashed border-stone-300 text-stone-700 hover:border-amber-600 hover:text-amber-900"
              }`}
            >
              <Icon name={evening ? "moon" : "sun"} className={`w-5 h-5 ${evening ? "text-indigo-500" : "text-amber-500"}`} />
              <span className="text-base font-semibold">
                {s.from}–{s.to}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-amber-800">
                <Icon name="clock" className="w-3.5 h-3.5" />
                Waiting list
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
