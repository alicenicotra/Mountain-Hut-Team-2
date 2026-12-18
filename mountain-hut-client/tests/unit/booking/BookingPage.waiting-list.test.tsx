import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BookingPage from "../../../src/booking/pages/BookingPage.tsx";
import { getAvailability } from "../../../src/booking/api/availability-api.ts";
import { createBooking } from "../../../src/booking/api/bookings-api.ts";
import { joinWaitingList } from "../../../src/booking/api/waiting-list-api.ts";
import { getTables } from "../../../src/slots/api/slots-api.ts";
import { PENDING_BOOKING_KEY } from "../../../src/booking/storage/booking-draft.ts";
import type { SlotAvailability } from "../../../src/booking/types/availability.ts";
import { useAuth } from "../../../src/auth/hooks/useAuth.ts";
import { ApiError } from "../../../src/shared/api/client.ts";
import { formatDay, shiftDate, todayString } from "../../../src/shared/utils/date.ts";

vi.mock("../../../src/booking/api/availability-api.ts", () => ({ getAvailability: vi.fn() }));
vi.mock("../../../src/booking/api/bookings-api.ts", () => ({ createBooking: vi.fn() }));
vi.mock("../../../src/booking/api/waiting-list-api.ts", () => ({ joinWaitingList: vi.fn() }));
vi.mock("../../../src/slots/api/slots-api.ts", () => ({ getTables: vi.fn() }));
vi.mock("../../../src/auth/hooks/useAuth.ts", () => ({ useAuth: vi.fn() }));

const DAY = shiftDate(todayString(), 10);

const TABLE = { tableId: 1, code: "T1", freeSeats: 0 };
const OPEN: SlotAvailability = {
  slotId: 10, from: "12:00", to: "14:00", available: true, availableSeats: 6, tables: [TABLE],
  allocation: [{ tableId: 1, code: "T1", seats: 2 }],
};
const FULL: SlotAvailability = {
  slotId: 12, from: "19:00", to: "21:00", available: false, availableSeats: 1, tables: [TABLE], allocation: null,
};
// no tables at all: nobody can ever be seated, so there is nothing to wait for
const NO_TABLES: SlotAvailability = {
  slotId: 13, from: "21:00", to: "22:00", available: false, availableSeats: 0, tables: [], allocation: null,
};

function showSlots(slots: SlotAvailability[]) {
  vi.mocked(getAvailability).mockImplementation(async (date, partySize) => ({ date, partySize, slots }));
}

function logIn(loggedIn = true) {
  vi.mocked(useAuth).mockReturnValue({
    user: loggedIn ? { id: 1, name: "Mario", surname: "Rossi", email: "m@r.it", phoneNumber: null, type: "HIKER" } : null,
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    refreshUser: vi.fn(),
  });
}

function renderAt(date: string, slot?: number) {
  return render(
    <MemoryRouter initialEntries={[`/booking?date=${date}${slot ? `&slot=${slot}` : ""}`]}>
      <BookingPage />
    </MemoryRouter>,
  );
}

// what the backend answers: the stored request
const ENTRY = {
  id: 7, slotId: 12, date: DAY, from: "19:00", to: "21:00", partySize: 2, description: "Vegetarian", allergens: [],
  status: "WAITING" as const, offerExpiresAt: null, createdAt: "2026-12-14T10:00:00.000Z",
};

