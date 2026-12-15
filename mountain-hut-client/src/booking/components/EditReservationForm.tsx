import { useState } from "react";
import { updateStaffBooking } from "../api/bookings-api.ts";
import {
  MAX_PARTY_SIZE,
  type StaffBooking,
  type UpdateStaffBookingRequest,
} from "../types/booking.ts";
import RequirementsFields from "./RequirementsFields.tsx";
import { ApiError } from "../../shared/api/client.ts";
import Icon from "../../shared/components/Icon.tsx";
import Notice from "../../shared/components/Notice.tsx";
import { inputBase, primaryButton, secondaryButton } from "../../shared/styles.ts";

const fieldLabel = "mb-1.5 block text-base font-medium text-stone-700";

function saveErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.status) {
      case 401:
        return "Your session has ended. Please log in again.";
      case 404:
        return "This reservation no longer exists. Please reload the list.";
      case 409:
        return err.message; // not placed any more, or not enough seats
      case 400:
        return "Some details are invalid. Please check the changes.";
    }
  }
  return "Something went wrong. Please try again.";
}

interface EditReservationFormProps {
  booking: StaffBooking;
  onCancel: () => void;
  onSaved: (updated: StaffBooking) => void;
}

// MH-249 / MH-240: staff change the party size and the allergies and notes
// of a placed reservation. The tables are allocated again by the backend
export default function EditReservationForm({ booking, onCancel, onSaved }: EditReservationFormProps) {
  const id = booking.bookingId;

  const [partySize, setPartySize] = useState(booking.partySize);
  const [description, setDescription] = useState(booking.description ?? "");
  const [hasRequirements, setHasRequirements] = useState(Boolean(booking.description));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (!Number.isInteger(partySize) || partySize < 1 || partySize > MAX_PARTY_SIZE) {
      return setError(`Party size must be between 1 and ${MAX_PARTY_SIZE}.`);
    }

    // send only what actually changed
    const changes: UpdateStaffBookingRequest = {};
    if (partySize !== booking.partySize) changes.partySize = partySize;
    const nextDescription = (hasRequirements && description.trim()) || null;
    if (nextDescription !== (booking.description?.trim() || null)) changes.description = nextDescription;
    if (Object.keys(changes).length === 0) return setError("You haven't changed anything yet.");

    setError(null);
    setSaving(true);
    try {
      onSaved(await updateStaffBooking(id, changes));
    } catch (err) {
      setError(saveErrorMessage(err));
      setSaving(false);
    }
  }

  return (
    <div
      role="group"
      aria-label={`Edit reservation #${id}`}
      className="mt-2 space-y-4 rounded-xl border border-green-100 bg-green-50/40 p-4 animate-fade-up"
    >
      <p className="flex items-center gap-2 text-base font-semibold text-stone-900">
        <Icon name="pencil" className="h-5 w-5 text-green-700" />
        Edit this reservation
      </p>

      <div>
        <label htmlFor={`edit-party-${id}`} className={fieldLabel}>
          People
        </label>
        <input
          id={`edit-party-${id}`}
          type="number"
          min={1}
          max={MAX_PARTY_SIZE}
          value={partySize === 0 ? "" : partySize}
          onChange={(e) => {
            setPartySize(Number(e.target.value));
            setError(null);
          }}
          className={`${inputBase} w-24`}
        />
      </div>

      <RequirementsFields
        enabled={hasRequirements}
        onToggle={(enabled) => {
          setHasRequirements(enabled);
          setError(null);
        }}
        description={description}
        onDescriptionChange={(value) => {
          setDescription(value);
          setError(null);
        }}
        textareaId={`edit-requirements-${id}`}
        toggleLabel="The hiker has allergies, intolerances or special requests"
        autoGrow
      />

      {error && <Notice>{error}</Notice>}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button type="button" onClick={onCancel} className={secondaryButton}>
          Cancel
        </button>
        <button type="button" onClick={handleSave} disabled={saving} className={primaryButton}>
          <Icon name="check" className="h-5 w-5" />
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}
