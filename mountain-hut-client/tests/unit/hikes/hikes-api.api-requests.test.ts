import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getHikeParty,
  getMyHikes,
  registerHike,
  getRegisteredHikes,
  completeHike,
  getHikeEmergencyDetails,
  updateHikeParty,
} from "../../../src/hikes/api/hikes-api.ts";
import { apiFetch } from "../../../src/shared/api/client.ts";

vi.mock("../../../src/shared/api/client.ts", () => ({
  apiFetch: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const hike = {
  id: 7,
  userId: 1,
  departureAt: "2030-06-15T06:00:00.000Z",
  expectedReturnAt: "2030-06-15T15:00:00.000Z",
  destination: "Lake",
  routeDescription: "Lake loop on trail 12",
  intermediatePoints: ["Trail 12 junction"],
  emergencyContactPhone: null,
  partySize: 1,
  createdAt: "2030-06-01 10:00:00",
};

describe("MH-140 hikes API client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("posts a new hike to /hikes and returns the saved one", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(hike);
    const request = {
      departureAt: hike.departureAt,
      expectedReturnAt: hike.expectedReturnAt,
      destination: hike.destination,
      routeDescription: hike.routeDescription,
      intermediatePoints: hike.intermediatePoints,
    };

    expect(await registerHike(request)).toEqual(hike);
    expect(apiFetch).toHaveBeenCalledWith("/hikes", {
      method: "POST",
      body: JSON.stringify(request),
    });
  });

  it("reads the emergency details of a hike (MH-260)", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ id: 7 });

    expect(await getHikeEmergencyDetails(7)).toEqual({ id: 7 });
    expect(apiFetch).toHaveBeenCalledWith("/hikes/7/emergency-details");
  });

  it("reads the hiker's own hikes from /hikes/mine", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce([hike]);

    expect(await getMyHikes()).toEqual([hike]);
    expect(apiFetch).toHaveBeenCalledWith("/hikes/mine");
  });

  it("sends the party with the hike (MH-217)", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ ...hike, partySize: 3 });
    const request = {
      departureAt: hike.departureAt,
      expectedReturnAt: hike.expectedReturnAt,
      destination: hike.destination,
      routeDescription: hike.routeDescription,
      party: { partySize: 3, members: [{ name: "Anna" }] },
    };

    await registerHike(request);

    expect(apiFetch).toHaveBeenCalledWith("/hikes", {
      method: "POST",
      body: JSON.stringify(request),
    });
  });

  it("reads the party of a hike from /hikes/:id/party-members (MH-217)", async () => {
    const party = {
      partySize: 3,
      members: [{ id: 1, hikeId: 7, name: "Anna", surname: null, phoneNumber: null }],
    };
    vi.mocked(apiFetch).mockResolvedValueOnce(party);

    expect(await getHikeParty(7)).toEqual(party);
    expect(apiFetch).toHaveBeenCalledWith("/hikes/7/party-members");
  });

  it("updates the party of a hike with PUT /hikes/:id/party-members (MH-23)", async () => {
    const party = {
      partySize: 2,
      members: [{ id: 1, hikeId: 7, name: "Anna", surname: null, phoneNumber: null }],
    };
    vi.mocked(apiFetch).mockResolvedValueOnce(party);
    const request = { partySize: 2, members: [{ name: "Anna" }] };

    expect(await updateHikeParty(7, request)).toEqual(party);
    expect(apiFetch).toHaveBeenCalledWith("/hikes/7/party-members", {
      method: "PUT",
      body: JSON.stringify(request),
    });
  });

  it("completes or cancels a hike without sending a JSON body", async () => {
    const completed = {
      ...hike,
      completedAt: "2030-06-15T07:00:00.000Z",
      outcome: "CANCELLED" as const,
    };
    vi.mocked(apiFetch).mockResolvedValueOnce(completed);

    expect(await completeHike(hike.id)).toEqual(completed);
    expect(apiFetch).toHaveBeenCalledWith(`/hikes/${hike.id}/complete`, {
      method: "PATCH",
      headers: {},
    });
  });

  it("passes on the errors of the backend", async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(
      new Error("Departure must be in the future"),
    );

    await expect(getMyHikes()).rejects.toThrow(
      "Departure must be in the future",
    );
  });

  it("encodes optional filters on the unified staff endpoint", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce([]);
    const departureAt = "2030-06-15T14:00:00+02:00";
    const expectedReturnAt = "2030-06-15T08:00:00Z";
    await getRegisteredHikes({
      departureAt,
      expectedReturnAt,
      status: "active",
    });
    const url = new URL(
      vi.mocked(apiFetch).mock.calls[0][0],
      "http://localhost",
    );
    expect(url.pathname).toBe("/hikes");
    expect(url.searchParams.get("departureAt")).toBe(departureAt);
    expect(url.searchParams.get("expectedReturnAt")).toBe(expectedReturnAt);
    expect(url.searchParams.get("status")).toBe("active");
  });

  it("reads all registered hikes for staff from /hikes", async () => {
    const staffHike = {
      ...hike,
      hiker: { name: "Mario", surname: "Rossi", phoneNumber: null },
    };
    vi.mocked(apiFetch).mockResolvedValueOnce([staffHike]);

    expect(await getRegisteredHikes()).toEqual([staffHike]);
    expect(apiFetch).toHaveBeenCalledWith("/hikes");
  });
});
