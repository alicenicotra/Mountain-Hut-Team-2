import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { getHikeEmergencyDetails } from "../api/hikes-api.ts";
import type { EmergencyDetails } from "../types/hike.ts";
import {
  emergencyDetailsText,
  emergencyStatus,
  formatEmergencyTime,
  fullName,
} from "../utils/emergency-text.ts";
import { ApiError } from "../../shared/api/client.ts";
import PageHeader from "../../shared/components/PageHeader.tsx";
import SectionTitle from "../../shared/components/SectionTitle.tsx";
import Icon from "../../shared/components/Icon.tsx";
import Spinner from "../../shared/components/Spinner.tsx";
import { primaryButton, secondaryButton, sectionCard } from "../../shared/styles.ts";

// Printed black on white, without shadows, and never cut in two
const card = `${sectionCard} print:animate-none print:shadow-none print:border-black print:p-3 print:break-inside-avoid`;

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "not-found" }
  | { state: "loaded"; details: EmergencyDetails };

type CopyState = "idle" | "copied" | "failed";

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

function Phone({ phone }: { phone: string | null }) {
  if (!phone) return <span className="text-stone-500 print:text-black">Not provided</span>;
  return (
    <a href={telHref(phone)} className="font-semibold text-green-700 underline print:text-black print:no-underline">
      {phone}
    </a>
  );
}

// A label and its value, one fact per row
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="w-44 shrink-0 text-stone-500 print:text-black">{label}</dt>
      <dd className="min-w-0 text-stone-900">{children}</dd>
    </div>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="space-y-2 text-base">{children}</dl>;
}

