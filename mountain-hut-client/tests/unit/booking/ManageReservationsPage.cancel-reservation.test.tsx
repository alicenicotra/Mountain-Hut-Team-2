import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ManageReservationsPage from "../../../src/booking/pages/ManageReservationsPage.tsx";
import { getAvailability } from "../../../src/booking/api/availability-api.ts";
import { cancelStaffBooking, getStaffBookings } from "../../../src/booking/api/bookings-api.ts";
import { AuthContext, type AuthContextValue } from "../../../src/auth/context/auth-context.ts";
import type { UserType } from "../../../src/auth/types/auth.ts";
import { ApiError } from "../../../src/shared/api/client.ts";
import type { StaffBooking } from "../../../src/booking/types/booking.ts";

// Only the calls to the backend are replaced: the page, the list and the dialog are the real ones
vi.mock("../../../src/booking/api/bookings-api.ts", () => ({
  getStaffBookings: vi.fn(),
  createStaffBooking: vi.fn(),
  updateStaffBooking: vi.fn(),
  cancelStaffBooking: vi.fn(),
}));
vi.mock("../../../src/booking/api/availability-api.ts", () => ({
  getAvailability: vi.fn(),
}));
vi.mock("../../../src/booking/api/hikers-api.ts", () => ({
  searchHikers: vi.fn(),
  createHiker: vi.fn(),
}));

const TODAY = "2026-11-04";

function reservation(overrides: Partial<StaffBooking> = {}): StaffBooking {
  return {
    bookingId: 12,
    status: "PLACED",
    partySize: 2,
    description: null,
    allergens: [],
    date: TODAY,
    slot: { id: 1, from: "19:00", to: "21:00" },
    hiker: { id: 7, name: "Mario", surname: "Rossi", phoneNumber: null, email: "mario.rossi@example.com" },
    tables: [{ id: 3, code: "T3", seats: 2 }],
    ...overrides,
  };
}

const lunch = reservation({ bookingId: 14, slot: { id: 2, from: "11:00", to: "13:00" } }); // started at 11:00
const canceled = reservation({ bookingId: 13, status: "CANCELED", tables: [] });
const fulfilled = reservation({ bookingId: 15, status: "FULFILLED" });
const anna = reservation({ bookingId: 16, hiker: { id: 8, name: "Anna", surname: null, phoneNumber: null, email: null } });

// A backend answer that arrives only when the test says so
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function renderPage(type: UserType | null = "WARDEN") {
  const auth: AuthContextValue = {
    user: type && {
      id: 1,
      email: "staff@example.com",
      name: "Staff",
      surname: "Member",
      phoneNumber: "",
      type,
    },
    loading: false,
    login: async () => {
      throw new Error("not used");
    },
    logout: async () => {},
    refreshUser: async () => null,
  };
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={["/employee/reservations"]}>
        <ManageReservationsPage />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return userEvent.setup();
}

const row = (id: number) => screen.findByRole("listitem", { name: `Reservation #${id}` });
const cancelButton = (id: number) => screen.queryByRole("button", { name: `Cancel reservation #${id}` });
const dialog = () => screen.getByRole("alertdialog");
const reasonField = () => within(dialog()).getByLabelText("Reason for the hiker (optional)");

async function openDialog(user: ReturnType<typeof userEvent.setup>, id = 12) {
  await row(id);
  await user.click(cancelButton(id)!);
  return dialog();
}

