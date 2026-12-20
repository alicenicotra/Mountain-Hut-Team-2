import { useState, type FormEvent, type ReactNode } from "react";
import { createStaffBooking } from "../api/bookings-api.ts";
import { createHiker } from "../api/hikers-api.ts";
import ConfirmedReservation, {
  type Confirmed,
} from "./ConfirmedReservation.tsx";
import SlotStep from "./SlotStep.tsx";
import { useAvailability } from "../hooks/useAvailability.ts";
import Icon from "../../shared/components/Icon.tsx";
import { primaryButton, sectionCard as card } from "../../shared/styles.ts";
import { ApiError } from "../../shared/api/client.ts";
import { formatDay, todayString } from "../../shared/utils/date.ts";
import { slotHasStarted } from "../rules/booking-rules.ts";
import type { SlotAvailability } from "../types/availability.ts";
import {
  NO_ACCOUNT,
  NO_QUICK,
  type AccountDetails,
  type HikerMatch,
  type HikerMode,
  type NewHiker,
  type QuickDetails,
} from "../types/hiker.ts";
import HikerStep from "./HikerStep.tsx";
import RequirementsFields from "./RequirementsFields.tsx";
import { MAX_PARTY_SIZE } from "../types/booking.ts";
import { people } from "../../shared/utils/formatting.ts";
import Notice from "../../shared/components/Notice.tsx";

// The backend's message for a hiker that could not be created
function creationError(err: unknown): string {
  if (err instanceof ApiError && err.status === 409) {
    // The backend says which field is taken: the email or the phone number
    return `${err.message}: find the hiker under Existing hiker.`;
  }
  if (err instanceof ApiError && err.status === 400) {
    return "Some details are not valid: check the email and the phone number.";
  }
  return err instanceof Error ? err.message : String(err);
}

// The backend writes its duplicate-booking message for hikers ("You already have…");
// staff book for someone else, so they need it in the third person
function bookingError(err: unknown): string {
  if (
    err instanceof ApiError &&
    err.status === 409 &&
    /already have/i.test(err.message)
  ) {
    return "This hiker already has a booking for this time slot";
  }
  return err instanceof Error ? err.message : String(err);
}

interface NewReservationFormProps {
  // Called after a reservation is confirmed, e.g. to reload a list of reservations
  onCreated?: () => void;
  // The day chosen by the page around the form: then the form has no day bar of its own
  date?: string;
  // A title shown at the top of the form, e.g. the section title of a page
  heading?: ReactNode;
}

