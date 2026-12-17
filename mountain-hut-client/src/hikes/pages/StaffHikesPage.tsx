import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { getRegisteredHikes } from "../api/hikes-api.ts";
import { useHikeParties, type MembersByHike } from "../hooks/useHikeParties.ts";
import type { PartyMember, StaffHike } from "../types/hike.ts";
import { formatHikeTime } from "../utils/hike-time.ts";
import { namedCompanionsLabel, partySizeLabel } from "../utils/hike-party.ts";
import PageHeader from "../../shared/components/PageHeader.tsx";
import SectionTitle from "../../shared/components/SectionTitle.tsx";
import Icon from "../../shared/components/Icon.tsx";
import { primaryButton, sectionCard as card, emptyNote } from "../../shared/styles.ts";
import Spinner from "../../shared/components/Spinner.tsx";

// MH-21 is about who is on the mountain now; upcoming and past hikes are extra context
type Group = "active" | "upcoming" | "past";

interface LoadedStaffHikes {
  groups: Record<Group, StaffHike[]>;
  updatedAt: string;
  overdueHours: Map<number, number>; // hike id -> whole hours past the expected return
}

function emptyGroups(): Record<Group, StaffHike[]> {
  return { active: [], upcoming: [], past: [] };
}

const time = (iso: string) => Date.parse(iso);

// Same rule as GET /hikes?status=active: started and not completed, even if overdue
function groupOf(hike: StaffHike, now: number): Group {
  if (hike.completedAt) return "past";
  if (time(hike.departureAt) <= now) return "active";
  return "upcoming";
}

function sortGroups(groups: Record<Group, StaffHike[]>) {
  groups.active.sort((a, b) => time(a.expectedReturnAt) - time(b.expectedReturnAt));
  groups.upcoming.sort((a, b) => time(a.departureAt) - time(b.departureAt));
  groups.past.sort(
    (a, b) => time(b.completedAt ?? b.departureAt) - time(a.completedAt ?? a.departureAt),
  );
}

const HOUR = 60 * 60 * 1000;
// MH-24: a hiker who has not confirmed the arrival 2 hours after the expected return is missing
const OVERDUE_AFTER_HOURS = 2;

// Whole hours past the expected return, or null if the hike is not overdue (MH-205).
// Only for hikes on the mountain now: completed hikes are never overdue
function overdueHoursOf(hike: StaffHike, now: number): number | null {
  const hours = Math.floor((now - time(hike.expectedReturnAt)) / HOUR);
  return hours >= OVERDUE_AFTER_HOURS ? hours : null;
}

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

// The party size counts the hiker. Same wording as My Hikes, "Hiker alone" for staff.
function partyLabel(partySize: number, members?: PartyMember[]): string {
  const size = partySizeLabel(partySize, "Hiker alone");
  if (partySize <= 1 || !members) return size;
  return `${size} · ${namedCompanionsLabel(partySize, members.length)}`;
}

