const key = "rounded border border-stone-300 bg-stone-50 px-1.5 py-0.5 font-mono text-xs text-stone-700 shadow-xs";

interface ShortcutsHintProps {
  unit: string; // "day", "week" or "month"
}

// Tells keyboard users about the calendar shortcuts (MH-274). Hidden on touch screens, which have no keyboard
export default function ShortcutsHint({ unit }: ShortcutsHintProps) {
  return (
    <p className="hidden sm:flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
      <span>Keyboard:</span>
      <kbd className={key} aria-label="Left arrow">←</kbd>
      <kbd className={key} aria-label="Right arrow">→</kbd>
      <span>previous or next {unit},</span>
      <kbd className={key}>T</kbd>
      <span>today</span>
    </p>
  );
}
