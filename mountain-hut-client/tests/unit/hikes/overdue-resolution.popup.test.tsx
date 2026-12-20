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
  markOverdueResolutionRead,
} from "../../../src/hikes/api/overdue-api.ts";
import { POLL_INTERVAL_MS } from "../../../src/hikes/alerts/OverdueAlertsProvider.tsx";
import type { OverdueNotification, OverdueResolution } from "../../../src/hikes/types/overdue.ts";

vi.mock("../../../src/hikes/api/overdue-api.ts", () => ({
  getOverdueNotifications: vi.fn(),
  markOverdueNotificationRead: vi.fn(),
  getOverdueResolutions: vi.fn(),
  markOverdueResolutionRead: vi.fn(),
}));

const getAlerts = vi.mocked(getOverdueNotifications);
const getResolutions = vi.mocked(getOverdueResolutions);
const markResolutionRead = vi.mocked(markOverdueResolutionRead);

function resolution(
  id: number,
  hikeId: number,
  hiker = { name: "Anna", surname: "Alpine", phoneNumber: "+390001" as string | null },
): OverdueResolution {
  return {
    id,
    hikeId,
    resolvedAt: "2030-06-15T19:30:00.000Z",
    hike: {
      id: hikeId,
      destination: hikeId === 10 ? "Monviso" : "Lago Verde",
      expectedReturnAt: "2030-06-15T16:00:00.000Z",
      completedAt: "2030-06-15T19:30:00.000Z",
      emergencyContactPhone: "+390009",
      hiker,
    },
  };
}