function StaffHikeCard({
  hike,
  group,
  overdueHours,
  members,
}: {
  hike: StaffHike;
  group: Group;
  overdueHours?: number;
  members?: PartyMember[];
}) {
  return (
    <li
      className={`rounded-xl border px-4 py-3 ${
        overdueHours !== undefined
          ? "border-red-300 bg-red-50 shadow-sm"
          : group === "past"
            ? "border-stone-200 bg-stone-50"
            : "border-stone-200 bg-white shadow-sm"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-semibold text-stone-900">
          {hike.hiker.name} {hike.hiker.surname}
        </p>
        {/* MH-205: same rule as the overdue alerts, 2 hours past the expected return */}
        {overdueHours !== undefined && (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-0.5 text-sm font-semibold text-white">
            <Icon name="warning" className="w-4 h-4" />
            Overdue · {overdueHours}h
          </span>
        )}
      </div>
      <p className="text-base font-medium text-green-800">→ {hike.destination}</p>

      <dl className="mt-2 space-y-1 text-sm">
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-stone-500">{group === "upcoming" ? "Leaves" : "Left"}</dt>
          <dd className="text-stone-800">{formatHikeTime(hike.departureAt)}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-stone-500">Expected back</dt>
          <dd className="font-semibold text-stone-900">{formatHikeTime(hike.expectedReturnAt)}</dd>
        </div>
        {hike.completedAt && (
          <div className="flex gap-2">
            <dt className="w-28 shrink-0 text-stone-500">Back</dt>
            <dd className="text-stone-800">{formatHikeTime(hike.completedAt)}</dd>
          </div>
        )}
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-stone-500">Route</dt>
          <dd className="whitespace-pre-line text-stone-800">{hike.routeDescription}</dd>
        </div>
        {(hike.intermediatePoints ?? []).length > 0 && (
          <div className="flex gap-2">
            <dt className="w-28 shrink-0 text-stone-500">Passage points</dt>
            <dd className="text-stone-800">{hike.intermediatePoints.join(" → ")}</dd>
          </div>
        )}
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-stone-500">Party</dt>
          <dd className="font-semibold text-stone-900">{partyLabel(hike.partySize, members)}</dd>
        </div>
      </dl>

      {members && members.length > 0 && (
        <ul aria-label="Party members" className="mt-2 space-y-1 text-sm sm:ml-30">
          {members.map((member) => (
            <li key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="inline-flex items-center gap-1.5 text-stone-800">
                <Icon name="user" className="w-4 h-4 text-stone-400" />
                {member.surname ? `${member.name} ${member.surname}` : member.name}
              </span>
              {member.phoneNumber && (
                <a
                  href={telHref(member.phoneNumber)}
                  className="font-medium text-green-700 hover:underline"
                >
                  {member.phoneNumber}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-stone-200 pt-2 text-sm">
        {hike.hiker.phoneNumber ? (
          <a
            href={telHref(hike.hiker.phoneNumber)}
            className="font-medium text-green-700 hover:underline"
          >
            Hiker: {hike.hiker.phoneNumber}
          </a>
        ) : (
          <span className="text-stone-400">No hiker phone</span>
        )}
        {hike.emergencyContactPhone && (
          <a
            href={telHref(hike.emergencyContactPhone)}
            className="font-medium text-green-700 hover:underline"
          >
            Emergency contact: {hike.emergencyContactPhone}
          </a>
        )}
        {/* MH-260: the full details to pass to rescue services */}
        <Link
          to={`/employee/hikes/${hike.id}/emergency`}
          aria-label={`Emergency details for ${hike.hiker.name} ${hike.hiker.surname}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-700 shadow-xs transition-colors hover:border-red-400 hover:bg-red-50 sm:ml-auto"
        >
          <Icon name="shield" className="w-4 h-4" />
          Emergency details
        </Link>
      </div>
    </li>
  );
}

// A list that scrolls inside its card, or a dashed box when it is empty
function HikeList({
  hikes,
  group,
  label,
  empty,
  maxHeight,
  overdueHours,
  members,
}: {
  hikes: StaffHike[];
  group: Group;
  label: string;
  empty: string;
  maxHeight: string;
  overdueHours?: Map<number, number>;
  members: MembersByHike;
}) {
  if (hikes.length === 0) {
    return (
      <p className={emptyNote}>
        {empty}
      </p>
    );
  }
  return (
    <ul aria-label={label} className={`space-y-2 overflow-y-auto pr-1 ${maxHeight}`}>
      {hikes.map((hike) => (
        <StaffHikeCard
          key={hike.id}
          hike={hike}
          group={group}
          overdueHours={overdueHours?.get(hike.id)}
          members={members[hike.id]}
        />
      ))}
    </ul>
  );
}

export default function StaffHikesPage() {
  const [loaded, setLoaded] = useState<LoadedStaffHikes | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    getRegisteredHikes()
      .then((list) => {
        if (!active) return;
        const now = Date.now();
        const groups = emptyGroups();
        for (const hike of list) groups[groupOf(hike, now)].push(hike);
        sortGroups(groups);
        const overdueHours = new Map<number, number>();
        for (const hike of groups.active) {
          const hours = overdueHoursOf(hike, now);
          if (hours !== null) overdueHours.set(hike.id, hours);
        }
        setLoaded({ groups, updatedAt: clock(now), overdueHours });
        setLoadError(null);
      })
      .catch((err: Error) => {
        if (active) setLoadError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  function refresh() {
    setLoading(true);
    setReload((value) => value + 1);
  }

  const groups = loaded?.groups;

  // MH-222: the members of hikes that are out or still to come (past parties are
  // not needed). A new load asks again, so Refresh also refreshes the parties.
  const partyHikes = useMemo(
    () => (groups ? [...groups.active, ...groups.upcoming] : []),
    [groups],
  );
  const members = useHikeParties(partyHikes, loaded);

  return (
    <div className="relative left-1/2 w-[min(80rem,calc(100vw-2rem))] -translate-x-1/2 space-y-6">
      <PageHeader
        icon="map"
        eyebrow="Staff · Hikes"
        title="Active hikes"
        subtitle="Who is out on the mountain right now, and when they are expected back."
      />

      {loading && !groups ? (
        <p role="status" className={`${card} flex items-center gap-3 text-stone-500`}>
          <Spinner />
          Loading hikes…
        </p>
      ) : loadError ? (
        <div role="alert" className={`${card} space-y-3`}>
          <p className="flex items-center gap-2 text-red-700">
            <Icon name="warning" className="w-5 h-5" />
            Could not load the hikes: {loadError}
          </p>
          <button type="button" onClick={refresh} className={primaryButton}>
            <Icon name="repeat" className="w-5 h-5" />
            Retry
          </button>
        </div>
      ) : groups ? (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
          {/* Right on wide screens, first on phones: this is MH-21 */}
          <section aria-label="On a hike now" className={`${card} space-y-4 lg:order-2`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <SectionTitle
                icon="clock"
                title={`On a hike now (${groups.active.length})`}
                hint="Back soonest first"
              />
              <div className="flex items-center gap-3">
                <span className="text-sm text-stone-400">Updated {loaded?.updatedAt}</span>
                <button
                  type="button"
                  onClick={refresh}
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-xl border border-green-600 bg-white px-4 py-2 text-sm font-semibold text-green-700 transition-colors hover:bg-green-50 disabled:opacity-50 cursor-pointer"
                >
                  <Icon name="repeat" className="w-4 h-4" />
                  Refresh
                </button>
              </div>
            </div>
            <HikeList
              hikes={groups.active}
              group="active"
              label="Hikers on a hike now"
              empty="Nobody is out on a hike right now"
              maxHeight="max-h-[70vh]"
              overdueHours={loaded?.overdueHours}
              members={members}
            />
          </section>

          <aside className={`${card} space-y-6 lg:order-1 lg:sticky lg:top-20`} aria-label="Other hikes">
            <section aria-label="Upcoming" className="space-y-4">
              <SectionTitle
                icon="calendar"
                title={`Upcoming (${groups.upcoming.length})`}
                hint="Leaving soonest first"
              />
              <HikeList
                hikes={groups.upcoming}
                group="upcoming"
                label="Upcoming hikes"
                empty="No upcoming hikes"
                maxHeight="max-h-[30vh]"
                members={members}
              />
            </section>
            <div className="border-t border-stone-200" />
            <section aria-label="Past" className="space-y-4">
              <SectionTitle icon="archive" title={`Past (${groups.past.length})`} hint="Most recently back first" />
              <HikeList
                hikes={groups.past}
                group="past"
                label="Past hikes"
                empty="No past hikes"
                maxHeight="max-h-[30vh]"
                members={members}
              />
            </section>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
