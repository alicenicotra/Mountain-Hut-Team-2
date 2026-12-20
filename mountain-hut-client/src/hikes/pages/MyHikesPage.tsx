import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import AuthShell from "../../shared/components/AuthShell.tsx";
import ConfirmDialog from "../../shared/components/ConfirmDialog.tsx";
import Icon, { type IconName } from "../../shared/components/Icon.tsx";
import { completeHike, getMyHikes } from "../api/hikes-api.ts";
import EditPartyDialog from "../components/EditPartyDialog.tsx";
import { useHikeParties } from "../hooks/useHikeParties.ts";
import { namedCompanionsLabel, partySizeLabel } from "../utils/hike-party.ts";
import type { Hike, HikeParty, PartyMember } from "../types/hike.ts";
import {
  formatDuration,
  formatHikeRange,
  formatHikeTime,
  hikePhase,
  type HikePhase,
} from "../utils/hike-time.ts";
import Notice from "../../shared/components/Notice.tsx";

const PHASES: Record<HikePhase, { label: string; className: string; icon: IconName; accent: string }> = {
  upcoming: { label: "Upcoming", className: "bg-green-100 text-green-800", icon: "calendar", accent: "before:bg-green-500" },
  ongoing: { label: "In progress", className: "bg-amber-100 text-amber-800", icon: "map", accent: "before:bg-amber-400" },
  past: { label: "Past", className: "bg-stone-200 text-stone-600", icon: "check", accent: "before:bg-stone-300" },
};

const detail = "flex items-start gap-2 text-sm";

type ListedHike = Hike & { phase: HikePhase };

// The hikes of the last load, already split. The phase is worked out when
// they arrive, so that rendering never needs the current time.
interface LoadedHikes {
  ongoing: ListedHike[]; // the earliest return first
  upcoming: ListedHike[]; // the soonest departure first
  past: ListedHike[]; // the most recent first
  error: string | null;
}