// MH-269 (story MH-16): a full slot can be chosen to join its waiting list
describe("BookingPage waiting list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    logIn();
    vi.mocked(getTables).mockResolvedValue([
      { id: 1, code: "T1", seats: 2 },
      { id: 2, code: "T2", seats: 4 },
    ]);
  });

  it("shows full slots apart from the bookable ones, but not slots without tables", async () => {
    showSlots([OPEN, FULL, NO_TABLES]);
    renderAt(DAY);

    const full = await screen.findByRole("group", { name: "Full slots" });
    expect(within(full).getAllByRole("button")).toHaveLength(1);
    expect(within(full).getByRole("button", { name: "19:00–21:00, full: join the waiting list" })).toBeInTheDocument();
    expect(screen.getByText("Full for 2 people: join the waiting list")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Time slot" })).getAllByRole("button")).toHaveLength(1);
  });

  it("explains the waiting list when every slot is full, instead of 'no available slots'", async () => {
    showSlots([FULL]);
    renderAt(DAY);

    expect(await screen.findByText(/No slot has room for 2 people on this day/)).toBeInTheDocument();
    expect(screen.queryByText("No available slots for this date and party size.")).not.toBeInTheDocument();
  });

  it("still says there is nothing to book when no slot has tables", async () => {
    showSlots([NO_TABLES]);
    renderAt(DAY);

    expect(await screen.findByText("No available slots for this date and party size.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Full slots" })).not.toBeInTheDocument();
  });

  it("does not offer the waiting list to a party bigger than the whole slot", async () => {
    const user = userEvent.setup();
    showSlots([FULL, { ...FULL, slotId: 14, from: "12:00", to: "14:00", tables: [TABLE, { ...TABLE, tableId: 2, code: "T2" }] }]);
    renderAt(DAY);
    const fullSlots = () => screen.getAllByRole("button", { name: /full: join the waiting list/ }).map((b) => b.textContent);
    await screen.findByRole("button", { name: /^19:00–21:00, full/ });
    expect(fullSlots()).toHaveLength(2); // 2 people fit in both

    const party = screen.getByRole("spinbutton");
    await user.clear(party);
    await user.type(party, "6"); // all the seats at lunch, more than the 2 at dinner
    await screen.findByRole("button", { name: /^12:00–14:00, full/ });
    expect(fullSlots()).toHaveLength(1);

    await user.clear(party);
    await user.type(party, "7");
    expect(await screen.findByText("No available slots for this date and party size.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Full slots" })).not.toBeInTheDocument();
  });

  it("leaves the decision to the server when the tables cannot be loaded", async () => {
    vi.mocked(getTables).mockRejectedValue(new Error("Network down"));
    showSlots([FULL]);
    renderAt(DAY);

    expect(await screen.findByRole("button", { name: /19:00–21:00, full/ })).toBeInTheDocument();
  });

  it("does not offer the waiting list less than 2 hours before the meal, as for bookings", async () => {
    showSlots([{ ...FULL, from: "00:00", to: "00:30" }]);
    renderAt(todayString());

    expect(await screen.findByText("No available slots for this date and party size.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Full slots" })).not.toBeInTheDocument();
  });

  it("joins the waiting list of the chosen full slot, with the requirements", async () => {
    const user = userEvent.setup();
    showSlots([OPEN, FULL]);
    vi.mocked(joinWaitingList).mockResolvedValue(ENTRY);
    renderAt(DAY);

    await user.click(await screen.findByRole("button", { name: /19:00–21:00, full/ }));
    expect(screen.getByRole("button", { name: /19:00–21:00, full/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/you then have 6 hours/)).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox"));
    await user.type(screen.getByRole("textbox"), "Vegetarian");
    await user.click(screen.getByRole("button", { name: "Join waiting list" }));

    expect(joinWaitingList).toHaveBeenCalledWith(12, 2, { description: "Vegetarian" });
    expect(createBooking).not.toHaveBeenCalled();
    expect(await screen.findByRole("heading", { name: "You're on the waiting list" })).toBeInTheDocument();
    // date and times come from the hiker's choice, since the answer has none
    expect(screen.getByText(formatDay(DAY))).toBeInTheDocument();
    expect(screen.getByText("19:00–21:00")).toBeInTheDocument();
    expect(screen.getByText("2 people")).toBeInTheDocument();
    expect(screen.getByText("Vegetarian")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My bookings" })).toHaveAttribute("href", "/my-bookings");
    expect(localStorage.getItem(PENDING_BOOKING_KEY)).toBeNull();
  });

  it("books as before when a slot with room is chosen", async () => {
    const user = userEvent.setup();
    showSlots([OPEN, FULL]);
    renderAt(DAY);

    await user.click(await screen.findByRole("button", { name: /19:00–21:00, full/ }));
    await user.click(screen.getByRole("button", { name: /12:00/ }));

    expect(screen.queryByText(/you then have 6 hours/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book" })).toBeInTheDocument();
  });

  it("shows why joining was refused and stays on the form", async () => {
    const user = userEvent.setup();
    showSlots([FULL]);
    vi.mocked(joinWaitingList).mockRejectedValue(new ApiError(409, "You are already on the waiting list of this slot"));
    renderAt(DAY, 12);

    await user.click(await screen.findByRole("button", { name: "Join waiting list" }));

    expect(await screen.findByText("You are already on the waiting list of this slot")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join waiting list" })).toBeEnabled();
  });

  it("goes back to an empty form from the confirmation", async () => {
    const user = userEvent.setup();
    showSlots([FULL]);
    vi.mocked(joinWaitingList).mockResolvedValue({ ...ENTRY, description: null });
    renderAt(DAY, 12);

    await user.click(await screen.findByRole("button", { name: "Join waiting list" }));
    await user.click(await screen.findByRole("button", { name: "Back to Book a table" }));

    expect(screen.getByText("Choose a date to see available slots.")).toBeInTheDocument();
  });

  it("asks guests to log in before joining", async () => {
    logIn(false);
    showSlots([FULL]);
    renderAt(DAY, 12);

    expect(await screen.findByText(/you then have 6 hours/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Log in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join waiting list" })).not.toBeInTheDocument();
  });
});
