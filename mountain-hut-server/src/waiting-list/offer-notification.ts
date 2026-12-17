import { and, eq, gt, isNull } from "drizzle-orm";

import { db } from "../db/database.ts";
import { timeSlotTable, usersTable, waitingListTable } from "../db/schema.ts";
import { env } from "../config.ts";
import { emailSender, type EmailSender } from "../notifications/sender.ts";
import { dayFmt, esc, timeFmt } from "../notifications/utils.ts";

export const OFFER_EMAIL_RETRY_DELAY_MS = 10 * 60 * 1000;

export interface WaitingListOfferEmailDetails {
  email: string;
  hikerName: string;
  date: string;
  from: string;
  to: string;
  partySize: number;
  offerExpiresAt: string;
}

export function renderWaitingListOfferEmail(
  details: WaitingListOfferEmailDetails,
  appUrl = env.APP_URL,
) {
  const expiresAt = new Date(details.offerExpiresAt);
  const deadline = `${dayFmt.format(expiresAt)} at ${timeFmt.format(expiresAt)}`;
  const bookingsUrl = new URL(
    "/my-bookings?tab=waiting-list",
    appUrl,
  ).toString();
  const subject = "A table is available from the Mountain Hut waiting list";
  const text = [
    `Hi ${details.hikerName},`,
    "",
    `A table for ${details.partySize} ${details.partySize === 1 ? "person" : "people"} is available on ${details.date}, ${details.from}–${details.to}.`,
    `Accept this offer by ${deadline}; after that, the seats will be offered to the next hiker.`,
    "",
    `Open My bookings: ${bookingsUrl}`,
    "",
    "— Mountain Hut Team",
  ].join("\n");
  const safeName = esc(details.hikerName);
  const safeDate = esc(details.date);
  const safeFrom = esc(details.from);
  const safeTo = esc(details.to);
  const safeDeadline = esc(deadline);
  const safeUrl = esc(bookingsUrl);
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /></head>
<body style="font-family:sans-serif;color:#1c1917;max-width:480px;margin:auto;padding:24px">
  <h2 style="color:#0369a1">Mountain Hut — Waiting List Offer</h2>
  <p>Hi ${safeName},</p>
  <p>A table for <strong>${details.partySize} ${details.partySize === 1 ? "person" : "people"}</strong> is available on <strong>${safeDate}</strong> (${safeFrom}–${safeTo}).</p>
  <p>Accept this offer by <strong>${safeDeadline}</strong>; after that, the seats will be offered to the next hiker.</p>
  <p><a href="${safeUrl}" style="color:#0369a1">Open My bookings</a></p>
  <p style="color:#78716c;font-size:0.9em">— Mountain Hut Team</p>
</body>
</html>`;

  return { to: details.email, subject, text, html };
}

export async function sendWaitingListOfferEmail(
  details: WaitingListOfferEmailDetails,
  sender: EmailSender = emailSender,
): Promise<void> {
  await sender.send(renderWaitingListOfferEmail(details));
}

export async function deliverPendingWaitingListOfferEmails(options: {
  retryAt: Map<number, number>;
  log: { error(details: object, message: string): void };
  now?: () => Date;
  sendEmail?: EmailSender["send"];
}): Promise<void> {
  const now = options.now ?? (() => new Date());
  const sendEmail =
    options.sendEmail ?? ((message) => emailSender.send(message));
  const currentTime = now();
  const offers = await db
    .select({
      id: waitingListTable.id,
      email: usersTable.email,
      hikerName: usersTable.name,
      date: timeSlotTable.date,
      from: timeSlotTable.from,
      to: timeSlotTable.to,
      partySize: waitingListTable.partySize,
      offerExpiresAt: waitingListTable.offerExpiresAt,
    })
    .from(waitingListTable)
    .innerJoin(usersTable, eq(waitingListTable.userId, usersTable.id))
    .innerJoin(timeSlotTable, eq(waitingListTable.slotId, timeSlotTable.id))
    .where(
      and(
        eq(waitingListTable.status, "OFFERED"),
        isNull(waitingListTable.offerEmailSentAt),
        gt(waitingListTable.offerExpiresAt, currentTime.toISOString()),
      ),
    );
  const activeOfferIds = new Set(offers.map((offer) => offer.id));
  for (const id of options.retryAt.keys()) {
    if (!activeOfferIds.has(id)) options.retryAt.delete(id);
  }

  for (const offer of offers) {
    if ((options.retryAt.get(offer.id) ?? 0) > currentTime.getTime()) continue;
    try {
      if (!offer.email || !offer.offerExpiresAt) {
        throw new Error("Offer is missing its hiker email or expiry time");
      }
      await sendWaitingListOfferEmail(
        {
          email: offer.email,
          hikerName: offer.hikerName,
          date: offer.date,
          from: offer.from,
          to: offer.to,
          partySize: offer.partySize,
          offerExpiresAt: offer.offerExpiresAt,
        },
        { send: sendEmail },
      );
      await db
        .update(waitingListTable)
        .set({ offerEmailSentAt: now().toISOString() })
        .where(
          and(
            eq(waitingListTable.id, offer.id),
            eq(waitingListTable.status, "OFFERED"),
            isNull(waitingListTable.offerEmailSentAt),
          ),
        );
      options.retryAt.delete(offer.id);
    } catch (error) {
      options.retryAt.set(
        offer.id,
        now().getTime() + OFFER_EMAIL_RETRY_DELAY_MS,
      );
      options.log.error(
        {
          entryId: offer.id,
          reason: error instanceof Error ? error.message : String(error),
        },
        "Waiting list offer email failed",
      );
    }
  }
}
