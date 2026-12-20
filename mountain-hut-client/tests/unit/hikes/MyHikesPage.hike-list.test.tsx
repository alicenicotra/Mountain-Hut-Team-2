import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MyHikesPage from "../../../src/hikes/pages/MyHikesPage.tsx";
import {
  completeHike,
  getHikeParty,
  getMyHikes,
  updateHikeParty,
} from "../../../src/hikes/api/hikes-api.ts";
import type { Hike, PartyMember } from "../../../src/hikes/types/hike.ts";

vi.mock("../../../src/hikes/api/hikes-api.ts", () => ({
  getMyHikes: vi.fn(),
  getHikeParty: vi.fn(),
  updateHikeParty: vi.fn(),
  completeHike: vi.fn(),
}));

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// Relative to now, so that the phases do not change as time goes by
function hike(id: number, startsIn: number, lasts: number, extra: Partial<Hike> = {}): Hike {
  const departure = Date.now() + startsIn;
  return {
    id,
    userId: 1,
    departureAt: new Date(departure).toISOString(),
    expectedReturnAt: new Date(departure + lasts).toISOString(),
    destination: `Destination ${id}`,
    routeDescription: `Route ${id}`,
    intermediatePoints: [],
    emergencyContactPhone: null,
    partySize: 1,
    createdAt: "2030-06-01 10:00:00",
    ...extra,
  };
}

function renderPage() {
  render(
    <MemoryRouter>
      <MyHikesPage />
    </MemoryRouter>,
  );
}