// Story MH-15: the warden cancels a reservation, with an optional reason for the hiker
describe("ManageReservationsPage, cancel a reservation (story MH-15)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    // noon at the hut (Rome, UTC+1 in November), whatever the time zone of the machine
    vi.setSystemTime(new Date("2026-11-04T12:00:00+01:00"));
    vi.mocked(getAvailability).mockResolvedValue({ date: TODAY, partySize: 2, slots: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("who and what can be canceled", () => {
    it("offers Cancel to the warden next to Edit", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      renderPage("WARDEN");

      const mario = await row(12);
      expect(within(mario).getByRole("button", { name: "Edit reservation #12" })).toBeInTheDocument();
      expect(within(mario).getByRole("button", { name: "Cancel reservation #12" })).toHaveTextContent("Cancel");
    });

    it.each<UserType | null>(["EMPLOYEE", null])("does not offer Cancel to %s: deletion is for the warden only", async (type) => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      renderPage(type);

      const mario = await row(12);
      expect(within(mario).getByRole("button", { name: "Edit reservation #12" })).toBeInTheDocument();
      expect(cancelButton(12)).not.toBeInTheDocument();
    });

    it("offers Cancel only for placed reservations whose slot has not started", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation(), lunch, canceled, fulfilled]);
      renderPage();
      await row(12);

      expect(cancelButton(12)).toBeInTheDocument();
      expect(cancelButton(13)).not.toBeInTheDocument();
      expect(cancelButton(14)).not.toBeInTheDocument();
      expect(cancelButton(15)).not.toBeInTheDocument();
    });

    it("hides Cancel while the reservation is being edited", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      const user = renderPage();
      await row(12);

      await user.click(screen.getByRole("button", { name: "Edit reservation #12" }));

      expect(cancelButton(12)).not.toBeInTheDocument();
    });
  });

  describe("confirmation", () => {
    it("asks for confirmation with the hiker, day, slot and party, and an empty optional reason", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      const user = renderPage();

      const box = await openDialog(user);

      expect(within(box).getByRole("heading", { name: "Cancel reservation #12?" })).toBeInTheDocument();
      expect(box).toHaveTextContent("Mario Rossi, Wed 4 Nov, 19:00–21:00 · 2 people.");
      expect(box).toHaveTextContent("The seats become free and the hiker is notified.");
      expect(reasonField()).toHaveValue("");
      expect(reasonField()).toHaveAttribute("maxLength", "500");
      expect(within(box).getByRole("button", { name: "Keep reservation" })).toHaveFocus();
      expect(cancelStaffBooking).not.toHaveBeenCalled();
    });

    it("does nothing when the warden keeps the reservation", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      const user = renderPage();
      const box = await openDialog(user);

      await user.click(within(box).getByRole("button", { name: "Keep reservation" }));

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(cancelStaffBooking).not.toHaveBeenCalled();
      expect(within(await row(12)).getByText("Booked")).toBeInTheDocument();
    });

    it("reaches the reason with Tab, and starts with an empty reason when opened again", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      const user = renderPage();
      const box = await openDialog(user);

      await user.tab({ shift: true });
      expect(reasonField()).toHaveFocus();
      await user.keyboard("Storm");
      expect(within(box).getByText("5/500")).toBeInTheDocument();

      await user.keyboard("{Escape}");
      await user.click(cancelButton(12)!);
      expect(reasonField()).toHaveValue("");
    });
  });

  describe("cancellation", () => {
    it("sends the reason and shows the canceled row without loading the list again", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      vi.mocked(cancelStaffBooking).mockResolvedValue({ ...canceled, bookingId: 12 });
      const user = renderPage();
      const box = await openDialog(user);

      await user.type(reasonField(), "The hut must close because of a storm");
      await user.click(within(box).getByRole("button", { name: "Yes, cancel reservation" }));

      expect(cancelStaffBooking).toHaveBeenCalledWith(12, "The hut must close because of a storm");
      expect(await screen.findByRole("status")).toHaveTextContent("Reservation #12 canceled. The hiker is notified.");
      const mario = await row(12);
      expect(within(mario).getByText("Canceled")).toBeInTheDocument();
      expect(within(mario).getByText("No tables")).toBeInTheDocument();
      expect(cancelButton(12)).not.toBeInTheDocument();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(getStaffBookings).toHaveBeenCalledTimes(1);
    });

    it("cancels without a reason too", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      vi.mocked(cancelStaffBooking).mockResolvedValue({ ...canceled, bookingId: 12 });
      const user = renderPage();
      const box = await openDialog(user);

      await user.click(within(box).getByRole("button", { name: "Yes, cancel reservation" }));

      expect(cancelStaffBooking).toHaveBeenCalledWith(12, "");
      expect(await screen.findByRole("status")).toHaveTextContent("Reservation #12 canceled.");
    });

    it("says it is canceling while waiting for the backend", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      vi.mocked(cancelStaffBooking).mockReturnValue(new Promise(() => {}));
      const user = renderPage();
      const box = await openDialog(user);

      await user.click(within(box).getByRole("button", { name: "Yes, cancel reservation" }));

      const button = cancelButton(12)!;
      expect(button).toHaveTextContent("Canceling…");
      expect(button).toBeDisabled();
    });

    it("shows the message of the backend when the cancellation fails, and keeps the reservation", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      vi.mocked(cancelStaffBooking).mockRejectedValue(new ApiError(409, "The time slot has already started"));
      const user = renderPage();
      const box = await openDialog(user);

      await user.click(within(box).getByRole("button", { name: "Yes, cancel reservation" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not cancel reservation #12: The time slot has already started",
      );
      expect(within(await row(12)).getByText("Booked")).toBeInTheDocument();
      expect(cancelButton(12)).toBeEnabled();
    });

    it("clears the message when another day is chosen", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation()]);
      vi.mocked(cancelStaffBooking).mockRejectedValue(new ApiError(500, "Server unavailable"));
      const user = renderPage();
      const box = await openDialog(user);
      await user.click(within(box).getByRole("button", { name: "Yes, cancel reservation" }));
      await screen.findByRole("alert");

      await user.click(screen.getByRole("button", { name: "Next day" }));

      expect(screen.queryByText(/Could not cancel reservation/)).not.toBeInTheDocument();
    });

    // PR #144 review: a second cancellation used to overwrite the first one
    it("cancels one reservation at a time: the other Cancel buttons wait until the first one ends", async () => {
      vi.mocked(getStaffBookings).mockResolvedValue([reservation(), anna]);
      const first = deferred<StaffBooking>();
      vi.mocked(cancelStaffBooking).mockReturnValueOnce(first.promise);
      const user = renderPage();
      const box = await openDialog(user);
      await user.click(within(box).getByRole("button", { name: "Yes, cancel reservation" }));

      expect(cancelButton(12)).toHaveTextContent("Canceling…");
      expect(cancelButton(12)).toBeDisabled();
      expect(cancelButton(16)).toHaveTextContent("Cancel");
      expect(cancelButton(16)).toBeDisabled();

      await act(async () => first.resolve({ ...canceled, bookingId: 12 }));

      expect(cancelButton(12)).not.toBeInTheDocument();
      expect(cancelButton(16)).toBeEnabled();
      expect(cancelStaffBooking).toHaveBeenCalledTimes(1);

      vi.mocked(cancelStaffBooking).mockResolvedValueOnce({ ...anna, status: "CANCELED", tables: [] });
      await user.click(cancelButton(16)!);
      await user.click(within(dialog()).getByRole("button", { name: "Yes, cancel reservation" }));

      expect(cancelStaffBooking).toHaveBeenLastCalledWith(16, "");
      expect(await screen.findByRole("status")).toHaveTextContent("Reservation #16 canceled.");
    });

    // PR #144 review: a late answer used to show its notice on the day chosen meanwhile
    it("does not show the outcome of a cancellation on another day chosen while it was pending", async () => {
      const nextDay = reservation({ bookingId: 20, date: "2026-11-05" });
      vi.mocked(getStaffBookings).mockResolvedValueOnce([reservation()]).mockResolvedValueOnce([nextDay]);
      const pending = deferred<StaffBooking>();
      vi.mocked(cancelStaffBooking).mockReturnValueOnce(pending.promise);
      const user = renderPage();
      const box = await openDialog(user);
      await user.click(within(box).getByRole("button", { name: "Yes, cancel reservation" }));

      await user.click(screen.getByRole("button", { name: "Next day" }));
      await row(20);
      expect(cancelButton(20)).toBeDisabled();
      await act(async () => pending.resolve({ ...canceled, bookingId: 12 }));

      // the answer has arrived: the buttons work again, but the notice belongs to the other day
      await waitFor(() => expect(cancelButton(20)).toBeEnabled());
      expect(screen.queryByText(/Reservation #12 canceled/)).not.toBeInTheDocument();
    });
  });
});