function PartyDetails({
  partySize,
  members,
  onEdit,
}: {
  partySize: number;
  members?: PartyMember[];
  onEdit?: () => void;
}) {
  const companions = partySize - 1;
  return (
    <div className="flex items-start gap-2 text-base text-stone-700">
      <Icon name="users" className="w-5 h-5 mt-0.5 text-stone-400" />
      <div className="min-w-0 space-y-2">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold text-stone-800">
            {partySizeLabel(partySize, "Just you")}
          </span>
          {/* Shown once the members have loaded */}
          {companions > 0 && members && (
            <span className="text-stone-500">
              {namedCompanionsLabel(partySize, members.length)}
            </span>
          )}
          {onEdit && (
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-sm font-semibold text-stone-700 transition-colors hover:border-green-600 hover:text-green-700 cursor-pointer"
            >
              <Icon name="pencil" className="w-4 h-4" />
              Edit party
            </button>
          )}
        </p>
        {members && members.length > 0 && (
          // A plain list, quieter than the hike details around it
          <ul aria-label="Party members" className="space-y-1">
            {members.map((member) => (
              <li
                key={member.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-0.5 animate-fade-up"
              >
                <span className="inline-flex items-center gap-1.5 text-stone-700">
                  <Icon name="user" className="w-4 h-4 text-stone-400" />
                  {member.surname ? `${member.name} ${member.surname}` : member.name}
                </span>
                {member.phoneNumber && (
                  <span className="inline-flex items-center gap-1 text-stone-500">
                    <Icon name="phone" className="w-4 h-4 text-stone-400" />
                    {member.phoneNumber}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function HikeCard({
  hike,
  index,
  members,
  onComplete,
  onCancelRequest,
  onEditParty,
}: {
  hike: ListedHike;
  index: number;
  members?: PartyMember[];
  onComplete?: (updatedHike: Hike) => void;
  onCancelRequest: (hike: ListedHike, confirm: () => void) => void;
  onEditParty?: () => void;
}) {
  const durationMs = Date.parse(hike.expectedReturnAt) - Date.parse(hike.departureAt);
  const [submitting, setSubmitting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);

  async function handleCompleteClick() {
    setSubmitting(true);
    setCompleteError(null);
    try {
      const updatedHike = await completeHike(hike.id);
      onComplete?.(updatedHike);
    } catch (err) {
      setCompleteError(
        err instanceof Error
          ? err.message
          : hike.phase === "upcoming"
            ? "Could not cancel hike"
            : "Could not confirm safe arrival",
      );
    } finally {
      setSubmitting(false);
    }
  }

  // One light tint per tab, matching its stripe and badge: green, amber, grey
  const cardClass = {
    upcoming: "border-green-200 bg-green-50/60 shadow-xs",
    ongoing: "border-amber-300 bg-amber-50/60 shadow-xs",
    past: "border-stone-300 bg-stone-100/60",
  }[hike.phase];

  const iconClass = {
    upcoming: "bg-green-100 text-green-700",
    ongoing: "bg-amber-100 text-amber-700",
    past: "bg-stone-200 text-stone-600",
  }[hike.phase];

  return (
    <li
      style={{ animationDelay: `${index * 60}ms` }}
      className={`relative overflow-hidden rounded-2xl border p-5 pl-6 transition-shadow hover:shadow-md animate-fade-up before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${PHASES[hike.phase].accent} ${cardClass}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-4 min-w-0">
          <span
            className={`flex items-center justify-center w-11 h-11 shrink-0 rounded-xl ${iconClass}`}
          >
            <Icon name="pin" className="w-6 h-6" />
          </span>
          <div className="min-w-0 space-y-0.5">
            <p className="text-lg font-semibold text-stone-900">{hike.destination}</p>
            <p className="flex items-center gap-2 text-base text-stone-700">
              <Icon name="calendar" className="w-4 h-4 text-stone-400" />
              {formatHikeRange(hike.departureAt, hike.expectedReturnAt)}
            </p>
            <p className="flex items-center gap-2 text-sm text-stone-500">
              <Icon name="clock" className="w-4 h-4 text-stone-400" />
              Out for {formatDuration(durationMs)}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium ${PHASES[hike.phase].className}`}
        >
          {hike.phase === "ongoing" ? (
            <span className="relative flex w-2.5 h-2.5" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-60 animate-ping" />
              <span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-amber-500" />
            </span>
          ) : (
            <Icon name={PHASES[hike.phase].icon} className="w-4 h-4" />
          )}
          {PHASES[hike.phase].label}
        </span>
      </div>

      {/* Two columns on wide screens: the hike on the left; what matters for
          safety (return, who to call, outcome) and the action on the right */}
      <div className="mt-3 grid gap-x-8 gap-y-3 border-t border-stone-200/70 pt-3 sm:ml-15 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-2">
          {hike.intermediatePoints.length > 0 && (
            <p className={`${detail} text-stone-700`}>
              <Icon name="map" className="w-4 h-4 mt-0.5 text-stone-400" />
              Via {hike.intermediatePoints.join(" → ")}
            </p>
          )}

          <p className="whitespace-pre-line text-sm text-stone-600">{hike.routeDescription}</p>

          <PartyDetails partySize={hike.partySize} members={members} onEdit={onEditParty} />
        </div>

        <div className="flex flex-col gap-3 md:items-end md:justify-between">
          <div className="space-y-2 md:text-right">
            {hike.phase === "ongoing" && (
              <p className="flex items-center gap-2 text-base font-semibold text-amber-800">
                <Icon name="clock" className="w-5 h-5" />
                Expected back {formatHikeTime(hike.expectedReturnAt)}
              </p>
            )}

            {hike.emergencyContactPhone && (
              <p className={`${detail} text-stone-500`}>
                <Icon name="phone" className="w-4 h-4 mt-0.5 text-stone-400" />
                Emergency contact: {hike.emergencyContactPhone}
              </p>
            )}

            {hike.phase === "past" && hike.completedAt && (
              <p className="flex items-center gap-2 text-sm font-medium text-green-700">
                <Icon name="check" className="w-4 h-4" />
                {hike.outcome === "CANCELLED"
                  ? `Cancelled · ${formatHikeTime(hike.completedAt)}`
                  : `Safe arrival confirmed · ${formatHikeTime(hike.completedAt)}`}
              </p>
            )}
          </div>

          {(hike.phase === "ongoing" || hike.phase === "upcoming") && (
            <div className="space-y-2 md:text-right">
              <button
                type="button"
                disabled={submitting}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer shadow-xs ${
                  hike.phase === "upcoming"
                    ? "bg-red-600 hover:bg-red-500 active:bg-red-700"
                    : "bg-violet-600 hover:bg-violet-500 active:bg-violet-700"
                }`}
                onClick={() =>
                  hike.phase === "upcoming"
                    ? onCancelRequest(hike, () => void handleCompleteClick())
                    : void handleCompleteClick()
                }
              >
                {hike.phase === "upcoming" ? (
                  <Icon name="close" className="w-4 h-4" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                )}
                {submitting ? "Saving..." : hike.phase === "upcoming" ? "Cancel hike" : "Hike completed"}
              </button>
              {completeError && (
                <p role="alert" className="text-sm text-red-600">
                  {completeError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

const TABS: { phase: HikePhase; title: string; label: string; icon: IconName; emptyText: string }[] = [
  { phase: "upcoming", title: "Upcoming", label: "Upcoming hikes", icon: "calendar", emptyText: "No upcoming hikes." },
  { phase: "ongoing", title: "In progress", label: "Hikes in progress", icon: "map", emptyText: "No hikes in progress." },
  { phase: "past", title: "Past", label: "Past hikes", icon: "clock", emptyText: "No past hikes." },
];

export default function MyHikesPage() {
  const [hikes, setHikes] = useState<LoadedHikes | null>(null);
  const [activeTab, setActiveTab] = useState<HikePhase>("upcoming");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editingParty, setEditingParty] = useState<ListedHike | null>(null);
  const [partyVersion, setPartyVersion] = useState(0);
  const [confirmingCancel, setConfirmingCancel] = useState<{
    hike: ListedHike;
    confirm: () => void;
  } | null>(null);

  // MH-23: the saved party is reflected in the card right away, and the
  // member list is fetched again for the new party.
  function handlePartySaved(party: HikeParty) {
    const hike = editingParty;
    if (!hike) return;
    setHikes((prev) => {
      if (!prev) return prev;
      const update = (list: ListedHike[]) =>
        list.map((item) => (item.id === hike.id ? { ...item, partySize: party.partySize } : item));
      return {
        ...prev,
        ongoing: update(prev.ongoing),
        upcoming: update(prev.upcoming),
        past: update(prev.past),
      };
    });
    setPartyVersion((value) => value + 1);
    setFeedback(`Party updated for "${hike.destination}".`);
  }

  function handleHikeCompleted(updatedHike: Hike) {
    setHikes((prev) => {
      if (!prev) return prev;
      const updated: ListedHike = {
        ...updatedHike,
        phase: "past",
      };

      return {
        ...prev,
        ongoing: prev.ongoing.filter((h) => h.id !== updatedHike.id),
        upcoming: prev.upcoming.filter((h) => h.id !== updatedHike.id),
        past: [updated, ...prev.past], // la inserisce in cima a "Past"
      };
    });
    setFeedback(
      updatedHike.outcome === "CANCELLED"
        ? `Hike cancelled for "${updatedHike.destination}".`
        : `Safe arrival confirmed for "${updatedHike.destination}".`,
    );
  }

  useEffect(() => {
    let ignore = false;
    getMyHikes()
      .then((list) => {
        if (ignore) return;
        const now = Date.now();
        // The API returns the latest departure first
        const listed = list.map((hike) => ({ ...hike, phase: hikePhase(hike, now) }));
        const ongoing = listed
          .filter((hike) => hike.phase === "ongoing")
          .sort((a, b) => Date.parse(a.expectedReturnAt) - Date.parse(b.expectedReturnAt));
        const upcoming = listed.filter((hike) => hike.phase === "upcoming").reverse();
        const past = listed.filter((hike) => hike.phase === "past");

        setHikes({
          ongoing,
          upcoming,
          past,
          error: null,
        });

        if (ongoing.length > 0) setActiveTab("ongoing");
        else if (upcoming.length > 0) setActiveTab("upcoming");
        else if (past.length > 0) setActiveTab("past");
      })
      .catch((err) => {
        if (ignore) return;
        setHikes({
          ongoing: [],
          upcoming: [],
          past: [],
          error: err instanceof Error ? err.message : "Unknown error",
        });
      });
    return () => {
      ignore = true;
    };
  }, []);

  // The cards are shown right away; each party fills in when it arrives
  const allHikes = useMemo(
    () => (hikes ? [...hikes.ongoing, ...hikes.upcoming, ...hikes.past] : []),
    [hikes],
  );
  const members = useHikeParties(allHikes, partyVersion);

  const isEmpty =
    hikes !== null &&
    !hikes.error &&
    hikes.ongoing.length + hikes.upcoming.length + hikes.past.length === 0;

  const hasHikes = hikes !== null && !hikes.error && !isEmpty;

  return (
    <AuthShell
      width="4xl"
      badge="Safety"
      title="My hikes"
      subtitle="The hikes you have registered with the hut."
    >
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {hasHikes && (
            <div
              role="tablist"
              aria-label="Hike categories"
              className="grid flex-1 grid-cols-3 gap-1.5 rounded-2xl border border-stone-200 bg-stone-100/80 p-1.5"
            >
              {TABS.map((tab) => {
                const count = hikes[tab.phase].length;
                const selected = activeTab === tab.phase;
                return (
                  <button
                    key={tab.phase}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.phase)}
                    className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-green-600/40 ${
                      selected
                        ? "bg-white text-green-700 shadow-xs border border-stone-200/80"
                        : "text-stone-600 hover:text-stone-900 hover:bg-white/50"
                    }`}
                  >
                    <Icon name={tab.icon} className="w-4 h-4 shrink-0" />
                    <span>{tab.title}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        selected ? "bg-green-100 text-green-800" : "bg-stone-200/80 text-stone-600"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <Link
            to="/hikes"
            className="inline-flex shrink-0 items-center justify-center gap-2 sm:ml-auto rounded-xl bg-green-600 px-5 py-2.5 text-base font-semibold text-white shadow-md transition-all hover:bg-green-500 hover:shadow-lg active:bg-green-700"
          >
            <Icon name="plus" className="w-5 h-5" />
            Register a hike
          </Link>
        </div>

        {feedback && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-xl border border-green-200 bg-green-50 px-3.5 py-2.5 text-sm text-green-800"
          >
            <span className="flex items-center gap-2">
              <Icon name="check" className="w-5 h-5 text-green-600" />
              {feedback}
            </span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-green-700 hover:text-green-900 font-medium text-xs cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {hikes === null && (
          <div className="space-y-4" aria-label="Loading hikes">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-32 rounded-2xl bg-stone-200 animate-pulse" />
            ))}
          </div>
        )}

        {hikes?.error && (
          <Notice>
            Could not load your hikes: {hikes.error}
          </Notice>
        )}

        {isEmpty && (
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50/60 px-4 py-10 text-center">
            <span className="flex items-center justify-center w-16 h-16 rounded-full bg-green-50 text-green-700 animate-pop-in">
              <Icon name="map" className="w-8 h-8" />
            </span>
            <p className="text-lg text-stone-600">You haven't registered any hikes yet.</p>
          </div>
        )}

        {hasHikes && (
          <>
            {(() => {
              const currentTab = TABS.find((t) => t.phase === activeTab)!;
              const currentHikes = hikes[activeTab];
              return (
                <section role="tabpanel" aria-label={currentTab.label}>
                  {currentHikes.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/60 px-4 py-8 text-center text-sm text-stone-500">
                      {currentTab.emptyText}
                    </div>
                  ) : (
                    <ul className="space-y-4">
                      {currentHikes.map((hike, index) => (
                        <HikeCard
                          key={hike.id}
                          hike={hike}
                          index={index}
                          members={members[hike.id]}
                          onComplete={handleHikeCompleted}
                          onCancelRequest={(selectedHike, confirm) =>
                            setConfirmingCancel({ hike: selectedHike, confirm })
                          }
                          onEditParty={
                            hike.phase === "upcoming" ? () => setEditingParty(hike) : undefined
                          }
                        />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })()}
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmingCancel !== null}
        icon="trash"
        title="Cancel this hike?"
        message={
          confirmingCancel && (
            <>
              Are you sure you want to cancel the hike to{" "}
              <strong>{confirmingCancel.hike.destination}</strong>? This cannot be undone.
            </>
          )
        }
        confirmLabel="Yes, cancel hike"
        cancelLabel="Keep hike"
        onConfirm={() => {
          const confirm = confirmingCancel?.confirm;
          setConfirmingCancel(null);
          confirm?.();
        }}
        onCancel={() => setConfirmingCancel(null)}
      />
      {editingParty && (
        <EditPartyDialog
          key={editingParty.id}
          hikeId={editingParty.id}
          destination={editingParty.destination}
          onClose={() => setEditingParty(null)}
          onSaved={handlePartySaved}
        />
      )}
    </AuthShell>
  );
}