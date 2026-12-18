import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OverdueAlertBanner from "../../../src/hikes/alerts/OverdueAlertBanner.tsx";
import {
  OverdueAlertsContext,
  type OverdueAlertsValue,
} from "../../../src/hikes/alerts/overdue-alerts-context.ts";
import StaffHikesPage from "../../../src/hikes/pages/StaffHikesPage.tsx";
import { getHikeParty, getRegisteredHikes } from "../../../src/hikes/api/hikes-api.ts";
import type { StaffHike } from "../../../src/hikes/types/hike.ts";
import type { OverdueNotification } from "../../../src/hikes/types/overdue.ts";

vi.mock("../../../src/hikes/api/hikes-api.ts", () => ({
  getRegisteredHikes: vi.fn(),
  getHikeParty: vi.fn(),
}));

const HOUR = 60 * 60 * 1000;
const at = (offsetHours: number) => new Date(Date.now() + offsetHours * HOUR).toISOString();

describe("MH-260 links to the emergency details", () => {
  beforeEach(() => {
    vi.mocked(getRegisteredHikes).mockReset();
    vi.mocked(getHikeParty).mockReset();
  });

  it("the overdue banner links to the details of its hike, and the link does not handle the alert", async () => {
    const notification: OverdueNotification = {
      id: 1,
      hikeId: 10,
      sequenceNumber: 2,
      createdAt: at(-1),
      hike: {
        id: 10,
        destination: "Monviso",
        expectedReturnAt: at(-3),
        emergencyContactPhone: null,
        hiker: { name: "Anna", surname: "Alpine", phoneNumber: null },
      },
    };
    const acknowledge = vi.fn();
    const snooze = vi.fn();
    const value: OverdueAlertsValue = {
      count: 1,
      showAll: () => {},
      banner: { alert: { hikeId: 10, latest: notification, ids: [1] }, others: 0, error: null, acknowledge, snooze },
    };

    render(
      <MemoryRouter>
        <OverdueAlertsContext.Provider value={value}>
          <OverdueAlertBanner />
        </OverdueAlertsContext.Provider>
      </MemoryRouter>,
    );

    const link = screen.getByRole("link", { name: "Emergency details for Anna Alpine" });
    expect(link).toHaveAttribute("href", "/employee/hikes/10/emergency");
    // The existing buttons are still there
    expect(screen.getByRole("button", { name: "Remind me later" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK, I'm on it" })).toBeInTheDocument();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(snooze).not.toHaveBeenCalled();
  });

  it("the other overdue hikers in the banner link to Active hikes", () => {
    const notification: OverdueNotification = {
      id: 1,
      hikeId: 10,
      sequenceNumber: 1,
      createdAt: at(-1),
      hike: {
        id: 10,
        destination: "Monviso",
        expectedReturnAt: at(-2),
        emergencyContactPhone: null,
        hiker: { name: "Anna", surname: null, phoneNumber: null },
      },
    };
    render(
      <MemoryRouter>
        <OverdueAlertsContext.Provider
          value={{
            count: 2,
            showAll: () => {},
            banner: { alert: { hikeId: 10, latest: notification, ids: [1] }, others: 1, error: null, acknowledge: () => {}, snooze: () => {} },
          }}
        >
          <OverdueAlertBanner />
        </OverdueAlertsContext.Provider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "+1 more overdue hiker" })).toHaveAttribute("href", "/employee/hikes");
  });

  it("each Active hikes card links to the details of its hike", async () => {
    const hike: StaffHike = {
      id: 7,
      userId: 1,
      departureAt: at(-1),
      expectedReturnAt: at(3),
      destination: "Rifugio Quintino Sella",
      routeDescription: "Via the lake",
      intermediatePoints: [],
      emergencyContactPhone: null,
      partySize: 1,
      completedAt: null,
      createdAt: at(-100),
      hiker: { name: "Giulia", surname: "Verdi", phoneNumber: null },
    };
    vi.mocked(getRegisteredHikes).mockResolvedValue([hike]);

    render(
      <MemoryRouter>
        <StaffHikesPage />
      </MemoryRouter>,
    );

    const list = await screen.findByRole("list", { name: "Hikers on a hike now" });
    expect(within(list).getByRole("link", { name: "Emergency details for Giulia Verdi" })).toHaveAttribute(
      "href",
      "/employee/hikes/7/emergency",
    );
  });
});
