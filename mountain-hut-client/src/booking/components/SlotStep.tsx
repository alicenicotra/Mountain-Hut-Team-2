import DayBar from "../../shared/components/DayBar.tsx";
import Step from "../../shared/components/Step.tsx";
import Icon from "../../shared/components/Icon.tsx";
import { inputBase } from "../../shared/styles.ts";
import { isEvening } from "../../shared/utils/date.ts";
import { slotHasStarted } from "../rules/booking-rules.ts";
import type { LoadedAvailability } from "../hooks/useAvailability.ts";
import type { SlotAvailability } from "../types/availability.ts";
import { MAX_PARTY_SIZE } from "../types/booking.ts";
import { people, seats } from "../../shared/utils/formatting.ts";
import Notice from "../../shared/components/Notice.tsx";
import Spinner from "../../shared/components/Spinner.tsx";

interface SlotStepProps {
  date: string;
  partySize: string;
  party: number;
  validParty: boolean;
  current: LoadedAvailability | null;
  selectedSlotId: number | null;
  onDateChange: (value: string) => void;
  onPartySizeChange: (value: string) => void;
  onSelectSlot: (slotId: number) => void;
  // false when the page around the flow already has the day bar
  showDayBar?: boolean;
}

export default function SlotStep({
  date,
  partySize,
  party,
  validParty,
  current,
  selectedSlotId,
  onDateChange,
  onPartySizeChange,
  onSelectSlot,
  showDayBar = true,
}: SlotStepProps) {
  const slots = current?.slots ?? [];
  const started = (slot: SlotAvailability) => slotHasStarted(date, slot.from);
  // Unlike hikers, staff have no 2-hour limit: they can book until the slot starts
  const bookable = (slot: SlotAvailability) => slot.available && !started(slot);

  return (
    <Step number={1} title="When and how many">
      {showDayBar && <DayBar date={date} onChange={onDateChange} />}

      <label className="flex flex-col text-sm font-medium text-stone-700 w-36">
        <span className="flex items-center gap-1.5">
          <Icon name="users" className="w-4 h-4 text-green-700" />
          People
        </span>
        <input
          type="number"
          min={1}
          max={MAX_PARTY_SIZE}
          step={1}
          value={partySize}
          onChange={(e) => onPartySizeChange(e.target.value)}
          className={`mt-1 w-full ${inputBase}`}
        />
      </label>

      {!validParty && (
        <Notice tone="warning">
          Enter a number of people from 1 to {MAX_PARTY_SIZE}
        </Notice>
      )}

      {validParty && !current && (
        <div className="flex items-center gap-3 py-2 text-stone-500">
          <Spinner />
          <p>Loading…</p>
        </div>
      )}

      {current?.error && (
        <Notice>
          <p>Error: {current.error}</p>
        </Notice>
      )}

      {current && !current.error && slots.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-stone-300 bg-stone-50/60 p-8 text-center text-stone-500">
          <Icon name="calendar" className="w-8 h-8 text-stone-400" />
          <p>No slots on this day</p>
        </div>
      )}

      {slots.length > 0 && (
        <div
          role="group"
          aria-label="Time slot"
          className="grid grid-cols-2 sm:grid-cols-3 gap-3"
        >
          {slots.map((slot) => {
            const selected = slot.slotId === selectedSlotId;
            const evening = isEvening(slot.from);
            return (
              <button
                key={slot.slotId}
                type="button"
                aria-pressed={selected}
                disabled={!bookable(slot)}
                onClick={() => onSelectSlot(slot.slotId)}
                className={`flex items-center gap-3 rounded-xl border-2 p-4 text-left transition-all cursor-pointer disabled:cursor-not-allowed disabled:bg-stone-100 disabled:border-stone-200 disabled:text-stone-400 ${
                  selected
                    ? "border-green-600 bg-green-50 shadow-sm"
                    : "border-stone-200 bg-white hover:border-green-500 hover:shadow-md enabled:hover:-translate-y-0.5"
                }`}
              >
                <span
                  className={`flex items-center justify-center w-10 h-10 shrink-0 rounded-lg ${
                    !bookable(slot)
                      ? "bg-stone-200 text-stone-400"
                      : evening
                        ? "bg-indigo-50 text-indigo-600"
                        : "bg-amber-50 text-amber-600"
                  }`}
                >
                  <Icon name={evening ? "moon" : "sun"} className="w-5 h-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-lg font-semibold">
                    {slot.from}–{slot.to}
                  </span>
                  <span className="block text-sm">
                    {started(slot)
                      ? "Started"
                      : `${seats(slot.availableSeats)} free`}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {slots.length > 0 && !slots.some(bookable) && (
        <Notice tone="warning">
          No room for {people(party)} on this day: try another day
        </Notice>
      )}
    </Step>
  );
}
