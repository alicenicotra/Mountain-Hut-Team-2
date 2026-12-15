import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ManageReservationsPage from "../../../src/booking/pages/ManageReservationsPage.tsx";
import { getAvailability } from "../../../src/booking/api/availability-api.ts";
import {
  createStaffBooking,
  getStaffBookings,
  updateStaffBooking,
} from "../../../src/booking/api/bookings-api.ts";
import { searchHikers } from "../../../src/booking/api/hikers-api.ts";
import { ApiError } from "../../../src/shared/api/client.ts";
import type { StaffBooking } from "../../../src/booking/types/booking.ts";
import type { HikerMatch } from "../../../src/booking/types/hiker.ts";

// Only the calls to the backend are replaced: the page and the creation flow are the real ones
vi.mock("../../../src/booking/api/bookings-api.ts", () => ({
  getStaffBookings: vi.fn(),
  createStaffBooking: vi.fn(),
  updateStaffBooking: vi.fn(),
}));
vi.mock("../../../src/booking/api/availability-api.ts", () => ({
  getAvailability: vi.fn(),
}));
vi.mock("../../../src/booking/api/hikers-api.ts", () => ({
  searchHikers: vi.fn(),
  createHiker: vi.fn(),
}));

const TODAY = "2026-11-04"; // a Wednesday
const TOMORROW = "2026-11-05";

const mario: HikerMatch = {
  id: 7,
  name: "Mario",
  surname: "Rossi",
  email: "mario.rossi@example.com",
  phoneNumber: "+393331234567",
};

function reservation(overrides: Partial<StaffBooking> = {}): StaffBooking {
  return {
    bookingId: 12,
    status: "PLACED",
    partySize: 2,
    description: "Table near the window",
    allergens: [{ id: 3, name: "Peanuts" }],
    date: "2026-11-05",
    slot: { id: 1, from: "19:00", to: "21:00" },
    hiker: { id: 7, name: "Mario", surname: "Rossi", phoneNumber: null, email: null },
    tables: [{ id: 3, code: "T3", seats: 2 }],
    ...overrides,
  };
}

const anna = reservation({
  bookingId: 13,
  status: "CANCELED",
  partySize: 1,
  description: null,
  allergens: [],
  date: "2026-11-06",
  slot: { id: 2, from: "12:00", to: "14:00" },
  hiker: { id: 8, name: "Anna", surname: null, phoneNumber: null, email: null },
  tables: [],
});

function renderPage(path = "/employee/reservations") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ManageReservationsPage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const row = (id: number) => screen.findByRole("listitem", { name: `Reservation #${id}` });
const newReservation = () => screen.getByRole("region", { name: "New reservation" });

