import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getOverdueNotifications,
  getOverdueResolutions,
  markOverdueNotificationRead,
  markOverdueResolutionRead,
} from "../../../src/hikes/api/overdue-api.ts";
import { groupByHike, hoursLate } from "../../../src/hikes/alerts/group-alerts.ts";
import { apiFetch } from "../../../src/shared/api/client.ts";
import type { OverdueNotification, OverdueResolution } from "../../../src/hikes/types/overdue.ts";

vi.mock("../../../src/shared/api/client.ts", () => ({
  apiFetch: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const alert = (id: number, hikeId: number, sequenceNumber: number, createdAt: string): OverdueNotification => ({
  id,
  hikeId,
  sequenceNumber,
  createdAt,
  hike: {
    id: hikeId,
    destination: "Monviso",
    expectedReturnAt: "2030-06-15T16:00:00.000Z",
    emergencyContactPhone: null,
    hiker: { name: "Anna", surname: null, phoneNumber: null },
  },
});

describe("MH-205 overdue alerts API client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads the unread alerts from GET /hikes/overdue-notifications", async () => {
    const alerts = [alert(1, 10, 1, "2030-06-15T18:00:00.000Z")];
    vi.mocked(apiFetch).mockResolvedValueOnce(alerts);

    expect(await getOverdueNotifications()).toEqual(alerts);
    expect(apiFetch).toHaveBeenCalledExactlyOnceWith("/hikes/overdue-notifications");
  });

  it("marks an alert as read with an empty PATCH", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ id: 7, read: true });

    expect(await markOverdueNotificationRead(7)).toEqual({ id: 7, read: true });
    expect(apiFetch).toHaveBeenCalledExactlyOnceWith("/hikes/overdue-notifications/7/read", {
      method: "PATCH",
      headers: {},
    });
  });

  it("reads the unread solved notices from GET /hikes/overdue-notifications/resolved", async () => {
    const resolutions: OverdueResolution[] = [
      {
        id: 4,
        hikeId: 10,
        resolvedAt: "2030-06-15T19:30:00.000Z",
        hike: {
          id: 10,
          destination: "Monviso",
          expectedReturnAt: "2030-06-15T16:00:00.000Z",
          completedAt: "2030-06-15T19:30:00.000Z",
          emergencyContactPhone: null,
          hiker: { name: "Anna", surname: null, phoneNumber: null },
        },
      },
    ];
    vi.mocked(apiFetch).mockResolvedValueOnce(resolutions);

    expect(await getOverdueResolutions()).toEqual(resolutions);
    expect(apiFetch).toHaveBeenCalledExactlyOnceWith("/hikes/overdue-notifications/resolved");
  });

  it("marks a solved notice as read with an empty PATCH", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ id: 4, read: true });

    expect(await markOverdueResolutionRead(4)).toEqual({ id: 4, read: true });
    expect(apiFetch).toHaveBeenCalledExactlyOnceWith("/hikes/overdue-notifications/resolved/4/read", {
      method: "PATCH",
      headers: {},
    });
  });
});

describe("MH-205 grouping the alerts by hike", () => {
  it("turns the alert number into hours of delay", () => {
    expect([1, 2, 3, 4, 5].map(hoursLate)).toEqual([2, 3, 4, 5, 6]);
  });

  it("keeps every id of a hike and the alert with the most delay", () => {
    const groups = groupByHike([
      alert(1, 10, 1, "2030-06-15T18:00:00.000Z"),
      alert(3, 10, 3, "2030-06-15T20:00:00.000Z"),
      alert(2, 10, 2, "2030-06-15T19:00:00.000Z"),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].hikeId).toBe(10);
    expect(groups[0].ids).toEqual([1, 3, 2]);
    expect(groups[0].latest.id).toBe(3);
  });

  it("puts the hike with the latest alert first", () => {
    const groups = groupByHike([
      alert(1, 10, 1, "2030-06-15T18:00:00.000Z"),
      alert(5, 11, 1, "2030-06-15T19:30:00.000Z"),
    ]);

    expect(groups.map((group) => group.hikeId)).toEqual([11, 10]);
  });

  it("gives nothing for no alerts", () => {
    expect(groupByHike([])).toEqual([]);
  });
});
