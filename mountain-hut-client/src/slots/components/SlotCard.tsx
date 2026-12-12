import Icon from "../../shared/components/Icon.tsx";
import OccupancyBar from "../../shared/components/OccupancyBar.tsx";
import { isEvening } from "../../shared/utils/date.ts";
import type { TimeSlot } from "../types/slot.ts";
import { slotOccupancy, tableBooked } from "../utils/occupancy.ts";
import SlotMenusButton from "./SlotMenusButton.tsx";

interface SlotCardProps {
  slot: TimeSlot;
  animationIndex?: number;
}

export default function SlotCard({ slot, animationIndex = 0 }: SlotCardProps) {
  const evening = isEvening(slot.from);
  const occupancy = slotOccupancy(slot);

  return (
    <li
      style={{ animationDelay: `${animationIndex * 60}ms` }}
      className={`relative overflow-hidden rounded-xl border border-stone-200 bg-white p-4 pl-6 shadow-xs transition-shadow hover:shadow-md animate-fade-up before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${
        evening ? "before:bg-indigo-400" : "before:bg-amber-400"
      }`}
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                evening ? "bg-indigo-50 text-indigo-600" : "bg-amber-50 text-amber-600"
              }`}
            >
              <Icon name={evening ? "moon" : "sun"} className="h-5 w-5" />
            </span>
            <p className="text-xl font-semibold text-stone-900">
              {slot.from}–{slot.to}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium ${
              slot.totalSeats > 0
                ? "bg-green-100 text-green-800"
                : "bg-amber-100 text-amber-800"
            }`}
          >
            <Icon name="users" className="h-4 w-4" />
            {slot.totalSeats} seats
          </span>
        </div>

        {slot.tables.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label={`Tables of ${slot.from}–${slot.to}`}>
            {slot.tables.map((table) => {
              const booked = tableBooked(table);
              return (
                <li
                  key={table.id}
                  aria-label={`${table.code}: ${booked} of ${table.seats} seats booked`}
                  className={`rounded-md border px-2.5 py-1 text-sm ${
                    booked >= table.seats
                      ? "border-red-200 bg-red-50 text-red-800"
                      : "border-stone-200 bg-stone-50 text-stone-700"
                  }`}
                >
                  {table.code} · {booked}/{table.seats} booked
                </li>
              );
            })}
          </ul>
        )}

        <OccupancyBar {...occupancy} showLabels />
        <SlotMenusButton slotId={slot.id} date={slot.date} from={slot.from} to={slot.to} />
      </div>
    </li>
  );
}
