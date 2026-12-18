import { useCallback, useEffect, useReducer, useState } from "react";
import { getMyWaitingList } from "../api/waiting-list-api.ts";
import { ApiError } from "../../shared/api/client.ts";
import { isLiveOffer } from "../rules/waiting-list-rules.ts";
import type { WaitingListEntry } from "../types/waiting-list.ts";

// MH-269: the logged-in hiker's waiting list requests and offers
export function useMyWaitingList() {
  const [entries, setEntries] = useState<WaitingListEntry[] | null>(null); // null until the first answer
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let ignore = false;
    getMyWaitingList()
      .then((list) => {
        if (ignore) return;
        setEntries(list);
        setError(null);
      })
      .catch((err: Error) => {
        if (ignore) return;
        // 404: a server without the waiting list API, so there is nothing to show, not an error.
        // To remove once the MH-16 backend is in dev
        if (err instanceof ApiError && err.status === 404) {
          setEntries([]);
          setError(null);
        } else {
          setError(err.message);
        }
      });
    return () => {
      ignore = true;
    };
  }, [reloadKey]);

  // an offer can expire while the page is open: render again at its deadline, so it can no longer be accepted
  const [deadlinesPassed, deadlinePassed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const deadlines = (entries ?? []).filter((e) => isLiveOffer(e)).map((e) => Date.parse(e.offerExpiresAt!));
    if (deadlines.length === 0) return;
    const timer = setTimeout(deadlinePassed, Math.min(...deadlines) - Date.now());
    return () => clearTimeout(timer);
  }, [entries, deadlinesPassed]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  // after withdraw, decline or accept the request is no longer listed
  const remove = useCallback((id: number) => setEntries((list) => (list ?? []).filter((e) => e.id !== id)), []);

  return { entries, error, settled: entries !== null || error !== null, reload, remove };
}
