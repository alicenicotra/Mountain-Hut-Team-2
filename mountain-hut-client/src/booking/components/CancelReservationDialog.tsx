import { useId, useState } from "react";
import ConfirmDialog from "../../shared/components/ConfirmDialog.tsx";
import { inputBase } from "../../shared/styles.ts";
import { formatDay } from "../../shared/utils/date.ts";
import { people } from "../../shared/utils/formatting.ts";
import { CANCEL_REASON_MAX_LENGTH, type StaffBooking } from "../types/booking.ts";

interface CancelReservationDialogProps {
  // the reservation to cancel; null keeps the dialog closed
  booking: StaffBooking | null;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

// Story MH-15: the warden confirms the cancellation and can write a reason for the hiker.
// Give it a new key for each reservation, so the reason starts empty every time
export default function CancelReservationDialog({ booking, onConfirm, onCancel }: CancelReservationDialogProps) {
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const hintId = useId();

  return (
    <ConfirmDialog
      open={booking !== null}
      icon="trash"
      title={booking ? `Cancel reservation #${booking.bookingId}?` : ""}
      message={
        booking && (
          <>
            {[booking.hiker.name, booking.hiker.surname].filter(Boolean).join(" ")},{" "}
            {formatDay(booking.date, "short")}, {booking.slot.from}–{booking.slot.to} · {people(booking.partySize)}.
            <br />
            The seats become free and the hiker is notified. This cannot be undone.
          </>
        )
      }
      confirmLabel="Yes, cancel reservation"
      cancelLabel="Keep reservation"
      onConfirm={() => onConfirm(reason)}
      onCancel={onCancel}
    >
      <label htmlFor={reasonId} className="block text-sm font-medium text-stone-700">
        Reason for the hiker (optional)
      </label>
      <textarea
        id={reasonId}
        rows={3}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={CANCEL_REASON_MAX_LENGTH}
        placeholder="e.g. The hut must close because of a storm"
        aria-describedby={hintId}
        className={`${inputBase} mt-1 w-full resize-none`}
      />
      <p id={hintId} className="mt-1 flex justify-between gap-2 text-xs text-stone-500">
        <span>Sent to the hiker with the cancellation.</span>
        <span>
          {reason.length}/{CANCEL_REASON_MAX_LENGTH}
        </span>
      </p>
    </ConfirmDialog>
  );
}