function alert(id: number, hikeId: number): OverdueNotification {
  return {
    id,
    hikeId,
    sequenceNumber: 1,
    createdAt: "2030-06-15T18:00:00.000Z",
    hike: {
      id: hikeId,
      destination: "Monviso",
      expectedReturnAt: "2030-06-15T16:00:00.000Z",
      emergencyContactPhone: null,
      hiker: { name: "Bruno", surname: null, phoneNumber: null },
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

const notice = () => screen.queryByRole("region", { name: /^Emergency solved/ });

async function nextPoll() {
  await act(async () => {
    vi.advanceTimersByTime(POLL_INTERVAL_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  getAlerts.mockReset().mockResolvedValue([]);
  getResolutions.mockReset().mockResolvedValue([]);
  markResolutionRead.mockReset().mockImplementation(async (id) => ({ id, read: true }));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MH-24 safe return notice for staff", () => {
  it.each(["EMPLOYEE", "WARDEN"] as const)("shows %s that the emergency is solved", async (type) => {
    getResolutions.mockResolvedValue([resolution(4, 10)]);
    renderAs(type);

    const popup = await screen.findByRole("region", { name: "Emergency solved: Anna Alpine returned safely" });
    expect(popup).toHaveTextContent("Monviso · returned");
    expect(within(popup).getByRole("button", { name: "OK, got it" })).toBeInTheDocument();
    expect(within(popup).getByText(/Emergency solved/)).toBeInTheDocument();
    // good news: polite announcement, not an emergency alert
    expect(popup.querySelector("[aria-live]")).toHaveAttribute("aria-live", "polite");
  });

  it.each(["HIKER", "TEMPORARY"] as const)("never asks the server for %s", async (type) => {
    getResolutions.mockResolvedValue([resolution(4, 10)]);
    renderAs(type);
    await nextPoll();

    expect(getResolutions).not.toHaveBeenCalled();
    expect(notice()).not.toBeInTheDocument();
  });

  it("never asks the server for guests", async () => {
    renderAs(null);
    await nextPoll();
    expect(getResolutions).not.toHaveBeenCalled();
  });

  it("says how many other solved emergencies are waiting", async () => {
    const user = userEvent.setup();
    getResolutions.mockResolvedValue([resolution(5, 11, BRUNO), resolution(4, 10)]);
    renderAs("EMPLOYEE");

    const popup = await screen.findByRole("region", { name: "Emergency solved: Bruno returned safely" });
    expect(within(popup).getByText("+1 more returned hiker")).toBeInTheDocument();

    await user.click(within(popup).getByRole("button", { name: "OK, got it" }));
    expect(markResolutionRead).toHaveBeenCalledWith(5);
    expect(await screen.findByRole("region", { name: "Emergency solved: Anna Alpine returned safely" })).toBeInTheDocument();
  });

  it("marks the notice as read for the whole staff and does not show it again before the next poll", async () => {
    const user = userEvent.setup();
    getResolutions.mockResolvedValue([resolution(4, 10)]);
    renderAs("EMPLOYEE");
    await screen.findByRole("region", { name: "Emergency solved: Anna Alpine returned safely" });

    await user.click(screen.getByRole("button", { name: "OK, got it" }));

    expect(markResolutionRead).toHaveBeenCalledWith(4);
    await waitFor(() => expect(notice()).not.toBeInTheDocument());

    await nextPoll();
    expect(notice()).not.toBeInTheDocument();
  });

  it("keeps the notice with the reason when it cannot be marked as read", async () => {
    const user = userEvent.setup();
    getResolutions.mockResolvedValue([resolution(4, 10)]);
    markResolutionRead.mockRejectedValueOnce(new Error("Server unavailable"));
    renderAs("EMPLOYEE");
    await screen.findByRole("region", { name: "Emergency solved: Anna Alpine returned safely" });

    await user.click(screen.getByRole("button", { name: "OK, got it" }));

    const popup = await screen.findByRole("region", { name: "Emergency solved: Anna Alpine returned safely" });
    expect(
      within(popup).getByText("Could not mark the notice as read: Server unavailable. Please try again."),
    ).toBeInTheDocument();

    await user.click(within(popup).getByRole("button", { name: "OK, got it" }));
    await waitFor(() => expect(notice()).not.toBeInTheDocument());
    expect(markResolutionRead).toHaveBeenCalledTimes(2);
  });

  it("keeps polling every 30 seconds and shows a notice that arrives later", async () => {
    renderAs("EMPLOYEE");
    await waitFor(() => expect(getResolutions).toHaveBeenCalledTimes(1));
    expect(notice()).not.toBeInTheDocument();

    getResolutions.mockResolvedValue([resolution(4, 10)]);
    await nextPoll();

    expect(getResolutions).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("region", { name: "Emergency solved: Anna Alpine returned safely" })).toBeInTheDocument();
  });

  it("does not let a failed resolved-notice poll hide the overdue alerts", async () => {
    getAlerts.mockResolvedValue([alert(1, 10)]);
    getResolutions.mockRejectedValueOnce(new Error("Network down"));
    renderAs("EMPLOYEE");

    expect(await screen.findByRole("region", { name: "Bruno is overdue" })).toBeInTheDocument();
    expect(notice()).not.toBeInTheDocument();
  });

  it("sits at the top of the page without blocking it or taking focus", async () => {
    const user = userEvent.setup();
    getResolutions.mockResolvedValue([resolution(4, 10)]);
    renderAs("EMPLOYEE");

    const popup = await screen.findByRole("region", { name: "Emergency solved: Anna Alpine returned safely" });
    const navbar = screen.getByRole("navigation");
    const content = screen.getByRole("main");
    expect(navbar.compareDocumentPosition(popup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(popup.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const position of ["fixed", "absolute", "sticky"]) {
      expect(popup).not.toHaveClass(position);
    }

    await user.type(screen.getByLabelText("Notes"), "Safe and sound");
    expect(screen.getByLabelText("Notes")).toHaveValue("Safe and sound");
    expect(screen.getByLabelText("Notes")).toHaveFocus();
  });

  it("shows both an active overdue hiker and a solved emergency", async () => {
    getAlerts.mockResolvedValue([alert(1, 10)]);
    getResolutions.mockResolvedValue([resolution(4, 11, BRUNO)]);
    renderAs("WARDEN");

    expect(await screen.findByRole("region", { name: "Bruno is overdue" })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Emergency solved: Bruno returned safely" })).toBeInTheDocument();
  });

  it("stops asking and hides the notice at logout", async () => {
    getResolutions.mockResolvedValue([resolution(4, 10)]);
    const view = renderAs("EMPLOYEE");
    await screen.findByRole("region", { name: "Emergency solved: Anna Alpine returned safely" });

    view.logout();
    await nextPoll();

    expect(getResolutions).toHaveBeenCalledTimes(1);
    expect(markResolutionRead).not.toHaveBeenCalled();
    expect(notice()).not.toBeInTheDocument();
  });
});
