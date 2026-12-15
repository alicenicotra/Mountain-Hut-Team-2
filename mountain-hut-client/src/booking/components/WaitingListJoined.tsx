import { Link } from "react-router";
import AuthShell from "../../shared/components/AuthShell.tsx";
import Icon from "../../shared/components/Icon.tsx";
import { largePrimaryButton } from "../../shared/styles.ts";
import { formatDay } from "../../shared/utils/date.ts";
import { people } from "../../shared/utils/formatting.ts";

// same as "Make another booking" on the booking confirmation
const wideSecondaryButton =
  "w-full inline-flex items-center justify-center gap-2 px-7 py-3 text-base font-semibold text-stone-700 bg-white hover:bg-stone-50 border border-stone-300 rounded-xl transition-colors cursor-pointer";

// What the hiker asked for: the server answer has no date or times
export interface JoinedRequest {
  date: string; // "YYYY-MM-DD"
  from: string; // "HH:MM"
  to: string; // "HH:MM"
  partySize: number;
  description: string | null;
}

interface WaitingListJoinedProps {
  request: JoinedRequest;
  onNewSearch: () => void;
}

// Shown after joining the waiting list of a full slot (MH-269)
export default function WaitingListJoined({ request, onNewSearch }: WaitingListJoinedProps) {
  return (
    <AuthShell
      width="xl"
      badge="Waiting list"
      title="You're on the waiting list"
      subtitle="We'll let you know if seats free up."
    >
      <div className="space-y-6">
        <div className="flex justify-center">
          <span className="flex items-center justify-center w-20 h-20 rounded-full bg-amber-100 text-amber-700 animate-pop-in">
            <Icon name="clock" className="w-10 h-10" />
          </span>
        </div>

        <dl className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-stone-50/60 text-base animate-fade-up">
          <div className="flex justify-between px-4 py-2.5">
            <dt className="flex items-center gap-2 text-stone-500">
              <Icon name="calendar" className="w-5 h-5" />
              Date
            </dt>
            <dd className="font-medium text-stone-900 text-right">{formatDay(request.date)}</dd>
          </div>
          <div className="flex justify-between px-4 py-2.5">
            <dt className="flex items-center gap-2 text-stone-500">
              <Icon name="clock" className="w-5 h-5" />
              Time
            </dt>
            <dd className="font-medium text-stone-900">
              {request.from}–{request.to}
            </dd>
          </div>
          <div className="flex justify-between px-4 py-2.5">
            <dt className="flex items-center gap-2 text-stone-500">
              <Icon name="users" className="w-5 h-5" />
              Party
            </dt>
            <dd className="font-medium text-stone-900">{people(request.partySize)}</dd>
          </div>
          {request.description && (
            <div className="flex justify-between gap-4 px-4 py-2.5">
              <dt className="flex items-center gap-2 text-stone-500">
                <Icon name="info" className="w-5 h-5" />
                Notes
              </dt>
              <dd className="font-medium text-stone-900 text-right">{request.description}</dd>
            </div>
          )}
        </dl>

        <p className="text-sm text-stone-600">
          This is not a booking yet. If seats free up, you get an offer by email and in My bookings, and you have
          6 hours to accept it (no later than the start of the meal). You can leave the waiting list at any time
          from My bookings.
        </p>

        <div className="space-y-3">
          <Link to="/my-bookings" className={largePrimaryButton}>
            <Icon name="book" className="w-5 h-5" />
            My bookings
          </Link>
          <button type="button" onClick={onNewSearch} className={wideSecondaryButton}>
            <Icon name="calendar" className="w-5 h-5" />
            Back to Book a table
          </button>
        </div>
      </div>
    </AuthShell>
  );
}
