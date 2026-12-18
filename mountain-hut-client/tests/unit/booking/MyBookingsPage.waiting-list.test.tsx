import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyBookingsPage from "../../../src/booking/pages/MyBookingsPage.tsx";
import { getMyBookings } from "../../../src/booking/api/bookings-api.ts";
import {
  acceptOffer,
  declineOffer,
  getMyWaitingList,
  withdrawFromWaitingList,
} from "../../../src/booking/api/waiting-list-api.ts";
import type { MyBooking } from "../../../src/booking/types/booking.ts";
import type { WaitingListEntry } from "../../../src/booking/types/waiting-list.ts";
import { ApiError } from "../../../src/shared/api/client.ts";
import { shiftDate, todayString } from "../../../src/shared/utils/date.ts";

vi.mock("../../../src/booking/api/bookings-api.ts", () => ({
  getMyBookings: vi.fn(),
  cancelBooking: vi.fn(),
}));
vi.mock("../../../src/slots/api/slots-api.ts", () => ({ getTables: vi.fn().mockResolvedValue([]) }));
vi.mock("../../../src/booking/api/waiting-list-api.ts", () => ({
  getMyWaitingList: vi.fn(),
  withdrawFromWaitingList: vi.fn(),
  acceptOffer: vi.fn(),
  declineOffer: vi.fn(),
}));

const DAY = shiftDate(todayString(), 5);
const HOUR = 60 * 60 * 1000;

function entry(overrides: Partial<WaitingListEntry> = {}): WaitingListEntry {
  return {
    id: 7, slotId: 12, date: DAY, from: "19:00", to: "21:00", partySize: 4,
    status: "WAITING", offerExpiresAt: null, createdAt: "2026-12-14T10:00:00.000Z",
    ...overrides,
  };
}

const offer = (overrides: Partial<WaitingListEntry> = {}) =>
  entry({ id: 8, from: "12:00", to: "14:00", status: "OFFERED", offerExpiresAt: new Date(Date.now() + 3 * HOUR).toISOString(), ...overrides });

function booking(overrides: Partial<MyBooking> = {}): MyBooking {
  return {
    id: 3, date: shiftDate(todayString(), 6), slotId: 20, from: "12:00", to: "14:00", partySize: 2,
    status: "PLACED", createdAt: "2026-12-10 10:00:00", reservations: [],
    ...overrides,
  };
}

function renderPage(url = "/my-bookings") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <MyBookingsPage />
    </MemoryRouter>,
  );
}

const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });
const panel = () => screen.getByRole("tabpanel");
const card = (time: string) => screen.getByRole("listitem", { name: new RegExp(`Waiting list, .*${time}`) });

