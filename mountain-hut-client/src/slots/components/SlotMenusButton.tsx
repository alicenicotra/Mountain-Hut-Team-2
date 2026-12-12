import { Link } from "react-router";
import Icon from "../../shared/components/Icon.tsx";

interface SlotMenusButtonProps {
  slotId: number;
  date: string;
  from: string;
  to: string;
}

export default function SlotMenusButton({ slotId, date, from, to }: SlotMenusButtonProps) {
  const slotQuery = new URLSearchParams({ date, from, to }).toString();

  return (
    <Link
      to={`/employee/slots/${slotId}/menus?${slotQuery}`}
      className="inline-flex items-center gap-2 rounded-lg border border-green-700 bg-white px-3.5 py-2 text-sm font-semibold text-green-800 transition-colors hover:bg-green-50"
    >
      <Icon name="book" className="h-4 w-4" />
      Manage slot menus
      <Icon name="chevronRight" className="h-4 w-4" />
    </Link>
  );
}
