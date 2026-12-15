import { describe, expect, it } from "vitest";

import {
  describeBookingChanges,
  type BookingSnapshot,
} from "#src/booking/rules/booking-changes";

const booking: BookingSnapshot = {
  date: "2026-12-17",
  from: "12:00",
  to: "14:00",
  partySize: 6,
  tableCodes: ["T2", "T4"],
  description: null,
  allergens: ["Milk"],
};

describe("describeBookingChanges (MH-14)", () => {
  it("returns nothing for the same booking, whatever the table order", () => {
    expect(
      describeBookingChanges(booking, { ...booking, tableCodes: ["T4", "T2"] }),
    ).toEqual([]);
  });

  it("lists a move to another day and time", () => {
    expect(
      describeBookingChanges(booking, {
        ...booking,
        date: "2026-12-18",
        from: "13:00",
        to: "15:00",
      }),
    ).toEqual([
      { field: "date", before: "2026-12-17", after: "2026-12-18" },
      { field: "timeSlot", before: "12:00–14:00", after: "13:00–15:00" },
    ]);
  });

  it("uses null for removed allergens", () => {
    expect(
      describeBookingChanges(booking, { ...booking, allergens: [] }),
    ).toEqual([{ field: "allergens", before: "Milk", after: null }]);
  });
});
