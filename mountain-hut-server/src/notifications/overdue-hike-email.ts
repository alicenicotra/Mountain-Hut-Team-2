function loadDeliveries(notificationId: number) {
  return db.select().from(scheduledNotificationDeliveriesTable)
    .where(eq(scheduledNotificationDeliveriesTable.scheduledNotificationId, notificationId));
}
import { and, eq } from "drizzle-orm";

import { db } from "../db/database.ts";
import {
  hikesTable,
  scheduledNotificationDeliveriesTable,
  scheduledNotificationsTable,
  usersTable,
} from "../db/schema.ts";
import {
  OVERDUE_NOTIFICATION_THRESHOLDS_HOURS,
  type OverdueNotificationThresholdHours,
} from "../hikes/overdue-notifications.ts";
import { emailSender, type EmailSender } from "./sender.ts";
import { dayFmt, esc, timeFmt } from "./utils.ts";
import { UserRepository } from "../users/user-repository.ts";

export interface OverdueHikeEmailDetails {
  hikeId: number;
  overdueHours: OverdueNotificationThresholdHours;
  hikerName: string;
  hikerSurname: string | null;
  hikerEmail: string | null;
  hikerPhoneNumber: string | null;
  departureAt: string;
  expectedReturnAt: string;
  destination: string;
  routeDescription: string;
  intermediatePoints: string[];
  emergencyContactPhone: string | null;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return `${dayFmt.format(date)} at ${timeFmt.format(date)}`;
}