// MH-269 (story MH-16): bookings, waiting list and past bookings in three tabs
describe("MyBookingsPage tabs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getMyBookings).mockResolvedValue([]);
    vi.mocked(getMyWaitingList).mockResolvedValue([]);
  });

  it("shows no tabs when there is nothing at all", async () => {
    renderPage();

    expect(await screen.findByText("You don't have any bookings yet.")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("opens on Upcoming, with a count on every tab", async () => {
    vi.mocked(getMyBookings).mockResolvedValue([booking(), booking({ id: 4, date: "2020-01-01", status: "FULFILLED" })]);
    vi.mocked(getMyWaitingList).mockResolvedValue([entry(), entry({ id: 9, from: "21:00", to: "22:00" })]);
    renderPage();

    expect(await screen.findByRole("tab", { name: /^Upcoming/ })).toHaveAttribute("aria-selected", "true");
    expect(tab("Upcoming")).toHaveTextContent("1");
    expect(tab("Waiting list")).toHaveTextContent("2");
    expect(tab("Past")).toHaveTextContent("1");
    expect(panel()).toHaveAccessibleName("Upcoming bookings");
    expect(within(panel()).getByText("Confirmed")).toBeInTheDocument();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
  });

  it("shows one list at a time", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyBookings).mockResolvedValue([booking(), booking({ id: 4, date: "2020-01-01", status: "CANCELED" })]);
    vi.mocked(getMyWaitingList).mockResolvedValue([entry()]);
    renderPage();

    await user.click(await screen.findByRole("tab", { name: /^Waiting list/ }));
    expect(tab("Waiting list")).toHaveAttribute("aria-selected", "true");
    expect(within(panel()).getByText("Waiting list")).toBeInTheDocument();
    expect(screen.queryByText("Confirmed")).not.toBeInTheDocument();

    await user.click(tab("Past"));
    expect(within(panel()).getByText("Cancelled")).toBeInTheDocument();
    expect(screen.queryByText(/Not booked yet/)).not.toBeInTheDocument();
  });

  it("opens on the first tab that has something", async () => {
    vi.mocked(getMyWaitingList).mockResolvedValue([entry()]);
    renderPage();

    expect(await screen.findByRole("tab", { name: /^Waiting list/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText("You don't have any bookings yet.")).not.toBeInTheDocument();
  });

  it("opens the tab named in the address", async () => {
    vi.mocked(getMyBookings).mockResolvedValue([booking()]);
    vi.mocked(getMyWaitingList).mockResolvedValue([entry()]);
    renderPage("/my-bookings?tab=waiting-list");

    expect(await screen.findByRole("tab", { name: /^Waiting list/ })).toHaveAttribute("aria-selected", "true");
  });

  it("says when a tab is empty", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyBookings).mockResolvedValue([booking()]);
    renderPage();

    await user.click(await screen.findByRole("tab", { name: /^Waiting list/ }));
    expect(within(panel()).getByText(/You're not on any waiting list/)).toBeInTheDocument();
    expect(within(panel()).getByRole("link", { name: "Book a table" })).toHaveAttribute("href", "/booking");

    await user.click(tab("Past"));
    expect(within(panel()).getByText("No past or cancelled bookings.")).toBeInTheDocument();
  });
});

describe("MyBookingsPage waiting list offers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getMyBookings).mockResolvedValue([booking()]);
  });

  it("points out an offer from any other tab", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyWaitingList).mockResolvedValue([entry(), offer({ offerExpiresAt: "2026-12-18T13:30:00.000Z" })]);
    // a fixed "now" before the deadline; only Date is faked, so user events still run
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));
    renderPage();

    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent(/Seats are free for you on .*, 12:00–14:00/);
    // 13:30 UTC is 14:30 at the hut
    expect(banner).toHaveTextContent("Accept by Fri 18 Dec, 14:30, or the seats go to the next hiker.");

    await user.click(within(banner).getByRole("button", { name: "See the offer" }));
    expect(tab("Waiting list")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("counts several offers and shows the first deadline", async () => {
    vi.mocked(getMyWaitingList).mockResolvedValue([
      offer({ offerExpiresAt: new Date(Date.now() + 5 * HOUR).toISOString() }),
      offer({ id: 9, from: "19:00", to: "21:00", offerExpiresAt: new Date(Date.now() + 2 * HOUR).toISOString() }),
    ]);
    renderPage();

    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("You have 2 offers from the waiting list");
    expect(banner).toHaveTextContent(/The first one expires by/);
    expect(within(banner).getByRole("button", { name: "See the offers" })).toBeInTheDocument();
  });

  it("lists offers first, with how long the seats are held", async () => {
    vi.mocked(getMyWaitingList).mockResolvedValue([
      entry({ description: "High chair", allergens: [{ id: 1, name: "Gluten" }] }),
      offer(),
    ]);
    renderPage("/my-bookings?tab=waiting-list");

    const items = await within(await screen.findByRole("tabpanel")).findAllByRole("listitem");
    expect(items[0]).toHaveAccessibleName(/12:00–14:00/);
    expect(items[1]).toHaveAccessibleName(/19:00–21:00/);

    expect(within(card("12:00")).getByText("Seats offered")).toBeInTheDocument();
    expect(within(card("12:00")).getByText(/Seats are held for you until/)).toBeInTheDocument();
    const waiting = card("19:00");
    expect(within(waiting).getByText(/19:00–21:00 · 4 people/)).toBeInTheDocument();
    expect(within(waiting).getByText("Notes: High chair")).toBeInTheDocument();
    expect(within(waiting).getByText("Allergens: Gluten")).toBeInTheDocument();
    expect(within(waiting).getByText(/Not booked yet/)).toBeInTheDocument();
  });

  it("does not offer an expired offer", async () => {
    vi.mocked(getMyWaitingList).mockResolvedValue([offer({ offerExpiresAt: new Date(Date.now() - HOUR).toISOString() })]);
    renderPage("/my-bookings?tab=waiting-list");

    expect(await screen.findByText("This offer has expired.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("stops offering the seats when the deadline passes while the page is open", async () => {
    vi.useFakeTimers();
    vi.mocked(getMyWaitingList).mockResolvedValue([
      offer({ offerExpiresAt: new Date(Date.now() + HOUR).toISOString() }),
      offer({ id: 9, from: "19:00", to: "21:00", offerExpiresAt: new Date(Date.now() + 2 * HOUR).toISOString() }),
    ]);
    renderPage("/my-bookings?tab=waiting-list");
    const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    await advance(HOUR - 1000);
    expect(screen.getAllByRole("button", { name: "Accept" })).toHaveLength(2);

    await advance(1000);
    expect(within(card("12:00")).getByText("This offer has expired.")).toBeInTheDocument();
    expect(within(card("12:00")).queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    expect(within(card("19:00")).getByRole("button", { name: "Accept" })).toBeInTheDocument();

    await advance(HOUR); // then the second one
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
  });

  it("removes the offer banner at the deadline", async () => {
    vi.useFakeTimers();
    vi.mocked(getMyWaitingList).mockResolvedValue([offer({ offerExpiresAt: new Date(Date.now() + HOUR).toISOString() })]);
    renderPage();

    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("status")).toHaveTextContent(/Seats are free for you/);
    await act(() => vi.advanceTimersByTimeAsync(HOUR));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("accepts an offer, then shows the new booking in Upcoming", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyWaitingList).mockResolvedValue([offer()]);
    vi.mocked(getMyBookings)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([booking({ id: 30, date: DAY, slotId: 12 })]);
    vi.mocked(acceptOffer).mockResolvedValue({ status: "PLACED", userId: 1, slotId: 12, partySize: 4, reservations: [] });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Accept" }));

    expect(acceptOffer).toHaveBeenCalledWith(8);
    expect(await screen.findByText("Offer accepted: your booking is confirmed.")).toBeInTheDocument();
    expect(tab("Upcoming")).toHaveAttribute("aria-selected", "true");
    expect(await within(panel()).findByText("Confirmed")).toBeInTheDocument();
    expect(tab("Waiting list")).toHaveTextContent("0");
    expect(getMyBookings).toHaveBeenCalledTimes(2);
  });

  it("declines an offer after confirmation", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyWaitingList).mockResolvedValue([offer()]);
    vi.mocked(declineOffer).mockResolvedValue({ id: 8, status: "DECLINED" });
    renderPage("/my-bookings?tab=waiting-list");

    await user.click(await screen.findByRole("button", { name: "Decline" }));
    const dialog = screen.getByRole("alertdialog", { name: "Decline this offer?" });
    expect(within(dialog).getByText(/seats go to the next hiker/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Decline offer" }));

    expect(declineOffer).toHaveBeenCalledWith(8);
    expect(await screen.findByText("You declined the offer and left the waiting list.")).toBeInTheDocument();
    expect(getMyBookings).toHaveBeenCalledTimes(1);
  });

  it("keeps the offer when the hiker changes their mind", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyWaitingList).mockResolvedValue([offer()]);
    renderPage("/my-bookings?tab=waiting-list");

    await user.click(await screen.findByRole("button", { name: "Decline" }));
    await user.click(screen.getByRole("button", { name: "Keep offer" }));

    expect(declineOffer).not.toHaveBeenCalled();
    expect(card("12:00")).toBeInTheDocument();
  });

  it("shows the error and the current state when an action fails", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyWaitingList)
      .mockResolvedValueOnce([offer()])
      .mockResolvedValueOnce([entry()]); // the offer expired meanwhile
    vi.mocked(acceptOffer).mockRejectedValue(new ApiError(409, "This offer has expired"));
    renderPage("/my-bookings?tab=waiting-list");

    await user.click(await screen.findByRole("button", { name: "Accept" }));

    expect(await screen.findByText("This offer has expired")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Leave waiting list" })).toBeInTheDocument();
    expect(getMyWaitingList).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["other bookings", [booking()], /You're not on any waiting list/],
    ["nothing else", [], "You don't have any bookings yet."],
  ])("keeps the error when the last offer is gone and the hiker has %s", async (_case, bookings, emptyText) => {
    const user = userEvent.setup();
    vi.mocked(getMyBookings).mockResolvedValue(bookings);
    // the server removes an expired offer, so the new list is empty
    vi.mocked(getMyWaitingList).mockResolvedValueOnce([offer()]).mockResolvedValueOnce([]);
    vi.mocked(acceptOffer).mockRejectedValue(new ApiError(409, "Waiting list offer has expired"));
    renderPage("/my-bookings?tab=waiting-list");

    await user.click(await screen.findByRole("button", { name: "Accept" }));

    expect(await screen.findByText(emptyText)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Waiting list offer has expired");
  });

  it("clears the error when the hiker tries again", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyWaitingList).mockResolvedValue([offer()]);
    vi.mocked(acceptOffer)
      .mockRejectedValueOnce(new Error("Network down"))
      .mockResolvedValueOnce({ status: "PLACED", userId: 1, slotId: 12, partySize: 4, reservations: [] });
    renderPage("/my-bookings?tab=waiting-list");

    await user.click(await screen.findByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Network down");

    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByText("Offer accepted: your booking is confirmed.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("MyBookingsPage waiting list requests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getMyBookings).mockResolvedValue([]);
  });

  it("withdraws the last request: the page has nothing left", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyWaitingList).mockResolvedValue([entry()]);
    vi.mocked(withdrawFromWaitingList).mockResolvedValue({ id: 7, status: "WITHDRAWN" });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Leave waiting list" }));
    const dialog = screen.getByRole("alertdialog", { name: "Leave the waiting list?" });
    await user.click(within(dialog).getByRole("button", { name: "Leave waiting list" }));

    expect(withdrawFromWaitingList).toHaveBeenCalledWith(7);
    expect(await screen.findByText("You left the waiting list.")).toBeInTheDocument();
    expect(screen.getByText("You don't have any bookings yet.")).toBeInTheDocument();
  });

  it("lets the hiker retry when the waiting list cannot be loaded, and still shows the bookings", async () => {
    const user = userEvent.setup();
    vi.mocked(getMyBookings).mockResolvedValue([booking()]);
    vi.mocked(getMyWaitingList).mockRejectedValueOnce(new Error("Network down")).mockResolvedValueOnce([entry()]);
    renderPage();

    expect(await screen.findByText("Could not load your waiting list: Network down")).toBeInTheDocument();
    expect(await screen.findByText("Confirmed")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(tab("Waiting list")).toHaveTextContent("1"));
    expect(screen.queryByText(/Could not load your waiting list/)).not.toBeInTheDocument();
  });
});

describe("MyBookingsPage before the waiting list API exists", () => {
  it("shows the bookings without any waiting list error", async () => {
    vi.clearAllMocks();
    vi.mocked(getMyBookings).mockResolvedValue([booking()]);
    vi.mocked(getMyWaitingList).mockRejectedValue(new ApiError(404, "Route GET:/api/v1/waiting-list/mine not found"));
    renderPage();

    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(tab("Waiting list")).toHaveTextContent("0");
  });
});
