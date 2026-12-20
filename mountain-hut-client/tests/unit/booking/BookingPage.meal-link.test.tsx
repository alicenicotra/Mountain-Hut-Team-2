import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BookingPage from "../../../src/booking/pages/BookingPage.tsx";
import { getAvailability } from "../../../src/booking/api/availability-api.ts";
import { createBooking } from "../../../src/booking/api/bookings-api.ts";
import { PENDING_BOOKING_KEY } from "../../../src/booking/storage/booking-draft.ts";
import { useAuth } from "../../../src/auth/hooks/useAuth.ts";
import { shiftDate, todayString } from "../../../src/shared/utils/date.ts";

vi.mock("../../../src/booking/api/availability-api.ts", () => ({ getAvailability: vi.fn() }));
vi.mock("../../../src/booking/api/bookings-api.ts", () => ({ createBooking: vi.fn() }));
vi.mock("../../../src/auth/hooks/useAuth.ts", () => ({ useAuth: vi.fn() }));

const DAY = shiftDate(todayString(), 40); // in another month, to check the calendar too

function Address() {
  const location = useLocation();
  return <p data-testid="address">{location.pathname + location.search}</p>;
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <BookingPage />
      <Address />
    </MemoryRouter>,
  );
}

// MH-274: "Book this meal" on the meals page opens Book a table on that meal time
describe("BookingPage opened from a meal time", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(useAuth).mockReturnValue({
      user: { id: 1, name: "Mario", surname: "Rossi", email: "m@r.it", phoneNumber: null, type: "HIKER" },
      loading: false,
      login: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
    });
    vi.mocked(getAvailability).mockImplementation(async (date, partySize) => ({
      date,
      partySize,
      slots: [
        { slotId: 10, from: "12:00", to: "14:00", available: true, availableSeats: 6, tables: [] },
        { slotId: 11, from: "19:00", to: "21:00", available: true, availableSeats: 6, tables: [] },
      ],
    }));
  });

  it("chooses the day and the slot of the link, and books it", async () => {
    const user = userEvent.setup();
    vi.mocked(createBooking).mockResolvedValue({
      id: 50, userId: 1, slotId: 11, partySize: 2, status: "PLACED",
      createdAt: "2026-12-01 10:00:00", reservations: [], allergens: [], description: null,
    });
    renderAt(`/booking?date=${DAY}&slot=11`);

    expect(getAvailability).toHaveBeenCalledWith(DAY, 2);
    expect(await screen.findByText(/19:00–21:00 · 2 people/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Book" }));
    expect(createBooking).toHaveBeenCalledWith(11, 2, { description: undefined });
  });

  it("is used once: the link leaves the address, and the choice stays in the draft", async () => {
    renderAt(`/booking?date=${DAY}&slot=11`);

    await screen.findByText(/19:00–21:00 · 2 people/);
    expect(screen.getByTestId("address")).toHaveTextContent(/^\/booking$/);
    expect(JSON.parse(localStorage.getItem(PENDING_BOOKING_KEY)!)).toMatchObject({ date: DAY, slotId: "11" });
  });

  it("wins over an older draft", async () => {
    localStorage.setItem(
      PENDING_BOOKING_KEY,
      JSON.stringify({ date: shiftDate(todayString(), 3), partySize: 4, slotId: "10", hasRequirements: false, description: "" }),
    );
    renderAt(`/booking?date=${DAY}&slot=11`);

    expect(getAvailability).toHaveBeenCalledWith(DAY, 4);
    expect(await screen.findByText(/19:00–21:00 · 4 people/)).toBeInTheDocument();
  });

  it.each([
    ["a past day", () => shiftDate(todayString(), -1)],
    ["a day that does not exist", () => "2027-02-30"],
  ])("ignores %s", (_, day) => {
    renderAt(`/booking?date=${day()}&slot=11`);

    expect(getAvailability).not.toHaveBeenCalled();
  });
});