function StatusBadge({ details }: { details: EmergencyDetails }) {
  const overdue = details.overdue.isOverdue && !details.completedAt;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-base font-semibold print:border print:border-black print:bg-white print:text-black ${
        overdue ? "bg-red-600 text-white" : details.completedAt ? "bg-stone-200 text-stone-800" : "bg-green-100 text-green-800"
      }`}
    >
      <Icon name={overdue ? "warning" : details.completedAt ? "check" : "clock"} className="w-5 h-5" />
      {emergencyStatus(details)}
    </span>
  );
}

function Details({ details }: { details: EmergencyDetails }) {
  const { overdue } = details;
  return (
    <div className="grid gap-6 md:grid-cols-2 print:grid-cols-2 print:gap-3">
      <section aria-label="Hiker" className={`${card} space-y-4`}>
        <SectionTitle icon="user" title="Hiker" />
        <Facts>
          <Fact label="Name">{fullName(details.hiker)}</Fact>
          <Fact label="Phone">
            <Phone phone={details.hiker.phoneNumber} />
          </Fact>
        </Facts>
      </section>

      <section aria-label="Emergency contact" className={`${card} space-y-4`}>
        <SectionTitle icon="phone" title="Emergency contact" />
        <Facts>
          <Fact label="Phone">
            <Phone phone={details.emergencyContactPhone} />
          </Fact>
        </Facts>
      </section>

      <section aria-label="Party" className={`${card} space-y-4`}>
        <SectionTitle icon="users" title="Party" hint="The hiker included" />
        <Facts>
          <Fact label="Party size">{details.partySize}</Fact>
        </Facts>
        {details.partyMembers.length > 0 ? (
          <ul aria-label="Party members" className="space-y-2 text-base">
            {details.partyMembers.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="inline-flex items-center gap-1.5 text-stone-900">
                  <Icon name="user" className="w-4 h-4 text-stone-400 print:hidden" />
                  {fullName(member)}
                </span>
                <Phone phone={member.phoneNumber} />
              </li>
            ))}
          </ul>
        ) : (
          details.partySize > 1 && <p className="text-stone-500 print:text-black">No companions named</p>
        )}
      </section>

      <section aria-label="Times" className={`${card} space-y-4`}>
        <SectionTitle icon="clock" title="Times" />
        <Facts>
          <Fact label="Departure">{formatEmergencyTime(details.departureAt)}</Fact>
          <Fact label="Expected return">
            <span className="font-semibold">{formatEmergencyTime(details.expectedReturnAt)}</span>
          </Fact>
          {overdue.isOverdue && overdue.hoursOverdue !== null && (
            <Fact label="Overdue by">
              <span className="font-semibold text-red-700 print:text-black">
                {overdue.hoursOverdue} {overdue.hoursOverdue === 1 ? "hour" : "hours"}
              </span>
            </Fact>
          )}
          <Fact label="Returned">
            {details.completedAt ? formatEmergencyTime(details.completedAt) : "Not yet"}
          </Fact>
          {overdue.alertCount > 0 && (
            <Fact label="Overdue alerts sent">
              {overdue.alertCount}
              {overdue.latestNotifiedAt && ` (latest ${formatEmergencyTime(overdue.latestNotifiedAt)})`}
            </Fact>
          )}
        </Facts>
      </section>

      <section aria-label="Hike" className={`${card} space-y-4 md:col-span-2 print:col-span-2`}>
        <SectionTitle icon="map" title="Hike" />
        <Facts>
          <Fact label="Destination">
            <span className="font-semibold">{details.destination}</span>
          </Fact>
          <Fact label="Route">
            <span className="whitespace-pre-line">{details.routeDescription}</span>
          </Fact>
          <Fact label="Passage points">
            {details.intermediatePoints.length > 0 ? details.intermediatePoints.join(" → ") : "None"}
          </Fact>
        </Facts>
      </section>
    </div>
  );
}

/** MH-260 (MH-25): everything about one hike that rescue services need, for staff only */
export default function EmergencyDetailsPage() {
  const { id } = useParams();
  const hikeId = Number(id);
  const validId = Number.isInteger(hikeId) && hikeId > 0;

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [reload, setReload] = useState(0);
  const [copy, setCopy] = useState<CopyState>("idle");

  useEffect(() => {
    if (!validId) return;
    let active = true;
    getHikeEmergencyDetails(hikeId)
      .then((details) => {
        if (active) setLoad({ state: "loaded", details });
      })
      .catch((err: Error) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) setLoad({ state: "not-found" });
        else setLoad({ state: "error", message: err.message });
      });
    return () => {
      active = false;
    };
  }, [hikeId, validId, reload]);

  function retry() {
    setLoad({ state: "loading" });
    setReload((value) => value + 1);
  }

  const current: Load = validId ? load : { state: "not-found" };
  const details = current.state === "loaded" ? current.details : null;

  async function copyDetails() {
    if (!details) return;
    try {
      await navigator.clipboard.writeText(emergencyDetailsText(details));
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <div className="space-y-6 print:space-y-3 print:text-black">
      <div className="print:hidden">
        <PageHeader
          icon="shield"
          eyebrow="Staff · Hikes · Emergency"
          title={details ? `Emergency details · ${fullName(details.hiker)}` : "Emergency details"}
          subtitle="Everything rescue services need about this hike."
        />
      </div>

      <Link
        to="/employee/hikes"
        className="inline-flex items-center gap-1 font-medium text-green-700 hover:underline print:hidden"
      >
        ← Back to Active hikes
      </Link>

      {current.state === "loading" && (
        <p role="status" className={`${card} flex items-center gap-3 text-stone-500`}>
          <Spinner />
          Loading emergency details…
        </p>
      )}

      {current.state === "error" && (
        <div role="alert" className={`${card} space-y-3`}>
          <p className="flex items-center gap-2 text-red-700">
            <Icon name="warning" className="w-5 h-5" />
            Could not load the emergency details: {current.message}
          </p>
          <button type="button" onClick={retry} className={primaryButton}>
            <Icon name="repeat" className="w-5 h-5" />
            Retry
          </button>
        </div>
      )}

      {current.state === "not-found" && (
        <div role="alert" className={`${card} space-y-3`}>
          <p className="flex items-center gap-2 font-semibold text-stone-900">
            <Icon name="info" className="w-5 h-5" />
            Hike not found
          </p>
          <p className="text-stone-600">This hike does not exist. Check the link, or open it again from Active hikes.</p>
        </div>
      )}

      {details && (
        <>
          {/* Only on paper: the photo header is not printed */}
          <h1 className="hidden print:block text-2xl font-bold">
            Emergency details – Hike #{details.id} · {fullName(details.hiker)}
          </h1>

          <div className={`${card} flex flex-wrap items-center justify-between gap-3`}>
            <StatusBadge details={details} />
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <button type="button" onClick={copyDetails} className={secondaryButton}>
                <Icon name="copy" className="w-5 h-5" />
                Copy details
              </button>
              <button type="button" onClick={() => window.print()} className={primaryButton}>
                <Icon name="book" className="w-5 h-5" />
                Print
              </button>
            </div>
            {copy !== "idle" && (
              <p role="status" className={`w-full text-base print:hidden ${copy === "copied" ? "text-green-700" : "text-red-700"}`}>
                {copy === "copied"
                  ? "Copied. You can paste the details into a message."
                  : "Could not copy. Select the text on the page and copy it by hand."}
              </p>
            )}
          </div>

          <Details details={details} />
        </>
      )}
    </div>
  );
}
