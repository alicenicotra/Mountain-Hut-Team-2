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
      <dt className="w-40 shrink-0 text-stone-500 print:text-black">{label}</dt>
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

// A group inside a card: a small heading over its facts, a line between groups
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2 border-t border-stone-200 pt-4 first-of-type:border-t-0 first-of-type:pt-0 print:border-black print:pt-2">
      <h3 className="text-sm font-semibold uppercase tracking-wider text-green-800 print:text-black">{title}</h3>
      {children}
    </section>
  );
}

// Two cards side by side: who to call, and where and when
function Details({ details }: { details: EmergencyDetails }) {
  const { overdue } = details;
  return (
    <div className="grid items-start gap-6 md:grid-cols-[2fr_3fr] print:grid-cols-[2fr_3fr] print:gap-3">
      <div className={`${card} space-y-4 print:space-y-2`}>
        <SectionTitle icon="users" title="People" hint="Who is out, and who to call" />

        <Group title="Hiker">
          <Facts>
            <Fact label="Name">{fullName(details.hiker)}</Fact>
            <Fact label="Phone">
              <Phone phone={details.hiker.phoneNumber} />
            </Fact>
          </Facts>
        </Group>

        <Group title="Emergency contact">
          <Facts>
            <Fact label="Phone">
              <Phone phone={details.emergencyContactPhone} />
            </Fact>
          </Facts>
        </Group>

        <Group title="Party">
          <Facts>
            <Fact label="Party size">{`${details.partySize} (hiker included)`}</Fact>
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
        </Group>
      </div>

      <div className={`${card} space-y-4 print:space-y-2`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionTitle icon="map" title="Hike & times" hint="Where they went, and when" />
          <StatusBadge details={details} />
        </div>

        <Group title="Hike">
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
        </Group>

        <Group title="Times">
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
        </Group>
      </div>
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

      {/* One slim row: the way back and the status on the left, the actions on the right */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm animate-fade-up print:hidden">
        <Link to="/employee/hikes" className="inline-flex items-center gap-1 font-medium text-green-700 hover:underline">
          ← Active hikes
        </Link>
        {details && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={copyDetails} className={secondaryButton}>
              <Icon name={copy === "copied" ? "check" : "copy"} className="w-5 h-5" />
              {copy === "copied" ? "Copied" : "Copy details"}
            </button>
            <button type="button" onClick={() => window.print()} className={primaryButton}>
              <Icon name="book" className="w-5 h-5" />
              Print
            </button>
          </div>
        )}
        {/* Read aloud; on screen the button says "Copied". Only a failure takes a line */}
        <p role="status" className={copy === "failed" ? "w-full text-base text-red-700" : "sr-only"}>
          {copy === "copied" && "Copied. You can paste the details into a message."}
          {copy === "failed" && "Could not copy. Select the text and copy it by hand."}
        </p>
      </div>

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
          {/* Only on paper; the status is printed in the Hike & times card */}
          <h1 className="hidden print:block text-2xl font-bold">
            Emergency details – Hike #{details.id} · {fullName(details.hiker)}
          </h1>

          <Details details={details} />
        </>
      )}
    </div>
  );
}
