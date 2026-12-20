import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Layout from "../../../src/shared/components/Layout.tsx";
import { AuthContext, type AuthContextValue } from "../../../src/auth/context/auth-context.ts";
import type { User } from "../../../src/auth/types/auth.ts";
import {
  getOverdueNotifications,
  getOverdueResolutions,
  markOverdueNotificationRead,
  markOverdueResolutionRead,
} from "../../../src/hikes/api/overdue-api.ts";
import { POLL_INTERVAL_MS } from "../../../src/hikes/alerts/OverdueAlertsProvider.tsx";
import type { OverdueNotification } from "../../../src/hikes/types/overdue.ts";

vi.mock("../../../src/hikes/api/overdue-api.ts", () => ({
  getOverdueNotifications: vi.fn(),
  markOverdueNotificationRead: vi.fn(),
  getOverdueResolutions: vi.fn(),
  markOverdueResolutionRead: vi.fn(),
}));

const getAlerts = vi.mocked(getOverdueNotifications);
const pageButton = vi.fn();
const markRead = vi.mocked(markOverdueNotificationRead);
const getResolutions = vi.mocked(getOverdueResolutions);
const markResolutionRead = vi.mocked(markOverdueResolutionRead);

function alert(
  id: number,
  hikeId: number,
  sequenceNumber: number,
  hiker = { name: "Anna", surname: "Alpine", phoneNumber: "+390001" as string | null },
): OverdueNotification {
  return {
    id,
    hikeId,
    sequenceNumber,
    createdAt: `2030-06-15T${String(17 + sequenceNumber).padStart(2, "0")}:00:00.000Z`,
    hike: {
      id: hikeId,
      destination: hikeId === 10 ? "Monviso" : "Lago Verde",
      expectedReturnAt: "2030-06-15T16:00:00.000Z",
      emergencyContactPhone: hikeId === 10 ? "+390009" : null,
      hiker,
    },
  };
}

const BRUNO = { name: "Bruno", surname: null, phoneNumber: null };

function userOf(type: User["type"]): User {
  return { id: 1, email: "x@example.com", name: "Test", surname: "User", phoneNumber: "+390000", type };
}

