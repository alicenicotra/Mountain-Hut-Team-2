import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MyBookingsPage from "../../../src/booking/pages/MyBookingsPage.tsx";
import {
  getMyBookings,
  listReservationNotifications,
  markReservationNotificationRead,
} from "../../../src/booking/api/bookings-api.ts";
import { AuthContext } from "../../../src/auth/context/auth-context.ts";
import { NotificationsProvider } from "../../../src/booking/notifications/NotificationsProvider.tsx";
import { useNotifications } from "../../../src/booking/notifications/useNotifications.ts";
import type { MyBooking } from "../../../src/booking/types/booking.ts";
import { shiftDate, todayString } from "../../../src/shared/utils/date.ts";
import { authValue, fakeUser, notification } from "./notification-fixtures.ts";

vi.mock("../../../src/booking/api/bookings-api.ts", () => ({
  getMyBookings: vi.fn(),
  cancelBooking: vi.fn(),
  listReservationNotifications: vi.fn(),
  markReservationNotificationRead: vi.fn(),
}));
vi.mock("../../../src/slots/api/slots-api.ts", () => ({ getTables: vi.fn().mockResolvedValue([]) }));
vi.mock("../../../src/booking/api/waiting-list-api.ts", () => ({
  getMyWaitingList: vi.fn().mockResolvedValue([]),
}));

function booking(overrides: Partial<MyBooking> = {}): MyBooking {
  return {
    id: 7, date: shiftDate(todayString(), 5), slotId: 2, from: "13:00", to: "15:00", partySize: 3,
    status: "PLACED", createdAt: "2026-12-10 10:00:00", reservations: [],
    ...overrides,
  };
}

const other = booking({ id: 9, from: "19:00", to: "21:00" }); // keeps Upcoming with something in it
const canceledByStaff = notification({ id: 1, reservationId: 7, type: "CANCELLED", changes: [], reason: "Storm" });

// stands in for the navbar badge; a click stands in for the next poll
function UnreadCount() {
  const { unreadCount, refresh } = useNotifications();
  return (
    <button data-testid="unread" onClick={() => void refresh()}>
      {unreadCount}
    </button>
  );
}

function renderPage() {
  render(
    <AuthContext.Provider value={authValue(fakeUser("HIKER"))}>
      <NotificationsProvider>
        <MemoryRouter>
          <UnreadCount />
          <MyBookingsPage />
        </MemoryRouter>
      </NotificationsProvider>
    </AuthContext.Provider>,
  );
}

const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });
const markedPast = () => screen.findByRole("tab", { name: /^Past.*changed by the hut staff/ });

// MH-269 split the page in tabs: a change (MH-245) is read only once its own tab is open
describe("MyBookingsPage, staff changes in the tabs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(markReservationNotificationRead).mockResolvedValue({ id: 1, read: true });
  });

  it("keeps a change in another tab unread and marks that tab, until it is opened", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyBookings).mockResolvedValue([other, booking({ status: "CANCELED" })]);
    vi.mocked(listReservationNotifications).mockResolvedValue([canceledByStaff]);
    renderPage();

    const past = await markedPast();
    expect(tab("Upcoming")).toHaveAttribute("aria-selected", "true");
    expect(tab("Upcoming")).not.toHaveAccessibleName(/changed by the hut staff/);
    expect(screen.getByTestId("unread")).toHaveTextContent("1");
    expect(markReservationNotificationRead).not.toHaveBeenCalled();

    await user.click(past);

    const panel = within(screen.getByRole("tabpanel"));
    expect(panel.getByText("Cancelled by staff")).toBeInTheDocument();
    expect(panel.getByText("Reason: Storm")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("unread")).toHaveTextContent("0"));
    expect(markReservationNotificationRead).toHaveBeenCalledExactlyOnceWith(1);

    // still highlighted after looking at another tab, but the tab is not marked anymore
    await user.click(tab("Upcoming"));
    expect(tab("Past")).not.toHaveAccessibleName(/changed by the hut staff/);
    await user.click(tab("Past"));
    expect(screen.getByText("Cancelled by staff")).toBeInTheDocument();
  });

  it("a booking canceled by the staff while the page is open moves to Past and stays unread", async () => {
    vi.mocked(getMyBookings).mockResolvedValue([other, booking()]);
    vi.mocked(listReservationNotifications).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/13:00–15:00/)).toBeInTheDocument();

    // the next poll brings the notification, while the list still has the booking in Upcoming
    vi.mocked(getMyBookings).mockResolvedValue([other, booking({ status: "CANCELED" })]);
    vi.mocked(listReservationNotifications).mockResolvedValue([canceledByStaff]);
    await act(async () => screen.getByTestId("unread").click());

    await markedPast();
    expect(screen.queryByText(/13:00–15:00/)).not.toBeInTheDocument();
    expect(markReservationNotificationRead).not.toHaveBeenCalled();
    expect(screen.getByTestId("unread")).toHaveTextContent("1");
    expect(getMyBookings).toHaveBeenCalledTimes(2); // loaded again once, not in a loop
  });
});
