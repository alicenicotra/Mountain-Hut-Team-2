import { eq } from "drizzle-orm";

import { db } from "../db/database.ts";
import { hikesTable, usersTable } from "../db/schema.ts";
import { UserRepository } from "../users/user-repository.ts";
import { emailSender, type EmailSender } from "./sender.ts";
import { esc, formatDateTime } from "./utils.ts";

export interface HikerReturnedEmailDetails {
  hikeId: number;
  returnedAt: string;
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

export function renderHikerReturnedEmail(details: HikerReturnedEmailDetails) {
  const hikerName = [details.hikerName, details.hikerSurname]
    .filter(Boolean)
    .join(" ");
  const departure = formatDateTime(details.departureAt);
  const expectedReturn = formatDateTime(details.expectedReturnAt);
  const returned = formatDateTime(details.returnedAt);
  const passagePoints = details.intermediatePoints.join(", ") || "None";
  const hikerEmail = details.hikerEmail ?? "Not provided";
  const hikerPhone = details.hikerPhoneNumber ?? "Not provided";
  const emergencyContactPhone = details.emergencyContactPhone ?? "Not provided";

  const subject = `Hiker returned safely for hike #${details.hikeId}`;
  const text = [
    "HIKER RETURNED SAFELY",
    "",
    "The overdue hiker has confirmed a safe return. The emergency is solved.",
    `Hiker: ${hikerName}`,
    `Hiker email: ${hikerEmail}`,
    `Hiker phone: ${hikerPhone}`,
    `Emergency contact phone: ${emergencyContactPhone}`,
    `Destination: ${details.destination}`,
    `Route: ${details.routeDescription}`,
    `Intermediate points: ${passagePoints}`,
    `Departure: ${departure}`,
    `Expected return: ${expectedReturn}`,
    `Returned: ${returned}`,
    `Hike ID: ${details.hikeId}`,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /></head>
<body style="font-family:sans-serif;color:#1c1917;max-width:560px;margin:auto;padding:24px">
  <h2 style="color:#15803d">Mountain Hut — Hiker Returned Safely</h2>
  <p>The overdue hiker has confirmed a safe return. The emergency is solved.</p>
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
    <li><strong>Returned:</strong> ${esc(returned)}</li>
    <li><strong>Hike ID:</strong> ${details.hikeId}</li>
  </ul>
</body>
</html>`;

  return { subject, text, html };
}

export async function sendHikerReturnedEmail(
  hikeId: number,
  returnedAt: string,
  sender: EmailSender = emailSender,
): Promise<void> {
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

  const recipients = await UserRepository.getWardenEmailAddresses();
  if (recipients.length === 0) {
    throw new Error("No WARDEN email recipients are configured");
  }

  const message = renderHikerReturnedEmail({ ...hike, returnedAt });
  const results = await Promise.allSettled(
    recipients.map((to) => sender.send({ to, ...message })),
  );
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );

  if (failures.length > 0) {
    throw new AggregateError(
      failures.map(({ reason }) => reason),
      `Failed to send hiker returned email for hike ${hikeId} to ${failures.length} WARDEN recipient(s)`,
    );
  }
}
