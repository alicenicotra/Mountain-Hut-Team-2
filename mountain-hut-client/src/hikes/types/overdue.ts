// MH-24: an in-app overdue alert, as returned by GET /hikes/overdue-notifications (MH-204)
export interface OverdueNotification {
  id: number;
  hikeId: number;
  sequenceNumber: number; // 1 = 2 hours late ... 5 = 6 hours late
  createdAt: string;
  hike: {
    id: number;
    destination: string;
    expectedReturnAt: string;
    emergencyContactPhone: string | null;
    hiker: {
      name: string;
      surname: string | null;
      phoneNumber: string | null;
    };
  };
}

// All the unread alerts of one hike, shown as a single pop-up
export interface OverdueHikeAlert {
  hikeId: number;
  latest: OverdueNotification; // the alert with the most hours of delay
  ids: number[]; // every unread alert of the hike
}

// MH-24: a staff notice that an overdue hiker confirmed a safe return,
// as returned by GET /hikes/overdue-notifications/resolved
export interface OverdueResolution {
  id: number;
  hikeId: number;
  resolvedAt: string;
  hike: {
    id: number;
    destination: string;
    expectedReturnAt: string;
    completedAt: string;
    emergencyContactPhone: string | null;
    hiker: {
      name: string;
      surname: string | null;
      phoneNumber: string | null;
    };
  };
}