export function renderOverdueHikeEmail(details: OverdueHikeEmailDetails) {
  const hikerName = [details.hikerName, details.hikerSurname]
    .filter(Boolean)
    .join(" ");
  const departure = formatDateTime(details.departureAt);
  const expectedReturn = formatDateTime(details.expectedReturnAt);
  const passagePoints = details.intermediatePoints.join(", ") || "None";
  const hikerEmail = details.hikerEmail ?? "Not provided";
  const hikerPhone = details.hikerPhoneNumber ?? "Not provided";
  const emergencyContactPhone =
    details.emergencyContactPhone ?? "Not provided";

  const subject = `Overdue hiker alert for hike #${details.hikeId}`;
  const text = [
    "OVERDUE HIKER ALERT",
    "",
    `Hiker: ${hikerName}`,
    `Hiker email: ${hikerEmail}`,
    `Hiker phone: ${hikerPhone}`,
    `Emergency contact phone: ${emergencyContactPhone}`,
    `Destination: ${details.destination}`,
    `Route: ${details.routeDescription}`,
    `Intermediate points: ${passagePoints}`,
    `Departure: ${departure}`,
    `Expected return: ${expectedReturn}`,
    `Overdue threshold: ${details.overdueHours} hours`,
    `Hike ID: ${details.hikeId}`,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /></head>
<body style="font-family:sans-serif;color:#1c1917;max-width:560px;margin:auto;padding:24px">
  <h2 style="color:#b91c1c">Mountain Hut — Overdue Hiker Alert</h2>
  <ul>
    <li><strong>Hiker:</strong> ${esc(hikerName)}</li>
    <li><strong>Hiker email:</strong> ${esc(hikerEmail)}</li>
    <li><strong>Hiker phone:</strong> ${esc(hikerPhone)}</li>
    <li><strong>Emergency contact phone:</strong> ${esc(emergencyContactPhone)}</li>
    <li><strong>Destination:</strong> ${esc(details.destination)}</li>
    <li><strong>Route:</strong> ${esc(details.routeDescription)}</li>
    <li><strong>Intermediate points:</strong> ${esc(passagePoints)}</li>
    <li><strong>Departure:</strong> ${esc(departure)}</li>
    <li><strong>Expected return:</strong> ${esc(expectedReturn)}</li>
    <li><strong>Overdue threshold:</strong> ${details.overdueHours} hours</li>
    <li><strong>Hike ID:</strong> ${details.hikeId}</li>
  </ul>
</body>
</html>`;

  return { subject, text, html };
}

// Call after checking hike completion and before marking the job SENT.
// MH-205 handles the in-app delivery for the same overdue event.
export async function sendOverdueHikeEmail(
  hikeId: number,
  sequenceNumber: number,
  sender: EmailSender = emailSender,
): Promise<void> {
  const overdueHours =
    OVERDUE_NOTIFICATION_THRESHOLDS_HOURS[sequenceNumber - 1];
  if (!Number.isInteger(sequenceNumber) || overdueHours === undefined) {
    throw new RangeError("Notification sequence number must be between 1 and 5");
  }

  const [hike] = await db
    .select({
      hikeId: hikesTable.id,
      departureAt: hikesTable.departureAt,
      expectedReturnAt: hikesTable.expectedReturnAt,
      destination: hikesTable.destination,
      routeDescription: hikesTable.routeDescription,
      intermediatePoints: hikesTable.intermediatePoints,
      emergencyContactPhone: hikesTable.emergencyContactPhone,
      hikerName: usersTable.name,
      hikerSurname: usersTable.surname,
      hikerEmail: usersTable.email,
      hikerPhoneNumber: usersTable.phoneNumber,
    })
    .from(hikesTable)
    .innerJoin(usersTable, eq(hikesTable.userId, usersTable.id))
    .where(eq(hikesTable.id, hikeId))
    .limit(1);

  if (!hike) {
    throw new Error(`Hike ${hikeId} was not found`);
  }

  const [scheduledNotification] = await db
    .select({ id: scheduledNotificationsTable.id })
    .from(scheduledNotificationsTable)
    .where(
      and(
        eq(scheduledNotificationsTable.hikeId, hikeId),
        eq(scheduledNotificationsTable.sequenceNumber, sequenceNumber),
      ),
    )
    .limit(1);

  if (!scheduledNotification) {
    throw new Error(
      `Scheduled notification for hike ${hikeId} sequence ${sequenceNumber} was not found`,
    );
  }

  let deliveries = await loadDeliveries(scheduledNotification.id);

  if (deliveries.length === 0) {
    const recipients = await UserRepository.getWardenEmailAddresses();
    if (recipients.length === 0) {
      throw new Error("No WARDEN email recipients are configured");
    }

    await db
      .insert(scheduledNotificationDeliveriesTable)
      .values(
        recipients.map((recipientEmail) => ({
          scheduledNotificationId: scheduledNotification.id,
          recipientEmail,
        })),
      )
      .onConflictDoNothing();

    deliveries = await loadDeliveries(scheduledNotification.id);
  }

  if (deliveries.length === 0) {
    throw new Error("No WARDEN email recipients are configured");
  }

  const message = renderOverdueHikeEmail({ ...hike, overdueHours });
  const pendingDeliveries = deliveries.filter(
    (delivery) => delivery.status !== "SENT",
  );
  const results = await Promise.allSettled(
    pendingDeliveries.map(async (delivery) => {
      try {
        await sender.send({ to: delivery.recipientEmail, ...message });
      } catch (error) {
        try {
          await db
            .update(scheduledNotificationDeliveriesTable)
            .set({
              status: "FAILED",
              lastError: error instanceof Error ? error.message : String(error),
            })
            .where(eq(scheduledNotificationDeliveriesTable.id, delivery.id));
        } catch (persistenceError) {
          throw new AggregateError(
            [error, persistenceError],
            `Email delivery failed and its error could not be recorded for ${delivery.recipientEmail}`,
          );
        }
        throw error;
      }

      await db
        .update(scheduledNotificationDeliveriesTable)
        .set({ status: "SENT", lastError: null })
        .where(eq(scheduledNotificationDeliveriesTable.id, delivery.id));
    }),
  );
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );

  if (failures.length > 0) {
    throw new AggregateError(
      failures.map(({ reason }) => reason),
      `Failed to send overdue email for hike ${hikeId} to ${failures.length} WARDEN recipient(s)`,
    );
  }
}
