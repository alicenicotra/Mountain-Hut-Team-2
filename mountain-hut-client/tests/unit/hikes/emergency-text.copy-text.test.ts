import { describe, expect, it } from "vitest";
import {
  emergencyDetailsText,
  emergencyStatus,
  formatEmergencyTime,
} from "../../../src/hikes/utils/emergency-text.ts";
import { emergencyDetails, notOverdue } from "./emergency-details.fixture.ts";

// A fixed zone, so the test gives the same text on every machine
const ROME = "Europe/Rome";

describe("MH-260 emergency details copy text", () => {
  it("writes dates out with the time zone", () => {
    expect(formatEmergencyTime("2026-12-14T15:00:00.000Z", ROME)).toBe("Mon, 14 Dec 2026, 16:00 CET");
  });

  it("puts one fact per line, label first, in a fixed order", () => {
    expect(emergencyDetailsText(emergencyDetails(), ROME).split("\n")).toEqual([
      "EMERGENCY DETAILS – Hike #42",
      "Status: OVERDUE by 3 hours",
      "Hiker: Giulia Verdi",
      "Hiker phone: +39 333 987 6543",
      "Emergency contact phone: +39 333 999 8877",
      "Party size: 3 (hiker included)",
      "Member 1: Marco Bianchi, phone +39 333 111 2222",
      "Member 2: Luca, phone Not provided",
      "Destination: Rifugio Quintino Sella",
      "Route: Sentiero del Lago Verde",
      "Passage points: Pian del Re → Lago Verde",
      "Departure: Mon, 14 Dec 2026, 14:00 CET",
      "Expected return: Mon, 14 Dec 2026, 16:00 CET",
      "Returned: Not yet",
      "Overdue alerts sent: 2 (latest Mon, 14 Dec 2026, 19:00 CET)",
    ]);
  });

  it("says Not provided for missing phones and None for missing passage points", () => {
    const text = emergencyDetailsText(
      emergencyDetails({
        hiker: { name: "Giulia", surname: null, phoneNumber: null },
        emergencyContactPhone: null,
        intermediatePoints: [],
        partySize: 1,
        partyMembers: [],
        overdue: notOverdue,
      }),
      ROME,
    );

    expect(text).toContain("Hiker: Giulia\n");
    expect(text).toContain("Hiker phone: Not provided");
    expect(text).toContain("Emergency contact phone: Not provided");
    expect(text).toContain("Passage points: None");
    expect(text).not.toContain("Member 1");
    // No alerts: no alerts line
    expect(text).not.toContain("Overdue alerts sent");
  });

  it("keeps a route of several lines on one line", () => {
    const text = emergencyDetailsText(emergencyDetails({ routeDescription: "Trail 12\n  then trail 14" }), ROME);
    expect(text).toContain("Route: Trail 12 / then trail 14");
  });

  it("shows when the hiker came back", () => {
    const text = emergencyDetailsText(
      emergencyDetails({ completedAt: "2026-12-14T16:30:00.000Z", outcome: "COMPLETED", overdue: notOverdue }),
      ROME,
    );
    expect(text).toContain("Status: Completed (back at the hut)");
    expect(text).toContain("Returned: Mon, 14 Dec 2026, 17:30 CET");
  });

  it("gives the status of each kind of hike", () => {
    expect(emergencyStatus(emergencyDetails({ overdue: { ...notOverdue, isOverdue: true, hoursOverdue: 1 } }))).toBe(
      "OVERDUE by 1 hour",
    );
    expect(emergencyStatus(emergencyDetails({ overdue: notOverdue }))).toBe("On the mountain");
    expect(
      emergencyStatus(emergencyDetails({ outcome: "CANCELLED", completedAt: "2026-12-14T12:00:00.000Z", overdue: notOverdue })),
    ).toBe("Cancelled");
  });

  it("does not say that a hiker who has not left yet is on the mountain", () => {
    const details = emergencyDetails({ overdue: notOverdue });
    const departure = Date.parse(details.departureAt);

    expect(emergencyStatus(details, departure - 1)).toBe("Not departed yet");
    expect(emergencyStatus(details, departure)).toBe("On the mountain");
  });

  it("copies the status of a hike that has not left yet", () => {
    const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
    const text = emergencyDetailsText(
      emergencyDetails({
        departureAt: new Date(tomorrow).toISOString(),
        expectedReturnAt: new Date(tomorrow + 60 * 60 * 1000).toISOString(),
        overdue: notOverdue,
      }),
      ROME,
    );
    expect(text).toContain("Status: Not departed yet\n");
  });
});