describe("MyHikesPage (MH-140)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows placeholders while the hikes are loading", () => {
    vi.mocked(getMyHikes).mockReturnValue(new Promise(() => {}));

    renderPage();

    expect(screen.getByLabelText("Loading hikes")).toBeInTheDocument();
  });

  it("splits the hikes into upcoming, in progress and past tabs", async () => {
    // As the API returns them: the latest departure first
    vi.mocked(getMyHikes).mockResolvedValue([
      hike(4, 3 * DAY, 5 * HOUR),
      hike(3, 2 * DAY, 5 * HOUR),
      hike(2, -1 * HOUR, 4 * HOUR),
      hike(1, -3 * DAY, 6 * HOUR, {
        completedAt: new Date(Date.now() - 2 * DAY).toISOString(),
        outcome: "COMPLETED",
      }),
    ]);

    renderPage();

    // Opens on "In progress" when there is an ongoing hike
    const inProgress = within(await screen.findByRole("tabpanel", { name: "Hikes in progress" }));
    expect(inProgress.getAllByRole("listitem")).toHaveLength(1);
    expect(inProgress.getByText("Route 2")).toBeInTheDocument();
    expect(within(inProgress.getByRole("listitem")).getByText("In progress")).toBeInTheDocument();
    expect(inProgress.getByText(/^Expected back/)).toBeInTheDocument();

    // Tab order is Upcoming, In progress, Past
    const tabNames = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabNames[0]).toContain("Upcoming");
    expect(tabNames[1]).toContain("In progress");
    expect(tabNames[2]).toContain("Past");

    // Switch to Upcoming tab
    fireEvent.click(screen.getByRole("tab", { name: /Upcoming/i }));
    const upcoming = within(screen.getByRole("tabpanel", { name: "Upcoming hikes" }));
    const upcomingRoutes = upcoming
      .getAllByRole("listitem")
      .map((item) => within(item).getByText(/^Route \d$/).textContent);
    expect(upcomingRoutes).toEqual(["Route 3", "Route 4"]);

    // Switch to Past tab
    fireEvent.click(screen.getByRole("tab", { name: /Past/i }));
    const past = within(screen.getByRole("tabpanel", { name: "Past hikes" }));
    expect(past.getAllByRole("listitem")).toHaveLength(1);
    expect(past.getByText("Route 1")).toBeInTheDocument();
    expect(past.queryByText(/^Expected back/)).not.toBeInTheDocument();
  });

  it("puts the hike that is due back first among those in progress", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([
      hike(2, -1 * HOUR, 8 * HOUR),
      hike(1, -2 * HOUR, 4 * HOUR),
    ]);

    renderPage();

    const inProgress = within(await screen.findByRole("tabpanel", { name: "Hikes in progress" }));
    const routes = inProgress
      .getAllByRole("listitem")
      .map((item) => within(item).getByText(/^Route \d$/).textContent);
    expect(routes).toEqual(["Route 1", "Route 2"]);
  });

  it("shows how long the hike lasts and the emergency contact", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([
      hike(1, 2 * DAY, 5 * HOUR, { emergencyContactPhone: "+39 333 123 4567" }),
    ]);

    renderPage();

    expect(await screen.findByText("Out for 5 h")).toBeInTheDocument();
    expect(screen.getByText("Emergency contact: +39 333 123 4567")).toBeInTheDocument();
  });

  it("shows the destination and the stops of a hike", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([
      hike(1, 2 * DAY, 5 * HOUR, { destination: "Lake", intermediatePoints: ["Pass", "Ridge"] }),
    ]);

    renderPage();

    expect(await screen.findByText("Lake")).toBeInTheDocument();
    expect(screen.getByText("Via Pass → Ridge")).toBeInTheDocument();
  });

  it("shows empty message when switching to a tab without hikes", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(1, 2 * DAY, 5 * HOUR)]);

    renderPage();

    expect(await screen.findByRole("tabpanel", { name: "Upcoming hikes" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /In progress/i }));
    expect(screen.getByText("No hikes in progress.")).toBeInTheDocument();
  });

  it("says so when there are no hikes, with a link to register one", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([]);

    renderPage();

    expect(await screen.findByText("You haven't registered any hikes yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Register a hike" })).toHaveAttribute("href", "/hikes");
  });

  it("opens the Past tab when only completed hikes are returned", async () => {
    const cancelledHike = hike(14, -3 * DAY, 5 * HOUR, {
      completedAt: new Date(Date.now() - 2 * DAY).toISOString(),
      outcome: "CANCELLED",
    });
    vi.mocked(getMyHikes).mockResolvedValue([cancelledHike]);

    renderPage();

    const pastTab = await screen.findByRole("tab", { name: /Past/i });
    expect(pastTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Past hikes" })).toHaveTextContent("Cancelled ·");
  });

  it("shows the error when the hikes cannot be loaded", async () => {
    vi.mocked(getMyHikes).mockRejectedValue(new Error("API error 500"));

    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load your hikes: API error 500",
    );
    expect(screen.queryByText("You haven't registered any hikes yet.")).not.toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("confirms safe arrival, moves the hike to Past, and shows feedback (MH-22)", async () => {
    const ongoingHike = hike(10, -2 * HOUR, 5 * HOUR, { destination: "Monte Bianco" });
    const completedHike: Hike = {
      ...ongoingHike,
      completedAt: new Date().toISOString(),
      outcome: "COMPLETED",
    };

    vi.mocked(getMyHikes).mockResolvedValue([ongoingHike]);
    vi.mocked(completeHike).mockResolvedValue(completedHike);

    renderPage();

    const inProgressPanel = await screen.findByRole("tabpanel", { name: "Hikes in progress" });
    fireEvent.click(within(inProgressPanel).getByRole("button", { name: "Hike completed" }));

    await waitFor(() => {
      expect(completeHike).toHaveBeenCalledWith(10);
    });

    expect(await screen.findByRole("status")).toHaveTextContent(
      'Safe arrival confirmed for "Monte Bianco".',
    );
    expect(screen.getByText("No hikes in progress.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Past/i }));
    const pastPanel = screen.getByRole("tabpanel", { name: "Past hikes" });
    expect(within(pastPanel).getByText("Monte Bianco")).toBeInTheDocument();
    expect(within(pastPanel).getByText(/^Safe arrival confirmed/)).toBeInTheDocument();
  });

  it("cancels an upcoming hike, moves it to Past, and reports the cancellation", async () => {
    const upcomingHike = hike(12, 2 * DAY, 5 * HOUR, { destination: "Monte Rosa" });
    const cancelledHike: Hike = {
      ...upcomingHike,
      completedAt: new Date().toISOString(),
      outcome: "CANCELLED",
    };

    vi.mocked(getMyHikes).mockResolvedValue([upcomingHike]);
    vi.mocked(completeHike).mockResolvedValue(cancelledHike);

    renderPage();

    const upcomingPanel = await screen.findByRole("tabpanel", { name: "Upcoming hikes" });
    const cancelButton = within(upcomingPanel).getByRole("button", { name: "Cancel hike" });
    expect(cancelButton).toHaveClass("bg-red-600");
    expect(cancelButton.querySelector("svg path")).toHaveAttribute("d", "M6 18L18 6M6 6l12 12");
    fireEvent.click(cancelButton);

    const dialog = screen.getByRole("alertdialog", { name: "Cancel this hike?" });
    expect(dialog).toHaveTextContent("Monte Rosa");
    expect(completeHike).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, cancel hike" }));

    await waitFor(() => {
      expect(completeHike).toHaveBeenCalledWith(12);
    });

    expect(await screen.findByRole("status")).toHaveTextContent(
      'Hike cancelled for "Monte Rosa".',
    );
    expect(screen.getByText("No upcoming hikes.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Past/i }));
    const pastPanel = screen.getByRole("tabpanel", { name: "Past hikes" });
    expect(within(pastPanel).getByText("Monte Rosa")).toBeInTheDocument();
    expect(within(pastPanel).getByText(/^Cancelled ·/)).toBeInTheDocument();
    expect(within(pastPanel).queryByRole("button", { name: "Cancel hike" })).not.toBeInTheDocument();
  });

  it("does not cancel an upcoming hike when the confirmation is dismissed", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(16, 2 * DAY, 5 * HOUR)]);

    renderPage();

    const upcomingPanel = await screen.findByRole("tabpanel", { name: "Upcoming hikes" });
    fireEvent.click(within(upcomingPanel).getByRole("button", { name: "Cancel hike" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Keep hike" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(completeHike).not.toHaveBeenCalled();
    expect(within(upcomingPanel).getByRole("button", { name: "Cancel hike" })).toBeInTheDocument();
  });

  it("shows an inline error when confirming safe arrival fails (MH-22)", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(11, -1 * HOUR, 4 * HOUR)]);
    vi.mocked(completeHike).mockRejectedValue(new Error("Hike already completed or cancelled"));

    renderPage();

    const inProgressPanel = await screen.findByRole("tabpanel", { name: "Hikes in progress" });
    fireEvent.click(within(inProgressPanel).getByRole("button", { name: "Hike completed" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Hike already completed or cancelled",
    );
    expect(screen.getByRole("tabpanel", { name: "Hikes in progress" })).toBeInTheDocument();
  });

  it("shows a fallback error when cancelling an upcoming hike fails unexpectedly", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(13, 2 * DAY, 5 * HOUR)]);
    vi.mocked(completeHike).mockRejectedValue("network unavailable");

    renderPage();

    const upcomingPanel = await screen.findByRole("tabpanel", { name: "Upcoming hikes" });
    fireEvent.click(within(upcomingPanel).getByRole("button", { name: "Cancel hike" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: "Cancel this hike?" })).getByRole("button", {
        name: "Yes, cancel hike",
      }),
    );

    const alert = await within(upcomingPanel).findByRole("alert");
    expect(alert).toHaveTextContent("Could not cancel hike");
  });

  it("shows a fallback error when confirming safe arrival fails unexpectedly", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(15, -1 * HOUR, 5 * HOUR)]);
    vi.mocked(completeHike).mockRejectedValue("network unavailable");

    renderPage();

    const inProgressPanel = await screen.findByRole("tabpanel", { name: "Hikes in progress" });
    fireEvent.click(within(inProgressPanel).getByRole("button", { name: "Hike completed" }));

    expect(await within(inProgressPanel).findByRole("alert")).toHaveTextContent(
      "Could not confirm safe arrival",
    );
  });

  it("shows a fallback message when loading hikes rejects without an Error", async () => {
    vi.mocked(getMyHikes).mockRejectedValue("network unavailable");

    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load your hikes: Unknown error",
    );
  });
});

