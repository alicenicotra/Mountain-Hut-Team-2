// MH-139 / MH-22 hike API contract
export type HikeOutcome = "COMPLETED" | "CANCELLED";

export interface Hike {
  id: number;
  userId: number;
  departureAt: string;
  expectedReturnAt: string;
  destination: string;
  routeDescription: string;
  intermediatePoints: string[];
  emergencyContactPhone: string | null;
  partySize: number; // MH-217: everyone on the hike, the hiker included
  createdAt: string;
  completedAt?: string | null;
  outcome?: HikeOutcome | null;
}

// MH-217 party members: only the other members, never the hiker
export interface PartyMemberRequest {
  name: string;
  surname?: string;
  phoneNumber?: string;
}

export interface HikePartyRequest {
  partySize: number;
  members: PartyMemberRequest[]; // at most partySize - 1
}

export interface PartyMember {
  id: number;
  hikeId: number;
  name: string;
  surname: string | null;
  phoneNumber: string | null;
}

export interface HikeParty {
  partySize: number;
  members: PartyMember[];
}

export interface RegisterHikeRequest {
  departureAt: string;
  expectedReturnAt: string;
  destination: string;
  routeDescription: string;
  intermediatePoints?: string[];
  emergencyContactPhone?: string;
  party?: HikePartyRequest;
}

// GET /hikes (staff only): a hike with the hiker's contact details
export interface StaffHike extends Hike {
  hiker: {
    name: string;
    surname: string;
    phoneNumber: string | null;
  };
}

// MH-25: GET /hikes/:id/emergency-details (staff only), for rescue services
export interface EmergencyDetails {
  id: number;
  destination: string;
  routeDescription: string;
  intermediatePoints: string[];
  departureAt: string;
  expectedReturnAt: string;
  completedAt: string | null;
  outcome: HikeOutcome | null;
  emergencyContactPhone: string | null;
  hiker: {
    name: string;
    surname: string | null;
    phoneNumber: string | null;
  };
  partySize: number; // the hiker included
  partyMembers: {
    id: number;
    name: string;
    surname: string | null;
    phoneNumber: string | null;
  }[];
  overdue: {
    isOverdue: boolean;
    hoursOverdue: number | null;
    alertCount: number;
    latestSequenceNumber: number | null;
    latestNotifiedAt: string | null;
  };
}
