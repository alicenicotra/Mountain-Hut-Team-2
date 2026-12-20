import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteMenuForSlot,
  editMenuForSlot,
  getAssignedSlotMenus,
  getAvailableSlotMenus,
} from "../../../src/slots/api/slot-menus-api.ts";

afterEach(() => vi.unstubAllGlobals());

describe("MH-116 slot menu API", () => {
  it("loads saved menus and removes canceled ones from selection", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { id: 1, name: "Hut Lunch", type: "TEMPLATE", dishes: [] },
        { id: 2, name: "Vegetarian", type: "MODIFIED", dishes: [] },
        { id: 3, name: "Retired", type: "CANCELED", dishes: [] },
      ],
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(getAvailableSlotMenus()).resolves.toEqual([
      { id: 1, name: "Hut Lunch", type: "TEMPLATE" },
      { id: 2, name: "Vegetarian", type: "MODIFIED" },
    ]);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/menus", expect.any(Object));
  });

  it("loads the menus assigned to one slot with their dishes", async () => {
    const assignedMenus = [
      { id: 1, name: "Hut Lunch", type: "TEMPLATE", dishes: [] },
      { id: 2, name: "Slot menu", type: "EXTRAORDINARY", dishes: [] },
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => assignedMenus,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getAssignedSlotMenus(12)).resolves.toEqual(assignedMenus);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/slots/12/menus", expect.any(Object));
  });

  it("posts menu edits to the selected slot and menu", async () => {
    const result = {
      id: 8,
      name: "Vegetarian (slot)",
      type: "EXTRAORDINARY",
      dishIds: [2, 5, 8],
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => result,
    });
    vi.stubGlobal("fetch", fetchMock);
    const input = { name: "Vegetarian", dishes: [2, 5, 8] };

    await expect(editMenuForSlot(12, 4, input)).resolves.toEqual(result);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/slots/12/menus/4", {
      headers: { "Content-Type": "application/json" },
      method: "POST",
      body: JSON.stringify(input),
    });
  });

  it("deletes a menu only from the selected slot", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(deleteMenuForSlot(12, 4)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/slots/12/menus/4", {
      headers: {},
      method: "DELETE",
    });
  });
});
