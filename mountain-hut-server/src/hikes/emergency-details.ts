import { asc, desc, eq } from "drizzle-orm";

import { db } from "#src/db/database";
import {
  hikePartyMembersTable,
  hikesTable,
  overdueNotificationsTable,
  usersTable,
} from "#src/db/schema";
import { withOutcome } from "#src/hikes/hike-completion";
import { hikerContact, hikerContactProjection } from "#src/hikes/hiker-contact";
import { OVERDUE_NOTIFICATION_THRESHOLDS_HOURS } from "#src/hikes/overdue-notifications";

const HOUR_MS = 60 * 60 * 1000;
const OVERDUE_AFTER_HOURS = OVERDUE_NOTIFICATION_THRESHOLDS_HOURS[0];

/**
 * Staff-only emergency dossier for a single hike (MH-258):
 * route, expected return, party members, emergency contacts, and overdue status.
 */
export async function getHikeEmergencyDetails(
  hikeId: number,
  now: Date = new Date(),
) {
  const [row] = await db
    .select({
      id: hikesTable.id,
      userId: hikesTable.userId,
      departureAt: hikesTable.departureAt,
      expectedReturnAt: hikesTable.expectedReturnAt,
      destination: hikesTable.destination,
      routeDescription: hikesTable.routeDescription,
      intermediatePoints: hikesTable.intermediatePoints,
      emergencyContactPhone: hikesTable.emergencyContactPhone,
      partySize: hikesTable.partySize,
      completedAt: hikesTable.completedAt,
      createdAt: hikesTable.createdAt,
      ...hikerContactProjection,
    })
    .from(hikesTable)
    .innerJoin(usersTable, eq(hikesTable.userId, usersTable.id))
    .where(eq(hikesTable.id, hikeId))
    .limit(1);

  if (!row) return null;

  const [partyMembers, alerts] = await Promise.all([
    db
      .select({
        id: hikePartyMembersTable.id,
        name: hikePartyMembersTable.name,
        surname: hikePartyMembersTable.surname,
        phoneNumber: hikePartyMembersTable.phoneNumber,
      })
      .from(hikePartyMembersTable)
      .where(eq(hikePartyMembersTable.hikeId, hikeId))
      .orderBy(asc(hikePartyMembersTable.id)),
    db
      .select({
        sequenceNumber: overdueNotificationsTable.sequenceNumber,
        createdAt: overdueNotificationsTable.createdAt,
      })
      .from(overdueNotificationsTable)
      .where(eq(overdueNotificationsTable.hikeId, hikeId))
      .orderBy(
        desc(overdueNotificationsTable.sequenceNumber),
        desc(overdueNotificationsTable.id),
      ),
  ]);

  const { hikerName, hikerSurname, hikerPhoneNumber, ...hikeFields } = row;
  const { outcome } = withOutcome(hikeFields);

  const elapsedHours = Math.floor(
    (now.getTime() - Date.parse(row.expectedReturnAt)) / HOUR_MS,
  );
  const isOverdue =
    row.completedAt === null && elapsedHours >= OVERDUE_AFTER_HOURS;

  const latestAlert = alerts[0] ?? null;

  return {
    id: row.id,
    destination: row.destination,
    routeDescription: row.routeDescription,
    intermediatePoints: row.intermediatePoints,
    departureAt: row.departureAt,
    expectedReturnAt: row.expectedReturnAt,
    completedAt: row.completedAt,
    outcome,
    emergencyContactPhone: row.emergencyContactPhone,
    hiker: hikerContact({ hikerName, hikerSurname, hikerPhoneNumber }),
    partySize: row.partySize,
    partyMembers,
    overdue: {
      isOverdue,
      hoursOverdue: isOverdue ? elapsedHours : null,
      alertCount: alerts.length,
      latestSequenceNumber: latestAlert?.sequenceNumber ?? null,
      latestNotifiedAt: latestAlert?.createdAt ?? null,
    },
  };
}
