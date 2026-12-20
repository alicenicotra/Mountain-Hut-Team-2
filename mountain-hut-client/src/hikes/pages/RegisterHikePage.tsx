import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ApiError } from "../../shared/api/client.ts";
import AuthShell from "../../shared/components/AuthShell.tsx";
import Icon, { type IconName } from "../../shared/components/Icon.tsx";
import { registerHike } from "../api/hikes-api.ts";
import RoutePicker from "../components/RoutePicker.tsx";
import StopsField from "../components/StopsField.tsx";
import PartyField from "../components/PartyField.tsx";
import type { Hike } from "../types/hike.ts";
import { toPartyRequest, validateParty, type PartyMemberDraft } from "../utils/hike-party.ts";
import {
  MAX_DESTINATION_LENGTH,
  MAX_ROUTE_LENGTH,
  addHours,
  formatDuration,
  formatHikeRange,
  formatHikeTime,
  localInputToIso,
  nextFullHour,
  validateHikeForm,
} from "../utils/hike-time.ts";
import {
  CUSTOM_ROUTE_ID,
  SUGGESTED_ROUTES,
  type SuggestedRoute,
} from "../utils/suggested-routes.ts";
import Notice from "../../shared/components/Notice.tsx";
import { largePrimaryButton } from "../../shared/styles.ts";

const HOUR_MS = 60 * 60 * 1000;
const RETURN_PRESETS = [3, 5, 8, 12]; // hours after departure

const inputClass =
  "w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-base text-stone-900 shadow-xs placeholder:text-stone-400 transition-colors hover:border-green-600 focus:border-green-600 focus:outline-hidden focus:ring-2 focus:ring-green-600/30";

function SectionLabel({ children, htmlFor, icon }: { children: string; htmlFor?: string; icon: IconName }) {
  const className = "flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-green-700 mb-1.5";
  const content = (
    <>
      <Icon name={icon} className="w-5 h-5" />
      {children}
    </>
  );
  return htmlFor ? (
    <label htmlFor={htmlFor} className={className}>{content}</label>
  ) : (
    <p className={className}>{content}</p>
  );
}

function registerErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.status) {
      case 401: return "Please log in to register a hike.";
      case 403: return "Only hikers can register a hike.";
      case 400: return err.message;
      case 409: return "You already have a hike registered that overlaps this date and time. Choose a different time.";
    }
  }
  return "Something went wrong. Please try again.";
}

