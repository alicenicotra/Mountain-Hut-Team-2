import { useEffect, useRef } from "react";

export interface CalendarShortcuts {
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
}

// Not while typing, choosing an option, or inside a dialog or menu: there the keys belong to them
function isBusyTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest("input, textarea, select, [role='dialog'], [role='alertdialog'], [role='menu']")) return true;
  return false;
}

// MH-274: ← and → move to the previous or next day / week / month, T goes back to today
export function useCalendarShortcuts(shortcuts: CalendarShortcuts) {
  // Always the latest handlers, without adding the listener again on every render
  const latest = useRef(shortcuts);
  useEffect(() => {
    latest.current = shortcuts;
  });

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (isBusyTarget(event.target) || document.querySelector("[role='dialog'], [role='alertdialog']")) return;

      const action =
        event.key === "ArrowLeft" ? latest.current.onPrevious
        : event.key === "ArrowRight" ? latest.current.onNext
        : event.key === "t" || event.key === "T" ? latest.current.onToday
        : null;
      if (!action) return;
      event.preventDefault();
      action();
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);
}
