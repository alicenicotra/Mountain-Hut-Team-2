import { Link } from "react-router";
import Icon from "../../shared/components/Icon.tsx";
import OccupancyBar from "../../shared/components/OccupancyBar.tsx";
import { formatDay, isEvening } from "../../shared/utils/date.ts";
import type { DataState, OccupancySlot } from "../types/occupancy.ts";
import { STATUS_STYLE, occupancyOf } from "../utils/occupancy.ts";
import Spinner from "../../shared/components/Spinner.tsx";

interface DayDetailsProps {
  date: string;
  slots: OccupancySlot[];
  state: DataState;
}

// MH-274: Manage slots opens on the same day, also when the day already has slots
function NewSlotLink({ date }: { date: string }) {
  return (
    <Link
      to={`/employee/slots?date=${date}`}
      className="inline-flex items-center gap-1.5 text-sm font-semibold text-green-700 underline hover:text-green-800"
    >
      <Icon name="plus" className="w-4 h-4" />
      Create a new slot for this day
    </Link>
  );
}

// Every slot of the selected day, with booked and available seats per slot and per table
export default function DayDetails({ date, slots, state }: DayDetailsProps) {
  const day = occupancyOf(slots);
  const style = STATUS_STYLE[day.status];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-stone-900">{formatDay(date)}</h2>
        {state === "ready" && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-2.5 py-1 text-sm font-medium text-stone-700">
            <span className={`w-2 h-2 rounded-full ${style.dot}`} aria-hidden="true" />
            {style.label}
          </span>
        )}
      </div>

      {state === "loading" ? (
        <div className="flex items-center gap-3 py-6 text-stone-500">
          <Spinner />
          <p>Loading…</p>
        </div>
      ) : state === "error" ? (
        // Never "No slots" here: we do not know which slots the day has
        <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 px-6 py-8 text-center text-stone-500">
          <Icon name="warning" className="w-6 h-6 text-stone-400" />
          <p>Occupancy not available</p>
          <p className="text-sm text-stone-400">The slots could not be loaded. Use “Try again” above.</p>
        </div>
      ) : slots.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 px-6 py-8 text-center text-stone-500">
          <Icon name="calendar" className="w-6 h-6 text-stone-400" />
          <p>No slots on this day</p>
          <NewSlotLink date={date} />
        </div>
      ) : (
        <>
          <div className="space-y-1">
            <p className="text-sm text-stone-600">
              {day.booked} of {day.total} seats booked in {slots.length} {slots.length === 1 ? "slot" : "slots"}
            </p>
            <OccupancyBar booked={day.booked} total={day.total} />
          </div>

          <ul className="space-y-3" aria-label="Slots of the day">
            {slots.map((slot) => {
              const occupancy = occupancyOf([slot]);
              const evening = isEvening(slot.from);
              return (
                <li key={slot.id} className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between gap-3">
                    <p className="flex items-center gap-2 text-lg font-semibold text-stone-900">
                      <Icon name={evening ? "moon" : "sun"} className={`w-5 h-5 ${evening ? "text-indigo-500" : "text-amber-500"}`} />
                      {slot.from}–{slot.to}
                    </p>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-2.5 py-1 text-sm font-medium text-green-800">
                      <Icon name="users" className="w-4 h-4" />
                      {slot.totalSeats} seats
                    </span>
                  </div>

                  {slot.tables.length > 0 && (
                    <ul className="flex flex-wrap gap-2" aria-label={`Tables of ${slot.from}–${slot.to}`}>
                      {slot.tables.map((table) => (
                        <li
                          key={table.id}
                          className={`rounded-md border px-2.5 py-1 text-sm ${
                            table.booked >= table.seats
                              ? "border-red-200 bg-red-50 text-red-800"
                              : "border-stone-200 bg-stone-50 text-stone-700"
                          }`}
                        >
                          {table.code} · {Math.min(table.booked, table.seats)}/{table.seats} booked
                        </li>
                      ))}
                    </ul>
                  )}

                  <OccupancyBar booked={occupancy.booked} total={occupancy.total} showLabels />
                </li>
              );
            })}
          </ul>
          <NewSlotLink date={date} />
        </>
      )}
    </div>
  );
}
