import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import Icon from "../../shared/components/Icon.tsx";
import Notice from "../../shared/components/Notice.tsx";
import { getHikeParty, updateHikeParty } from "../api/hikes-api.ts";
import type { HikeParty, PartyMember } from "../types/hike.ts";
import {
  toPartyRequest,
  validateParty,
  type PartyMemberDraft,
} from "../utils/hike-party.ts";
import PartyField from "./PartyField.tsx";

const inputClass =
  "w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-base text-stone-900 shadow-xs placeholder:text-stone-400 transition-colors hover:border-green-600 focus:border-green-600 focus:outline-hidden focus:ring-2 focus:ring-green-600/30";

// What Tab can reach inside the dialog
const FOCUSABLE =
  "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])";

interface EditPartyDialogProps {
  hikeId: number;
  destination: string;
  onClose: () => void;
  onSaved: (party: HikeParty) => void;
}

// Existing members become editable rows; keys only need to be unique within
// the dialog, so their position is enough.
function toDrafts(members: PartyMember[]): PartyMemberDraft[] {
  return members.map((member, index) => ({
    key: index + 1,
    name: member.name,
    surname: member.surname ?? "",
    phone: member.phoneNumber ?? "",
  }));
}

// MH-23: the hiker can change the party until the hike starts.
export default function EditPartyDialog({
  hikeId,
  destination,
  onClose,
  onSaved,
}: EditPartyDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const [partySize, setPartySize] = useState(1);
  const [members, setMembers] = useState<PartyMemberDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Always start from the party saved on the server. The dialog is mounted
  // fresh for each opening, so the initial loading state is already set.
  useEffect(() => {
    let ignore = false;
    getHikeParty(hikeId)
      .then((party) => {
        if (ignore) return;
        setPartySize(party.partySize);
        setMembers(toDrafts(party.members));
      })
      .catch((err) => {
        if (!ignore) {
          setLoadError(err instanceof Error ? err.message : "Could not load the party.");
        }
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [hikeId]);

  // Escape and a click outside close the dialog; Tab stays inside it
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    boxRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = Array.from(boxRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      if (items.length === 0) return;
      const current = items.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      const next = current === -1 ? 0 : (current + step + items.length) % items.length;
      event.preventDefault();
      items[next]?.focus();
    }

    function handleMouseDown(event: MouseEvent) {
      if (event.target === backdropRef.current) onCloseRef.current();
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
      previouslyFocused?.focus?.();
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || loading) return;

    const problem = validateParty(partySize, members);
    if (problem) {
      setSaveError(problem);
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const party = await updateHikeParty(hikeId, toPartyRequest(partySize, members));
      onSaved(party);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not update the party.");
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-stone-900/50 px-4 py-6 backdrop-blur-xs"
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl animate-pop-in focus:outline-hidden"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-stone-900">
              Edit party
            </h2>
            <p id={descriptionId} className="mt-1 text-sm text-stone-600">
              Who is coming on the hike to {destination}. You can change it until the hike starts.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-800 cursor-pointer"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        {loading ? (
          <p role="status" className="mt-6 text-sm text-stone-500">
            Loading the party…
          </p>
        ) : loadError ? (
          <div className="mt-4 space-y-4">
            <Notice>Could not load the party: {loadError}</Notice>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-50 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
            <PartyField
              partySize={partySize}
              members={members}
              onPartySizeChange={(next) => {
                setPartySize(next);
                setSaveError(null);
              }}
              onMembersChange={(next) => {
                setMembers(next);
                setSaveError(null);
              }}
              inputClass={inputClass}
            />

            {saveError && <Notice>{saveError}</Notice>}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="inline-flex items-center justify-center rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-50 disabled:opacity-60 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-green-500 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                <Icon name="check" className="h-4 w-4" />
                {saving ? "Saving…" : "Save party"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
