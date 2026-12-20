import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSlot,
  createTable,
  getSlot,
  getSlots,
  getTables,
} from "../../../src/slots/api/slots-api.ts";

function fakeResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "",
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe("slots-api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("getTables fetches GET /api/v1/tables", async () => {
    const tables = [{ id: 1, code: "T1", seats: 4 }];
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, tables));
    vi.stubGlobal("fetch", fetchMock);

    expect(await getTables()).toEqual(tables);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/tables");
  });

  it("createTable posts to /api/v1/tables", async () => {
    const table = { id: 2, code: "T2", seats: 6 };
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(201, table));
    vi.stubGlobal("fetch", fetchMock);

    expect(await createTable({ code: "T2", seats: 6 })).toEqual(table);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/tables",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ code: "T2", seats: 6 }),
      }),
    );
  });

  it("getSlots fetches GET /api/v1/slots with from and to range", async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, []));
    vi.stubGlobal("fetch", fetchMock);

    expect(await getSlots("2026-12-01")).toEqual([]);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/v1/slots?from=2026-12-01&to=2026-12-01",
    );
  });

  it("getSlot fetches one slot by ID", async () => {
    const slot = { id: 12, date: "2026-12-01", from: "12:00", to: "14:00", totalSeats: 4, tables: [] };
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, slot));
    vi.stubGlobal("fetch", fetchMock);

    expect(await getSlot(12)).toEqual(slot);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/slots/12");
  });

  it("createSlot posts to /api/v1/slots", async () => {
    const payload = {
      date: "2026-12-01",
      from: "12:00",
      to: "14:00",
      tableIds: [1],
      menuIds: [1],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(fakeResponse(201, { id: 1, ...payload }));
    vi.stubGlobal("fetch", fetchMock);

    await createSlot(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/slots",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(payload),
      }),
    );
  });
});
