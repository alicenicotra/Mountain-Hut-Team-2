import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MyBookingsPage from "../../../src/booking/pages/MyBookingsPage.tsx";
import { getMyBookings } from "../../../src/booking/api/bookings-api.ts";
import { getTables } from "../../../src/slots/api/slots-api.ts";
import { getAllergens } from "../../../src/booking/api/allergens-api.ts";

// MH-269: the page also loads the waiting list; empty here
vi.mock("../../../src/booking/api/waiting-list-api.ts", () => ({
  getMyWaitingList: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../../src/booking/api/bookings-api.ts", () => ({
  getMyBookings: vi.fn(),
  cancelBooking: vi.fn(),
  changeBooking: vi.fn(),
}));

vi.mock("../../../src/slots/api/slots-api.ts", () => ({
  getTables: vi.fn(),
}));

vi.mock("../../../src/booking/api/allergens-api.ts", () => ({
  getAllergens: vi.fn(),
}));

describe("MyBookingsPage load error and change panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTables).mockResolvedValue([{ id: 1, code: "T1", seats: 4 }]);
    vi.mocked(getAllergens).mockResolvedValue([]);
  });

  it("displays an error alert if getMyBookings fails", async () => {
    vi.mocked(getMyBookings).mockRejectedValue(new Error("Load failed"));

    render(
      <MemoryRouter>
        <MyBookingsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your bookings: Load failed");
  });

  it("opens and closes ChangeBookingPanel when Change and Cancel are clicked", async () => {
    const user = userEvent.setup();
    const future = new Date(Date.now() + 7 * 86_400_000);
    const yyyy = future.getFullYear();
    const mm = String(future.getMonth() + 1).padStart(2, "0");
    const dd = String(future.getDate()).padStart(2, "0");

    vi.mocked(getMyBookings).mockResolvedValue([
      {
        id: 10,
        date: `${yyyy}-${mm}-${dd}`,
        slotId: 5,
        from: "12:00",
        to: "14:00",
        partySize: 2,
        status: "PLACED",
        createdAt: new Date().toISOString().replace("T", " ").slice(0, 19),
        reservations: [{ reservationId: 10, tableId: 1, seats: 2 }],
        allergens: [{ id: 1, name: "Dairy" }],
        description: "Near window",
      },
    ]);

    render(
      <MemoryRouter>
        <MyBookingsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Allergens: Dairy/i)).toBeInTheDocument();
    expect(screen.getByText(/Notes: Near window/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });
});
