import Icon from "../../shared/components/Icon.tsx";
import type { TimeSlot } from "../types/slot.ts";
import SlotCard from "./SlotCard.tsx";

interface SlotListProps {
  slots: TimeSlot[];
}

export default function SlotList({ slots }: SlotListProps) {
  if (slots.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 px-6 py-10 text-center text-stone-500">
        <span className="flex items-center justify-center w-12 h-12 rounded-full bg-white text-stone-400 shadow-xs">
          <Icon name="calendar" className="w-6 h-6" />
        </span>
        <p>No slots yet</p>
        <p className="text-sm text-stone-400">Create one with the “New slot” form</p>
      </div>
    );
  }

  return (
    <ul className="space-y-3">
      {slots.map((slot, index) => (
        <SlotCard key={slot.id} slot={slot} animationIndex={index} />
      ))}
    </ul>
  );
}