export default function RegisterHikePage() {
  const [routeId, setRouteId] = useState<string | null>(null);
  const [destination, setDestination] = useState("");
  const [route, setRoute] = useState("");
  const [points, setPoints] = useState<string[]>([]);
  const [departure, setDeparture] = useState(nextFullHour);
  const [expectedReturn, setExpectedReturn] = useState("");
  const [phone, setPhone] = useState("");
  const [partySize, setPartySize] = useState(1); // 1 = only the hiker
  const [members, setMembers] = useState<PartyMemberDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [registered, setRegistered] = useState<Hike | null>(null);

  const departureMs = Date.parse(departure);
  const returnMs = Date.parse(expectedReturn);
  const hasRange = Number.isFinite(departureMs) && Number.isFinite(returnMs);
  const durationMs = returnMs - departureMs;
  const reversed = hasRange && durationMs <= 0;
  const suggested = SUGGESTED_ROUTES.find((r) => r.id === routeId) ?? null;

  // A suggested route fills in the destination, its stops, the description
  // and, once the departure is known, the expected return. All stay editable.
  function handleRouteSelect(picked: SuggestedRoute | null) {
    setFormError(null);
    if (picked === null) {
      setRouteId(CUSTOM_ROUTE_ID);
      // Keep what the hiker typed, but drop what a suggested route filled in
      if (SUGGESTED_ROUTES.some((r) => r.description === route)) {
        setDestination("");
        setRoute("");
        setPoints([]);
      }
      return;
    }
    setRouteId(picked.id);
    setDestination(picked.destination);
    setRoute(picked.description);
    setPoints(picked.points);
    if (departure) setExpectedReturn(addHours(departure, picked.hours));
  }

  function handleDepartureChange(value: string) {
    setDeparture(value);
    if (suggested && value) setExpectedReturn(addHours(value, suggested.hours));
  }

  function handlePointsChange(next: string[]) {
    setPoints(next);
    setFormError(null);
  }

  function handlePartySizeChange(next: number) {
    setPartySize(next);
    setFormError(null);
  }

  function handleMembersChange(next: PartyMemberDraft[]) {
    setMembers(next);
    setFormError(null);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;

    const problem =
      validateHikeForm({ destination, route, departure, expectedReturn, phone }, Date.now()) ??
      validateParty(partySize, members);
    if (problem) {
      setFormError(problem);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setRegistered(null);
    try {
      const contact = phone.trim();
      const hike = await registerHike({
        departureAt: localInputToIso(departure)!,
        expectedReturnAt: localInputToIso(expectedReturn)!,
        destination: destination.trim(),
        routeDescription: route.trim(),
        ...(points.length > 0 ? { intermediatePoints: points } : {}),
        ...(contact ? { emergencyContactPhone: contact } : {}),
        party: toPartyRequest(partySize, members),
      });
      setRegistered(hike);
      setRouteId(null);
      setDestination("");
      setRoute("");
      setPoints([]);
      setDeparture(nextFullHour());
      setExpectedReturn("");
      setPhone("");
      setPartySize(1);
      setMembers([]);
    } catch (err) {
      setFormError(registerErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      width="5xl"
      badge="Safety"
      title="Register a hike"
      subtitle="Tell the hut where you are going and when you plan to be back."
    >
      <form onSubmit={handleSubmit} onChange={() => setFormError(null)} noValidate className="space-y-5">
        {registered && (
          <div
            role="status"
            className="flex gap-3 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-base text-green-900 animate-pop-in"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mt-0.5 h-5 w-5 shrink-0 text-green-700"
            >
              <path d="M5 13l4 4L19 7" />
            </svg>
            <p>
              <span className="font-semibold">Hike to {registered.destination} registered.</span>{" "}
              The hut expects you back by {formatHikeTime(registered.expectedReturnAt)}.{" "}
              <Link to="/my-hikes" className="font-semibold text-green-700 underline">
                See my hikes
              </Link>
            </p>
          </div>
        )}

        <div>
          <SectionLabel icon="map">Choose a route</SectionLabel>
          <RoutePicker selectedId={routeId} onSelect={handleRouteSelect} />
        </div>

        <div className="grid gap-5 md:grid-cols-2 md:gap-8">
          {/* Left: where */}
          <div className="flex flex-col gap-4 md:border-r md:border-stone-200 md:pr-8">
            <div>
              <SectionLabel htmlFor="destination" icon="pin">Destination</SectionLabel>
              <input
                id="destination"
                maxLength={MAX_DESTINATION_LENGTH}
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="e.g. Summit, lake, bivouac"
                className={inputClass}
              />
            </div>

            <div>
              <SectionLabel htmlFor="routeDescription" icon="map">Route details</SectionLabel>
              <textarea
                id="routeDescription"
                rows={2}
                maxLength={MAX_ROUTE_LENGTH}
                value={route}
                onChange={(e) => setRoute(e.target.value)}
                placeholder="e.g. From the hut to the lake on trail 12, then back along the ridge"
                className={`${inputClass} field-sizing-content min-h-16 resize-none`}
              />
              <div className="mt-1 flex justify-between gap-4 text-sm text-stone-500">
                <span>Add any detours or stops you plan.</span>
                <span>{route.length}/{MAX_ROUTE_LENGTH}</span>
              </div>
            </div>

            <StopsField points={points} onChange={handlePointsChange} inputClass={inputClass} />

            <section aria-label="Party" className="border-t border-stone-200 pt-4">
              <PartyField
                partySize={partySize}
                members={members}
                onPartySizeChange={handlePartySizeChange}
                onMembersChange={handleMembersChange}
                inputClass={inputClass}
              />
            </section>
          </div>

          {/* Right: when, and who to call */}
          <div className="flex flex-col gap-4">
            <div>
              <SectionLabel htmlFor="departureAt" icon="calendar">Departure</SectionLabel>
              <input
                id="departureAt"
                type="datetime-local"
                value={departure}
                onChange={(e) => handleDepartureChange(e.target.value)}
                className={inputClass}
              />
            </div>

            <div>
              <SectionLabel htmlFor="expectedReturnAt" icon="clock">Expected return</SectionLabel>
              <input
                id="expectedReturnAt"
                type="datetime-local"
                value={expectedReturn}
                min={departure || undefined}
                onChange={(e) => setExpectedReturn(e.target.value)}
                aria-invalid={reversed}
                className={`${inputClass} ${reversed ? "border-amber-500" : ""}`}
              />
              <div role="group" aria-label="Back in" className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-base font-medium text-stone-600">Back in</span>
                {RETURN_PRESETS.map((hours) => {
                  const selected = hasRange && durationMs === hours * HOUR_MS;
                  return (
                    <button
                      key={hours}
                      type="button"
                      aria-pressed={selected}
                      disabled={!Number.isFinite(departureMs)}
                      onClick={() => {
                        setExpectedReturn(addHours(departure, hours));
                        setFormError(null);
                      }}
                      className={`rounded-full px-4 py-1.5 text-base font-medium transition-all cursor-pointer active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
                        selected
                          ? "bg-green-600 text-white shadow-sm"
                          : "border border-stone-300 bg-white text-stone-700 hover:border-green-600 hover:text-green-700"
                      }`}
                    >
                      {hours} h
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <SectionLabel htmlFor="emergencyContactPhone" icon="phone">Emergency contact (optional)</SectionLabel>
              <input
                id="emergencyContactPhone"
                type="tel"
                inputMode="tel"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+39 333 123 4567"
                className={inputClass}
              />
              <p className="mt-1 text-sm text-stone-500">
                Someone the hut can call if you can't be reached.
              </p>
            </div>

            <div className="mt-auto space-y-2.5">
              {hasRange && !reversed && (
                <p key={`${departure}|${expectedReturn}`} className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-4 py-2 text-base text-green-900 animate-fade-up">
                  <Icon name="clock" className="w-5 h-5 text-green-700" />
                  {formatHikeRange(departure, expectedReturn)} · out for {formatDuration(durationMs)}
                </p>
              )}

              {reversed && (
                <Notice tone="warning">
                  The expected return must be after the departure.
                </Notice>
              )}

              {formError && (
                <Notice>
                  {formError}
                </Notice>
              )}

              <button type="submit" disabled={submitting} className={largePrimaryButton}>
                <Icon name="shield" className="w-5 h-5" />
                {submitting ? "Registering…" : "Register hike"}
              </button>

              <p className="flex items-center justify-center gap-1.5 text-center text-sm text-stone-500">
                <Icon name="lock" className="w-4 h-4" />
                Only hut staff can see your route and contact details.
              </p>
            </div>
          </div>
        </div>
      </form>
    </AuthShell>
  );
}