function renderAs(type: User["type"] | null) {
  const auth = (user: User | null): AuthContextValue => ({
    user,
    loading: false,
    login: async () => {
      throw new Error("not used");
    },
    logout: async () => {},
  });
  const tree = (user: User | null) => (
    <AuthContext.Provider value={auth(user)}>
      <MemoryRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route
              index
              element={
                <>
                  <p>Page</p>
                  <label>
                    Notes <input />
                  </label>
                  <button type="button" onClick={pageButton}>
                    Save booking
                  </button>
                </>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  );
  const view = render(tree(type ? userOf(type) : null));
  return { ...view, logout: () => view.rerender(tree(null)) };
}

const dialog = () => screen.queryByRole("region");
const badge = () => screen.queryAllByRole("button", { name: /overdue hikers?$/ })[0];

async function nextPoll() {
  await act(async () => {
    vi.advanceTimersByTime(POLL_INTERVAL_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  getAlerts.mockReset().mockResolvedValue([]);
  pageButton.mockReset();
  markRead.mockReset().mockImplementation(async (id) => ({ id, read: true }));
  getResolutions.mockReset().mockResolvedValue([]);
  markResolutionRead.mockReset().mockImplementation(async (id) => ({ id, read: true }));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MH-205 overdue pop-up: who gets it", () => {
  it.each(["HIKER", "TEMPORARY"] as const)("never asks the server for %s", async (type) => {
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    renderAs(type);
    await nextPoll();

    expect(getAlerts).not.toHaveBeenCalled();
    expect(dialog()).not.toBeInTheDocument();
    expect(badge()).toBeUndefined();
  });

  it("never asks the server for guests", async () => {
    renderAs(null);
    await nextPoll();
    expect(getAlerts).not.toHaveBeenCalled();
  });

  it.each(["EMPLOYEE", "WARDEN"] as const)("shows %s the overdue hiker with what is needed to act", async (type) => {
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    renderAs(type);

    const popup = await screen.findByRole("region", { name: "Anna Alpine is overdue" });
    expect(popup).toHaveTextContent(/2 hours late · expected back/);
    expect(within(popup).getByText("Monviso")).toBeInTheDocument();
    expect(within(popup).getByRole("link", { name: "+390001" })).toHaveAttribute("href", "tel:+390001");
    expect(within(popup).getByRole("link", { name: "+390009" })).toHaveAttribute("href", "tel:+390009");
  });

  it("says when phone numbers are missing", async () => {
    getAlerts.mockResolvedValue([alert(5, 11, 1, BRUNO)]);
    renderAs("EMPLOYEE");

    const popup = await screen.findByRole("region", { name: "Bruno is overdue" });
    expect(within(popup).getAllByText("Not provided")).toHaveLength(2);
    // No phone links; the only link is the emergency details page (MH-260)
    expect(within(popup).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/employee/hikes/11/emergency",
    ]);
  });
});

describe("MH-205 overdue pop-up: one per hike, never repeated", () => {
  it("shows one pop-up per hike, with the latest delay", async () => {
    getAlerts.mockResolvedValue([alert(2, 10, 2), alert(1, 10, 1)]);
    renderAs("EMPLOYEE");

    const popup = await screen.findByRole("region", { name: "Anna Alpine is overdue" });
    expect(popup).toHaveTextContent("3 hours late");
    expect(badge()).toHaveAccessibleName("1 overdue hiker");
  });

  it("marks every alert of the hike as read, then shows the next hike", async () => {
    const user = userEvent.setup();
    getAlerts.mockResolvedValue([alert(5, 11, 1, BRUNO), alert(2, 10, 2), alert(1, 10, 1)]);
    renderAs("EMPLOYEE");
    // Latest alert first: Anna's second one
    await screen.findByRole("region", { name: "Anna Alpine is overdue" });
    expect(badge()).toHaveAccessibleName("2 overdue hikers");

    await user.click(screen.getByRole("button", { name: "OK, I'm on it" }));

    expect(markRead.mock.calls.map(([id]) => id).sort()).toEqual([1, 2]);
    expect(await screen.findByRole("region", { name: "Bruno is overdue" })).toBeInTheDocument();
    expect(badge()).toHaveAccessibleName("1 overdue hiker");

    await user.click(screen.getByRole("button", { name: "OK, I'm on it" }));
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(badge()).toBeUndefined();
  });

  it("does not show a read alert again, even before the server stops returning it", async () => {
    const user = userEvent.setup();
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    renderAs("EMPLOYEE");
    await screen.findByRole("region");
    await user.click(screen.getByRole("button", { name: "OK, I'm on it" }));

    await nextPoll();

    expect(dialog()).not.toBeInTheDocument();
    expect(badge()).toBeUndefined();
  });

  it("'Remind me later' hides it until a newer alert of the same hike", async () => {
    const user = userEvent.setup();
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    renderAs("EMPLOYEE");
    await screen.findByRole("region");

    await user.click(screen.getByRole("button", { name: "Remind me later" }));
    expect(dialog()).not.toBeInTheDocument();
    expect(markRead).not.toHaveBeenCalled();
    // still counted: nobody has taken care of it
    expect(badge()).toHaveAccessibleName("1 overdue hiker");

    await nextPoll();
    expect(dialog()).not.toBeInTheDocument();

    getAlerts.mockResolvedValue([alert(2, 10, 2), alert(1, 10, 1)]);
    await nextPoll();
    expect(await screen.findByRole("region")).toHaveTextContent("3 hours late");
  });

  it("the badge shows the pop-ups put off with 'Remind me later' again", async () => {
    const user = userEvent.setup();
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    renderAs("WARDEN");
    await screen.findByRole("region");
    await user.click(screen.getByRole("button", { name: "Remind me later" }));

    await user.click(badge()!);

    expect(await screen.findByRole("region", { name: "Anna Alpine is overdue" })).toBeInTheDocument();
  });
});

describe("MH-205 overdue pop-up: it does not block the page", () => {
  it("sits at the top of the page, between the navbar and the content", async () => {
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    renderAs("EMPLOYEE");

    const banner = await screen.findByRole("region", { name: "Anna Alpine is overdue" });
    const navbar = screen.getByRole("navigation");
    const content = screen.getByRole("main");
    // part of the page flow: it pushes the content down instead of covering it
    expect(navbar.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(banner.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(navbar).not.toContainElement(banner);
    expect(content).not.toContainElement(banner);
    for (const position of ["fixed", "absolute", "sticky"]) {
      expect(banner).not.toHaveClass(position);
    }
  });

  it("leaves the page usable while it is shown", async () => {
    const user = userEvent.setup();
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    renderAs("EMPLOYEE");
    await screen.findByRole("region", { name: "Anna Alpine is overdue" });

    await user.type(screen.getByLabelText("Notes"), "Table by the window");
    await user.click(screen.getByRole("button", { name: "Save booking" }));

    expect(screen.getByLabelText("Notes")).toHaveValue("Table by the window");
    expect(pageButton).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("region", { name: "Anna Alpine is overdue" })).toBeInTheDocument();
  });

  it("does not take the focus from what the staff member is typing", async () => {
    const user = userEvent.setup();
    renderAs("EMPLOYEE");
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(1));
    await user.click(screen.getByLabelText("Notes"));

    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    await nextPoll();
    await screen.findByRole("region", { name: "Anna Alpine is overdue" });

    expect(screen.getByLabelText("Notes")).toHaveFocus();
  });

  it("is read aloud by screen readers when it appears", async () => {
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    renderAs("EMPLOYEE");

    const popup = await screen.findByRole("region", { name: "Anna Alpine is overdue" });
    const live = popup.querySelector("[aria-live]");
    expect(live).toHaveAttribute("aria-live", "assertive");
    expect(live).toHaveTextContent("Anna Alpine is overdue");
    // generic roles stay free for the pages: their tests look for them
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("says how many other hikers are overdue", async () => {
    const user = userEvent.setup();
    getAlerts.mockResolvedValue([alert(7, 12, 1, BRUNO), alert(5, 11, 1, BRUNO), alert(1, 10, 1)]);
    renderAs("EMPLOYEE");

    expect(await screen.findByRole("region", { name: /is overdue$/ })).toHaveTextContent("+2 more overdue hikers");
    await user.click(screen.getByRole("button", { name: "OK, I'm on it" }));
    expect(await screen.findByRole("region", { name: /is overdue$/ })).toHaveTextContent("+1 more overdue hiker");
    await user.click(screen.getByRole("button", { name: "OK, I'm on it" }));
    expect(await screen.findByRole("region", { name: /is overdue$/ })).not.toHaveTextContent("more overdue");
  });
});

describe("MH-205 overdue pop-up: polling and errors", () => {
  it("asks at login and then every 30 seconds", async () => {
    renderAs("EMPLOYEE");
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(1));
    expect(POLL_INTERVAL_MS).toBe(30_000);

    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    await act(async () => {
      vi.advanceTimersByTime(POLL_INTERVAL_MS - 1);
    });
    expect(getAlerts).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(getAlerts).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("region")).toBeInTheDocument();
  });

  it("ignores a failed poll and shows the alerts at the next one", async () => {
    getAlerts.mockRejectedValueOnce(new Error("Network down")).mockResolvedValue([alert(1, 10, 1)]);
    renderAs("EMPLOYEE");
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(1));
    expect(dialog()).not.toBeInTheDocument();

    await nextPoll();

    expect(await screen.findByRole("region")).toBeInTheDocument();
  });

  it("keeps the pop-up open with the reason when it cannot be marked as read", async () => {
    const user = userEvent.setup();
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    markRead.mockRejectedValueOnce(new Error("Server unavailable"));
    renderAs("EMPLOYEE");
    await screen.findByRole("region");

    await user.click(screen.getByRole("button", { name: "OK, I'm on it" }));

    const popup = await screen.findByRole("region", { name: "Anna Alpine is overdue" });
    expect(
      within(popup).getByText("Could not mark it as read: Server unavailable. Please try again."),
    ).toBeInTheDocument();
    expect(badge()).toHaveAccessibleName("1 overdue hiker");

    await user.click(screen.getByRole("button", { name: "OK, I'm on it" }));
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
  });

  it("stops asking and hides everything at logout", async () => {
    getAlerts.mockResolvedValue([alert(1, 10, 1)]);
    const view = renderAs("EMPLOYEE");
    await screen.findByRole("region");

    view.logout();
    await nextPoll();

    expect(getAlerts).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toBeInTheDocument();
    expect(badge()).toBeUndefined();
  });
});
