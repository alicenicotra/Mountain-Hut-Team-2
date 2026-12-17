import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelStaffBooking } from "../../../src/booking/api/bookings-api.ts";
import { ApiError } from "../../../src/shared/api/client.ts";
import type { StaffBooking } from "../../../src/booking/types/booking.ts";

// Minimal fake of a fetch Response
function fakeResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "",
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

const CANCELED: StaffBooking = {
  bookingId: 12,
  status: "CANCELED",
  partySize: 2,
  description: null,
  allergens: [],
  date: "2026-11-05",
  slot: { id: 1, from: "19:00", to: "21:00" },
  hiker: { id: 7, name: "Mario", surname: "Rossi", phoneNumber: null, email: null },
  tables: [],
};

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(fakeResponse(status, body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// Story MH-15: the warden cancels a reservation (the backend, MH-242, is not merged yet)
describe("cancelStaffBooking", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends DELETE /api/v1/bookings/:id with the trimmed reason, and returns the updated booking", async () => {
    const fetchMock = stubFetch(200, CANCELED);

    const booking = await cancelStaffBooking(12, "  The hut must close because of a storm ");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/bookings/12");
    expect(options.method).toBe("DELETE");
    expect(options.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(options.body)).toEqual({ reason: "The hut must close because of a storm" });
    expect(booking).toEqual(CANCELED);
  });

  it.each([
    ["no reason", undefined],
    ["an empty reason", ""],
    ["a blank reason", "   "],
  ])("sends no body and no JSON content type with %s", async (_, reason) => {
    const fetchMock = stubFetch(200, CANCELED);

    await cancelStaffBooking(12, reason);

    const [, options] = fetchMock.mock.calls[0];
    expect(options.method).toBe("DELETE");
    expect(options.body).toBeUndefined();
    expect(options.headers).toEqual({});
  });

  it("throws ApiError with the backend message when the reservation cannot be canceled (409)", async () => {
    stubFetch(409, { error: "Only placed bookings can be canceled" });

    const error = await cancelStaffBooking(12).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: "Only placed bookings can be canceled" });
  });
});
