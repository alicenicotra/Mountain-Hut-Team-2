import type { EmergencyDetails } from "../../../src/hikes/types/hike.ts";

// MH-260: a full GET /hikes/:id/emergency-details answer; override what a test needs
export function emergencyDetails(overrides: Partial<EmergencyDetails> = {}): EmergencyDetails {
  return {
    id: 42,
    destination: "Rifugio Quintino Sella",
    routeDescription: "Sentiero del Lago Verde",
    intermediatePoints: ["Pian del Re", "Lago Verde"],
    departureAt: "2026-12-14T13:00:00.000Z",
    expectedReturnAt: "2026-12-14T15:00:00.000Z",
    completedAt: null,
    outcome: null,
    emergencyContactPhone: "+39 333 999 8877",
    hiker: { name: "Giulia", surname: "Verdi", phoneNumber: "+39 333 987 6543" },
    partySize: 3,
    partyMembers: [
      { id: 1, name: "Marco", surname: "Bianchi", phoneNumber: "+39 333 111 2222" },
      { id: 2, name: "Luca", surname: null, phoneNumber: null },
    ],
    overdue: {
      isOverdue: true,
      hoursOverdue: 3,
      alertCount: 2,
      latestSequenceNumber: 2,
      latestNotifiedAt: "2026-12-14T18:00:00.000Z",
    },
    ...overrides,
  };
}

export const notOverdue: EmergencyDetails["overdue"] = {
  isOverdue: false,
  hoursOverdue: null,
  alertCount: 0,
  latestSequenceNumber: null,
  latestNotifiedAt: null,
};