function member(id: number, name: string, extra: Partial<PartyMember> = {}): PartyMember {
  return { id, hikeId: 1, name, surname: null, phoneNumber: null, ...extra };
}

describe("MyHikesPage party (MH-217)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows 'Just you' for a party of 1 without asking for members", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(1, 2 * DAY, 5 * HOUR)]);

    renderPage();

    expect(await screen.findByText("Just you")).toBeInTheDocument();
    expect(getHikeParty).not.toHaveBeenCalled();
  });

  it("shows the party size and the named members of each hike", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(1, 2 * DAY, 5 * HOUR, { partySize: 4 })]);
    vi.mocked(getHikeParty).mockResolvedValue({
      partySize: 4,
      members: [
        member(10, "Anna", { surname: "Rossi", phoneNumber: "+39 333 1" }),
        member(11, "Marco"),
      ],
    });

    renderPage();

    const list = within(await screen.findByRole("list", { name: "Party members" }));
    const chips = list.getAllByRole("listitem");
    expect(chips).toHaveLength(2);
    expect(within(chips[0]).getByText("Anna Rossi")).toBeInTheDocument();
    expect(within(chips[0]).getByText("+39 333 1")).toBeInTheDocument();
    expect(chips[1]).toHaveTextContent(/^Marco$/);
    expect(screen.getByText("Party of 4")).toBeInTheDocument();
    expect(screen.getByText(/2 of 3 companions named/)).toBeInTheDocument();
    expect(getHikeParty).toHaveBeenCalledWith(1);
  });

  it("says so when nobody else in the party is named", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(1, 2 * DAY, 5 * HOUR, { partySize: 3 })]);
    vi.mocked(getHikeParty).mockResolvedValue({ partySize: 3, members: [] });

    renderPage();

    expect(await screen.findByText(/no companions named/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Party members" })).not.toBeInTheDocument();
  });

  it("shows the cards before the members arrive", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(1, 2 * DAY, 5 * HOUR, { partySize: 3 })]);
    vi.mocked(getHikeParty).mockReturnValue(new Promise(() => {}));

    renderPage();

    expect(await screen.findByText("Route 1")).toBeInTheDocument();
    expect(screen.getByText("Party of 3")).toBeInTheDocument();
    expect(screen.queryByText(/companions named/)).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Party members" })).not.toBeInTheDocument();
  });

  it("asks for every party at once and fills in each hike on its own", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([
      hike(2, 3 * DAY, 5 * HOUR, { partySize: 2 }),
      hike(1, 2 * DAY, 5 * HOUR, { partySize: 2 }),
    ]);
    vi.mocked(getHikeParty).mockImplementation((id) =>
      id === 1
        ? Promise.resolve({ partySize: 2, members: [member(10, "Anna", { hikeId: 1 })] })
        : new Promise(() => {}),
    );

    renderPage();

    expect(await screen.findByText("Anna")).toBeInTheDocument();
    expect(getHikeParty).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole("list", { name: "Party members" })).toHaveLength(1);
  });

  it("keeps the party size and shows no error when the members cannot be loaded", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(1, 2 * DAY, 5 * HOUR, { partySize: 3 })]);
    vi.mocked(getHikeParty).mockRejectedValue(new Error("API error 500"));

    renderPage();

    expect(await screen.findByText("Party of 3")).toBeInTheDocument();
    await waitFor(() => expect(getHikeParty).toHaveBeenCalledWith(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("tabpanel", { name: "Upcoming hikes" })).toBeInTheDocument();
    expect(screen.queryByText(/companions named/)).not.toBeInTheDocument();
  });
});

