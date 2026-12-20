import EditReservationForm from "./EditReservationForm.tsx";
import Icon from "../../shared/components/Icon.tsx";
import { secondaryButton } from "../../shared/styles.ts";
import { formatDay } from "../../shared/utils/date.ts";
import { slotHasStarted } from "../rules/booking-rules.ts";
import { people, seats } from "../../shared/utils/formatting.ts";
import type { StaffBooking } from "../types/booking.ts";

const STATUS: Record<StaffBooking["status"], { label: string; className: string }> = {
  PLACED: { label: "Booked", className: "border-green-200 bg-green-50 text-green-800" },
  FULFILLED: { label: "Completed", className: "border-stone-200 bg-stone-100 text-stone-700" },
  CANCELED: { label: "Canceled", className: "border-red-200 bg-red-50 text-red-700" },
};

function hikerName({ name, surname }: StaffBooking["hiker"]): string {
  return surname ? `${name} ${surname}` : name;
}

function tablesText(tables: StaffBooking["tables"]): string {
  if (tables.length === 0) return "No tables";
  return tables.map((table) => `${table.code} · ${seats(table.seats)}`).join(", ");
}

interface StaffReservationListProps {
  bookings: StaffBooking[];
  // the reservation whose edit form is open, at most one at a time
  editingId: number | null;
  onEdit: (bookingId: number) => void;
  onCancelEdit: () => void;
  onSaved: (updated: StaffBooking) => void;
  // story MH-15: only the warden cancels, so without this there is no Cancel button
  onCancelReservation?: (booking: StaffBooking) => void;
  // the reservation being canceled right now: until it ends, no other one can be canceled
  cancelingId?: number | null;
}

// MH-249: the staff list of reservations, one row per booking
export default function StaffReservationList({
  bookings,
  editingId,
  onEdit,
  onCancelEdit,
  onSaved,
  onCancelReservation,
  cancelingId = null,
}: StaffReservationListProps) {
  return (
    <ul aria-label="Reservations" className="space-y-3">
      {bookings.map((booking) => {
        const canceled = booking.status === "CANCELED";
        const status = STATUS[booking.status];
        const editing = editingId === booking.bookingId;
        // only placed reservations can change (MH-240)
        const editable = booking.status === "PLACED";
        // story MH-15: no late change, so a reservation is canceled only before its slot starts
        const cancelable =
          onCancelReservation !== undefined && editable && !slotHasStarted(booking.date, booking.slot.from);
        const canceling = cancelingId === booking.bookingId;
        return (
          <li
            key={booking.bookingId}
            aria-label={`Reservation #${booking.bookingId}`}
            className={`rounded-xl border p-4 space-y-2 ${
              canceled ? "border-stone-200 bg-stone-50 text-stone-500" : "border-stone-200 bg-white text-stone-800"
            }`}
          >
            <div className="flex items-start gap-4">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-base font-semibold text-stone-500">#{booking.bookingId}</span>
                  <span className={`text-lg font-semibold ${canceled ? "text-stone-500" : "text-stone-900"}`}>
                    {hikerName(booking.hiker)}
                  </span>
                </div>

                <p className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-base ${canceled ? "line-through" : ""}`}>
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name="calendar" className="w-4 h-4 text-stone-400" />
                    {formatDay(booking.date, "short")}, {booking.slot.from}–{booking.slot.to}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name="users" className="w-4 h-4 text-stone-400" />
                    {people(booking.partySize)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name="tables" className="w-4 h-4 text-stone-400" />
                    {tablesText(booking.tables)}
                  </span>
                </p>

                {(booking.description || booking.allergens.length > 0) && (
                  <div className="flex flex-wrap items-center gap-2 text-base">
                    {booking.description && <p className="text-stone-700">{booking.description}</p>}
                    {booking.allergens.length > 0 && (
                      <ul aria-label="Allergens" className="flex flex-wrap gap-1.5">
                        {booking.allergens.map((allergen) => (
                          <li
                            key={allergen.id}
                            className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-sm font-medium text-amber-800"
                          >
                            {allergen.name}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {/* Status, and under it the actions of the row: more buttons can sit next to Edit */}
              <div className="flex shrink-0 flex-col items-end gap-2">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-semibold ${status.className}`}
                >
                  {status.label}
                </span>
                <div className="flex flex-col items-stretch gap-2">
                  {editable && !editing && (
                    <button
                      type="button"
                      onClick={() => onEdit(booking.bookingId)}
                      aria-label={`Edit reservation #${booking.bookingId}`}
                      className={`${secondaryButton} px-3 py-1`}
                    >
                      <Icon name="pencil" className="h-4 w-4" />
                      Edit
                    </button>
                  )}
                  {cancelable && !editing && (
                    <button
                      type="button"
                      onClick={() => onCancelReservation?.(booking)}
                      disabled={cancelingId !== null}
                      aria-label={`Cancel reservation #${booking.bookingId}`}
                      className={`${secondaryButton} border-red-600 px-3 py-1 text-red-700 hover:bg-red-50`}
                    >
                      <Icon name="trash" className="h-4 w-4" />
                      {canceling ? "Canceling…" : "Cancel"}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {editing && <EditReservationForm booking={booking} onCancel={onCancelEdit} onSaved={onSaved} />}
          </li>
        );
      })}
    </ul>
  );
}