// MH-07 / MH-249: the staff flow to reserve a table for a hiker
// ("When and how many", "Who", Reserve), reusable inside a page
export default function NewReservationForm({ onCreated, date: pageDate, heading }: NewReservationFormProps) {
  const [ownDate, setOwnDate] = useState(todayString());
  const date = pageDate ?? ownDate;
  // Kept as text so the field can be empty while typing
  const [partySize, setPartySize] = useState("2");
  const [slotId, setSlotId] = useState<number | null>(null);
  const [mode, setMode] = useState<HikerMode>("existing");
  const [hiker, setHiker] = useState<HikerMatch | null>(null);
  const [account, setAccount] = useState<AccountDetails>(NO_ACCOUNT);
  const [quick, setQuick] = useState<QuickDetails>(NO_QUICK);
  const [hasRequirements, setHasRequirements] = useState(false);
  const [description, setDescription] = useState("");
  // The password of the hiker just created with "New account", until the reservation is done
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(
    null,
  );
  // Changing it loads the availability again, after a booking changed the seats
  const [reload, setReload] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);

  const party = Number(partySize);
  const validParty =
    Number.isInteger(party) && party >= 1 && party <= MAX_PARTY_SIZE;
  const current = useAvailability(date, party, validParty, reload);

  const slots = current?.slots ?? [];
  const bookable = (slot: SlotAvailability) =>
    slot.available && !slotHasStarted(date, slot.from);
  const selectedSlot =
    slots.find((s) => s.slotId === slotId && bookable(s)) ?? null;

  // A slot belongs to one day: another day, chosen here or by the page, needs another slot
  const [slotsDate, setSlotsDate] = useState(date);
  if (slotsDate !== date) {
    setSlotsDate(date);
    setSlotId(null);
    setError(null);
  }

  function changeDate(value: string) {
    setOwnDate(value);
  }

  function changePartySize(value: string) {
    setPartySize(value);
    setError(null);
  }

  function selectSlot(id: number) {
    setSlotId(id);
    setError(null);
  }

  function changeMode(value: HikerMode) {
    setMode(value);
    setError(null);
  }

  function chooseHiker(value: HikerMatch | null) {
    setHiker(value);
    setTemporaryPassword(null);
    setError(null);
  }

  function changeAccount(field: keyof AccountDetails, value: string) {
    setAccount((prev) => ({ ...prev, [field]: value }));
    setError(null);
  }

  function changeQuick(field: keyof QuickDetails, value: string) {
    setQuick((prev) => ({ ...prev, [field]: value }));
    setError(null);
  }

  function startNew() {
    setConfirmed(null);
    setPartySize("2");
    setSlotId(null);
    setHiker(null);
    setAccount(NO_ACCOUNT);
    setQuick(NO_QUICK);
    setHasRequirements(false);
    setDescription("");
    setTemporaryPassword(null);
    setMode("existing");
    setReload((r) => r + 1);
  }

  // What the backend needs to create the hiker, or null while something required is missing
  function newHiker(): NewHiker | null {
    if (mode === "account") {
      const requiredDetails = {
        name: account.name.trim(),
        surname: account.surname.trim(),
        email: account.email.trim(),
        phoneNumber: account.phoneNumber.trim(),
      };
      if (!Object.values(requiredDetails).every(Boolean)) return null;

      const emergencyContact = account.emergencyContact.trim();
      const notes = account.notes.trim();

      return {
        type: "TEMPORARY",
        ...requiredDetails,
        ...(emergencyContact && { emergencyContact }),
        ...(notes && { notes }),
      };
    }
    if (mode === "temporary") {
      const name = quick.name.trim();
      const phoneNumber = quick.phoneNumber.trim();
      if (!name) return null;
      return phoneNumber
        ? { type: "THROWAWAY", name, phoneNumber }
        : { type: "THROWAWAY", name };
    }
    return null;
  }

  const ready = mode === "existing" ? hiker !== null : newHiker() !== null;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedSlot || !ready) return;

    setSubmitting(true);
    setError(null);

    let target = hiker;
    let password = temporaryPassword;
    const details = newHiker();
    if (mode !== "existing" && details) {
      try {
        const created = await createHiker(details);
        target = created;
        password = created.temporaryPassword ?? null;
        // From now on the hiker exists: if the reservation fails, trying again
        // must not create them twice, so they become the chosen hiker
        setHiker(created);
        setTemporaryPassword(password);
        setMode("existing");
        setAccount(NO_ACCOUNT);
        setQuick(NO_QUICK);
      } catch (err) {
        setError(creationError(err));
        setSubmitting(false);
        return;
      }
    }
    if (!target) {
      setSubmitting(false);
      return;
    }

    const requirements = hasRequirements ? description.trim() : "";
    try {
      const booking = await createStaffBooking({
        hikerId: target.id,
        slotId: selectedSlot.slotId,
        partySize: party,
        ...(requirements && { description: requirements }),
      });
      setConfirmed({
        booking,
        date,
        slot: selectedSlot,
        hiker: target,
        temporaryPassword: password,
      });
      onCreated?.();
    } catch (err) {
      setError(bookingError(err));
      // Someone else may have taken the seats in the meantime
      setReload((r) => r + 1);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {confirmed ? (
        <ConfirmedReservation confirmed={confirmed} onNew={startNew} />
      ) : (
        <form onSubmit={handleSubmit} className={`${card} space-y-8`}>
          {heading}
          <SlotStep
            date={date}
            partySize={partySize}
            party={party}
            validParty={validParty}
            current={current}
            selectedSlotId={selectedSlot?.slotId ?? null}
            onDateChange={changeDate}
            showDayBar={pageDate === undefined}
            onPartySizeChange={changePartySize}
            onSelectSlot={selectSlot}
          />

          {selectedSlot && (
            <>
              <HikerStep
                mode={mode}
                hiker={hiker}
                account={account}
                quick={quick}
                temporaryPassword={temporaryPassword}
                onModeChange={changeMode}
                onHikerSelect={chooseHiker}
                onAccountChange={changeAccount}
                onQuickChange={changeQuick}
              />

              <RequirementsFields
                enabled={hasRequirements}
                onToggle={setHasRequirements}
                description={description}
                onDescriptionChange={setDescription}
                textareaId="new-reservation-requirements"
                toggleLabel="The hiker has allergies, intolerances or special requests"
              />

              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-green-200 bg-linear-to-r from-green-50 to-white p-4 animate-fade-up">
                <span className="flex items-center justify-center w-10 h-10 rounded-lg bg-green-100 text-green-800">
                  <Icon name="calendar" className="w-5 h-5" />
                </span>
                <p className="text-base font-medium text-stone-800">
                  {formatDay(date, "short")}, {selectedSlot.from}–
                  {selectedSlot.to} · {people(party)}
                </p>
                <button
                  type="submit"
                  disabled={submitting || !ready}
                  className={`ml-auto ${primaryButton}`}
                >
                  {submitting ? "Reserving…" : "Reserve"}
                </button>
              </div>
            </>
          )}

          {error && (
            <Notice>
              <p>{error}</p>
            </Notice>
          )}
        </form>
      )}
    </>
  );
}