describe("ManageReservationsPage (MH-249)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Only the clock is fixed: the timers of the hiker search keep running
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 4, 12, 0));
    vi.mocked(getAvailability).mockResolvedValue({
      date: TODAY,
      partySize: 2,
      slots: [
        {
          slotId: 1,
          from: "19:00",
          to: "21:00",
          availableSeats: 6,
          available: true,
          tables: [{ tableId: 3, code: "T3", freeSeats: 6 }],
          allocation: null,
        },
      ],
    });
    vi.mocked(searchHikers).mockResolvedValue([mario]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("list", () => {
    it("asks for the reservations of today", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([]);
      renderPage();

      expect(screen.getByRole("heading", { name: "Manage reservations" })).toBeInTheDocument();
      expect(screen.getByLabelText("Day")).toHaveValue(TODAY);
      expect(getStaffBookings).toHaveBeenCalledWith(TODAY, TODAY);
    });

    it("moves to the next and previous day with the day bar, and loads that day", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([]);
      const user = renderPage();
      await screen.findByText("No reservations yet");

      await user.click(screen.getByRole("button", { name: "Next day" }));
      expect(getStaffBookings).toHaveBeenLastCalledWith(TOMORROW, TOMORROW);
      expect(await screen.findByText("No reservations yet")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Previous day" }));
      expect(getStaffBookings).toHaveBeenLastCalledWith(TODAY, TODAY);
    });

    it("says it is loading while another day is loading, not the old day's reservations", async () => {
      vi.mocked(getStaffBookings)
        .mockResolvedValueOnce([reservation()])
        .mockReturnValueOnce(new Promise(() => {}));
      const user = renderPage();
      await row(12);

      await user.click(screen.getByRole("button", { name: "Next day" }));

      expect(screen.getByRole("status")).toHaveTextContent("Loading reservations…");
      expect(screen.queryByRole("listitem", { name: "Reservation #12" })).not.toBeInTheDocument();
    });

    it("opens on the day of the link (?date=), like Manage slots", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([]);
      renderPage("/employee/reservations?date=2026-11-20");

      expect(screen.getByLabelText("Day")).toHaveValue("2026-11-20");
      expect(getStaffBookings).toHaveBeenCalledWith("2026-11-20", "2026-11-20");
    });

    it("says it is loading until the reservations arrive", async () => {
      vi.mocked(getStaffBookings).mockReturnValue(new Promise(() => {}));
      renderPage();

      expect(screen.getByRole("status")).toHaveTextContent("Loading reservations…");
    });

    it("shows each reservation with id, hiker, date and slot, party, tables, notes, allergens and status", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      renderPage();

      const mario = await row(12);
      expect(within(mario).getByText("#12")).toBeInTheDocument();
      expect(within(mario).getByText("Mario Rossi")).toBeInTheDocument();
      expect(within(mario).getByText("Thu 5 Nov, 19:00–21:00")).toBeInTheDocument();
      expect(within(mario).getByText("2 people")).toBeInTheDocument();
      expect(within(mario).getByText("T3 · 2 seats")).toBeInTheDocument();
      expect(within(mario).getByText("Table near the window")).toBeInTheDocument();
      expect(within(mario).getByRole("list", { name: "Allergens" })).toHaveTextContent("Peanuts");
      expect(within(mario).getByText("Booked")).toBeInTheDocument();
    });

    it("marks a canceled reservation clearly", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation(), anna]);
      renderPage();

      const canceled = await row(13);
      expect(within(canceled).getByText("Canceled")).toBeInTheDocument();
      expect(within(canceled).getByText("Anna")).toBeInTheDocument();
      expect(within(canceled).getByText("No tables")).toBeInTheDocument();
      expect(within(await row(12)).queryByText("Canceled")).not.toBeInTheDocument();
    });

    it("says when there are no reservations", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([]);
      renderPage();

      expect(await screen.findByText("No reservations yet")).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Reservations" })).not.toBeInTheDocument();
    });

    it("shows when the reservations cannot be loaded, and loads them again with Retry", async () => {
      vi.mocked(getStaffBookings)
        .mockRejectedValueOnce(new ApiError(500, "Server unavailable"))
        .mockResolvedValueOnce([reservation()]);
      const user = renderPage();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Could not load the reservations: Server unavailable");

      await user.click(within(alert).getByRole("button", { name: "Retry" }));

      expect(await row(12)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(getStaffBookings).toHaveBeenCalledTimes(2);
    });
  });

  describe("search", () => {
    it("filters the list as staff type, ignoring case", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation(), anna]);
      const user = renderPage();
      await row(12);

      await user.type(screen.getByRole("searchbox", { name: "Search reservations" }), "ANNA");

      expect(screen.getByRole("listitem", { name: "Reservation #13" })).toBeInTheDocument();
      expect(screen.queryByRole("listitem", { name: "Reservation #12" })).not.toBeInTheDocument();
    });

    it("finds a reservation by its id", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation(), anna]);
      const user = renderPage();
      await row(12);

      await user.type(screen.getByRole("searchbox", { name: "Search reservations" }), "#12");

      expect(screen.getByRole("listitem", { name: "Reservation #12" })).toBeInTheDocument();
      expect(screen.queryByRole("listitem", { name: "Reservation #13" })).not.toBeInTheDocument();
    });

    it("says when nothing matches, and shows everything again when the search is cleared", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation(), anna]);
      const user = renderPage();
      await row(12);
      const search = screen.getByRole("searchbox", { name: "Search reservations" });

      await user.type(search, "verdi");
      expect(screen.getByText("No reservations match your search")).toBeInTheDocument();

      await user.clear(search);
      expect(screen.getAllByRole("listitem", { name: /Reservation #/ })).toHaveLength(2);
    });
  });

  describe("creating a reservation", () => {
    it("shows the New reservation form next to the list, always open, on today", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([]);
      renderPage();

      const form = newReservation();
      expect(within(form).getByRole("heading", { name: "New reservation" })).toBeInTheDocument();
      expect(within(form).getByLabelText("People")).toBeInTheDocument();
      expect(getAvailability).toHaveBeenLastCalledWith(TODAY, 2);
      expect(screen.queryByRole("button", { name: "Create a new reservation" })).not.toBeInTheDocument();
    });

    it("books on the day chosen at the top, without a second day field", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([]);
      const user = renderPage();
      await screen.findByText("No reservations yet");

      await user.click(screen.getByRole("button", { name: "Next day" }));

      expect(screen.getAllByLabelText("Day")).toHaveLength(1);
      expect(getAvailability).toHaveBeenLastCalledWith(TOMORROW, 2);

      await user.click(screen.getByRole("button", { name: "Previous day" }));
      expect(getAvailability).toHaveBeenLastCalledWith(TODAY, 2);
    });

    it("can create a reservation even when the list could not be loaded", async () => {
      vi.mocked(getStaffBookings).mockRejectedValue(new ApiError(500, "Server unavailable"));
      const user = renderPage();
      await screen.findByRole("alert");

      await user.click(await within(newReservation()).findByRole("button", { name: /19:00–21:00/ }));

      expect(within(newReservation()).getByLabelText("Name, phone or email")).toBeInTheDocument();
    });

    it("loads the list again after a reservation, so it shows the new one", async () => {
      const created = reservation({ bookingId: 20, description: null, allergens: [] });
      vi.mocked(getStaffBookings).mockResolvedValueOnce([]).mockResolvedValueOnce([created]);
      vi.mocked(createStaffBooking).mockResolvedValue({
        status: "PLACED",
        userId: 7,
        slotId: 1,
        partySize: 2,
        reservations: [{ reservationId: 31, tableId: 3, seats: 2 }],
      });
      const user = renderPage();
      expect(await screen.findByText("No reservations yet")).toBeInTheDocument();

      await user.click(await screen.findByRole("button", { name: /19:00–21:00/ }));
      await user.type(screen.getByLabelText("Name, phone or email"), "rossi");
      await user.click(await screen.findByRole("button", { name: /Mario Rossi/ }));
      await user.click(screen.getByRole("button", { name: "Reserve" }));

      expect(await screen.findByText("✓ Reservation confirmed")).toBeInTheDocument();
      expect(await row(20)).toBeInTheDocument();
      expect(getStaffBookings).toHaveBeenCalledTimes(2);
      expect(screen.queryByText("No reservations yet")).not.toBeInTheDocument();
    });
  });

  // MH-240: staff change the party size, allergies and notes of a placed reservation
  describe("edit", () => {
    const editButton = (id: number) => screen.getByRole("button", { name: `Edit reservation #${id}` });
    const requirements = /specify allergies, intolerances or notes/i;
    const hasRequirements = /the hiker has allergies/i;
    const editForm = (id: number) => screen.getByRole("group", { name: `Edit reservation #${id}` });

    it("offers Edit only for placed reservations", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation(), anna]);
      renderPage();
      await row(12);

      expect(editButton(12)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Edit reservation #13" })).not.toBeInTheDocument();
    });

    it("opens the form filled with the reservation, and Cancel closes it without saving", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      const user = renderPage();
      await row(12);

      await user.click(editButton(12));
      const form = editForm(12);
      expect(within(form).getByLabelText("People")).toHaveValue(2);
      expect(within(form).getByLabelText(requirements)).toHaveValue("Table near the window");
      expect(within(form).getByRole("checkbox", { name: hasRequirements })).toBeChecked();
      // the row does not offer Edit twice
      expect(screen.queryByRole("button", { name: "Edit reservation #12" })).not.toBeInTheDocument();

      await user.click(within(form).getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("group", { name: "Edit reservation #12" })).not.toBeInTheDocument();
      expect(updateStaffBooking).not.toHaveBeenCalled();
    });

    it("sends only the changes and shows the updated row without loading the list again", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      vi.mocked(updateStaffBooking).mockResolvedValue(
        reservation({
          partySize: 4,
          description: "Gluten intolerance",
          tables: [{ id: 4, code: "T4", seats: 4 }],
        }),
      );
      const user = renderPage();
      await row(12);

      await user.click(editButton(12));
      const form = editForm(12);
      await user.clear(within(form).getByLabelText("People"));
      await user.type(within(form).getByLabelText("People"), "4");
      await user.clear(within(form).getByLabelText(requirements));
      await user.type(within(form).getByLabelText(requirements), " Gluten intolerance ");
      await user.click(within(form).getByRole("button", { name: "Save changes" }));

      expect(updateStaffBooking).toHaveBeenCalledWith(12, { partySize: 4, description: "Gluten intolerance" });
      const updated = await row(12);
      expect(await within(updated).findByText("4 people")).toBeInTheDocument();
      expect(within(updated).getByText("T4 · 4 seats")).toBeInTheDocument();
      expect(within(updated).getByText("Gluten intolerance")).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Edit reservation #12" })).not.toBeInTheDocument();
      expect(getStaffBookings).toHaveBeenCalledTimes(1);
    });

    it("removes the notes when the box is unticked", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      vi.mocked(updateStaffBooking).mockResolvedValue(reservation({ description: null }));
      const user = renderPage();
      await row(12);

      await user.click(editButton(12));
      const form = editForm(12);
      await user.click(within(form).getByRole("checkbox", { name: hasRequirements }));
      await user.click(within(form).getByRole("button", { name: "Save changes" }));

      expect(updateStaffBooking).toHaveBeenCalledWith(12, { description: null });
    });

    it("says so when nothing changed, and does not call the backend", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      const user = renderPage();
      await row(12);

      await user.click(editButton(12));
      await user.click(within(editForm(12)).getByRole("button", { name: "Save changes" }));

      expect(screen.getByRole("alert")).toHaveTextContent("You haven't changed anything yet.");
      expect(updateStaffBooking).not.toHaveBeenCalled();
    });

    it("shows the message of the backend when a bigger party does not fit, and keeps the form open", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      vi.mocked(updateStaffBooking).mockRejectedValue(
        new ApiError(409, "Not enough available seats for this time slot"),
      );
      const user = renderPage();
      await row(12);

      await user.click(editButton(12));
      const form = editForm(12);
      await user.clear(within(form).getByLabelText("People"));
      await user.type(within(form).getByLabelText("People"), "12");
      await user.click(within(form).getByRole("button", { name: "Save changes" }));

      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Not enough available seats for this time slot",
      );
      expect(within(form).getByLabelText("People")).toHaveValue(12);
      expect(within(form).getByRole("button", { name: "Save changes" })).toBeEnabled();
    });

    it("does not accept a party size of 0", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      const user = renderPage();
      await row(12);

      await user.click(editButton(12));
      const form = editForm(12);
      await user.clear(within(form).getByLabelText("People"));
      await user.click(within(form).getByRole("button", { name: "Save changes" }));

      expect(within(form).getByRole("alert")).toHaveTextContent("Party size must be between 1 and 20.");
      expect(updateStaffBooking).not.toHaveBeenCalled();
    });
  });
});
