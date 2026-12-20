import { describe, expect, it, vi } from "vitest";

import {
  renderBookingConfirmation,
  sendBookingNotification,
} from "#src/booking/services/booking-notification";

const booking = {
  reference: "MH-15",
  hikerName: "Mario <Rossi>",
  slotStart: new Date("2026-12-15T11:00:00Z"),
  slotEnd: new Date("2026-12-15T13:00:00Z"),
  partySize: 4,
  requirements: "<script>test</script>",
};

describe("MH-175 update email", () => {
  it("distinguishes updates from confirmations and escapes HTML", () => {
    const update = renderBookingConfirmation(booking, "update");
    expect(update.subject).toBe("Booking updated MH-15");
    expect(update.text).toContain("your booking has been updated.");
    expect(update.text).toContain("Time Slot: 12:00 PM–2:00 PM");
    expect(update.html).not.toContain("<script>");
    expect(renderBookingConfirmation(booking).subject).toBe(
      "Booking confirmation MH-15",
    );
  });
  it("passes one correctly addressed message to the sender", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    await sendBookingNotification(
      { send },
      "hiker@example.test",
      booking,
      "update",
    );
    expect(send).toHaveBeenCalledExactlyOnceWith({
      to: "hiker@example.test",
      ...renderBookingConfirmation(booking, "update"),
    });
  });
});