describe("MyHikesPage edit party (MH-23)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("offers Edit party only while the hike has not started", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([
      hike(2, -1 * HOUR, 4 * HOUR),
      hike(1, 2 * DAY, 5 * HOUR),
    ]);

    renderPage();

    // Opens on the ongoing hike, which can no longer be changed
    const ongoing = within(await screen.findByRole("tabpanel", { name: "Hikes in progress" }));
    expect(ongoing.queryByRole("button", { name: "Edit party" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Upcoming/i }));
    const upcoming = within(screen.getByRole("tabpanel", { name: "Upcoming hikes" }));
    expect(upcoming.getByRole("button", { name: "Edit party" })).toBeInTheDocument();
  });

  it("does not offer Edit party on past hikes", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([
      hike(1, -2 * DAY, 5 * HOUR, {
        completedAt: new Date(Date.now() - DAY).toISOString(),
        outcome: "COMPLETED",
      }),
    ]);

    renderPage();

    const past = within(await screen.findByRole("tabpanel", { name: "Past hikes" }));
    expect(past.queryByRole("button", { name: "Edit party" })).not.toBeInTheDocument();
  });

  it("loads the saved party, saves changes, and shows the new party", async () => {
    const upcomingHike = hike(5, 2 * DAY, 5 * HOUR, {
      destination: "Monte Rosa",
      partySize: 2,
    });
    vi.mocked(getMyHikes).mockResolvedValue([upcomingHike]);

    let currentParty = {
      partySize: 2,
      members: [
        member(10, "Anna", { hikeId: 5, surname: "Rossi", phoneNumber: "+39 333 1" }),
      ],
    };
    vi.mocked(getHikeParty).mockImplementation(async () => currentParty);
    vi.mocked(updateHikeParty).mockImplementation(async (_hikeId, request) => {
      currentParty = {
        partySize: request.partySize,
        members: request.members.map((item, index) => ({
          id: index + 1,
          hikeId: 5,
          name: item.name,
          surname: item.surname ?? null,
          phoneNumber: item.phoneNumber ?? null,
        })),
      };
      return currentParty;
    });

    renderPage();

    const upcoming = within(await screen.findByRole("tabpanel", { name: "Upcoming hikes" }));
    fireEvent.click(upcoming.getByRole("button", { name: "Edit party" }));

    const dialog = await screen.findByRole("dialog", { name: "Edit party" });
    const member1 = await within(dialog).findByRole("group", { name: "Member 1" });
    expect(within(member1).getByLabelText("Name", { exact: true })).toHaveValue("Anna");
    expect(within(member1).getByLabelText("Surname (optional)")).toHaveValue("Rossi");
    expect(within(member1).getByLabelText("Phone (optional)")).toHaveValue("+39 333 1");

    fireEvent.click(within(dialog).getByRole("button", { name: "Increase party size" }));
    fireEvent.change(within(member1).getByLabelText("Surname (optional)"), {
      target: { value: "Bianchi" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add member" }));
    const member2 = within(dialog).getByRole("group", { name: "Member 2" });
    fireEvent.change(within(member2).getByLabelText("Name", { exact: true }), {
      target: { value: "Luca" },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Save party" }));

    await waitFor(() => {
      expect(updateHikeParty).toHaveBeenCalledWith(5, {
        partySize: 3,
        members: [
          { name: "Anna", surname: "Bianchi", phoneNumber: "+39 333 1" },
          { name: "Luca" },
        ],
      });
    });

    expect(await screen.findByRole("status")).toHaveTextContent(
      'Party updated for "Monte Rosa".',
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Party of 3")).toBeInTheDocument();
    expect(await screen.findByText("Anna Bianchi")).toBeInTheDocument();
    expect(screen.getByText("Luca")).toBeInTheDocument();
  });

  it("validates the party before saving and keeps the dialog open", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(6, 2 * DAY, 5 * HOUR, { partySize: 2 })]);
    vi.mocked(getHikeParty).mockResolvedValue({
      partySize: 2,
      members: [member(10, "Anna", { hikeId: 6 })],
    });

    renderPage();

    const upcoming = within(await screen.findByRole("tabpanel", { name: "Upcoming hikes" }));
    fireEvent.click(upcoming.getByRole("button", { name: "Edit party" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit party" });
    const member1 = await within(dialog).findByRole("group", { name: "Member 1" });
    fireEvent.change(within(member1).getByLabelText("Name", { exact: true }), {
      target: { value: "  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save party" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Enter a name or remove member 1.",
    );
    expect(updateHikeParty).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Edit party" })).toBeInTheDocument();
  });

  it("shows the server message when the party can no longer be changed", async () => {
    vi.mocked(getMyHikes).mockResolvedValue([hike(7, 2 * DAY, 5 * HOUR, { partySize: 2 })]);
    vi.mocked(getHikeParty).mockResolvedValue({
      partySize: 2,
      members: [member(10, "Anna", { hikeId: 7 })],
    });
    vi.mocked(updateHikeParty).mockRejectedValue(
      new Error("The party can no longer be changed for this hike"),
    );

    renderPage();

    const upcoming = within(await screen.findByRole("tabpanel", { name: "Upcoming hikes" }));
    fireEvent.click(upcoming.getByRole("button", { name: "Edit party" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit party" });
    await within(dialog).findByRole("group", { name: "Member 1" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save party" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The party can no longer be changed for this hike",
    );
    expect(updateHikeParty).toHaveBeenCalledWith(7, {
      partySize: 2,
      members: [{ name: "Anna" }],
    });
    expect(screen.getByRole("dialog", { name: "Edit party" })).toBeInTheDocument();
  });
});