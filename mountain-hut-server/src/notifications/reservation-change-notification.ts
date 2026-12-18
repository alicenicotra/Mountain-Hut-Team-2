import { and, eq } from "drizzle-orm";

import { db } from "#src/db/database";
import type { DbExecutor } from "#src/db/types";
import {
  reservationNotificationsTable,
  reservationsTable,
  tablesTable,
  timeSlotTable,
  usersTable,
  type ReservationChangeItem,
  type ReservationNotificationType,
} from "#src/db/schema";
import { emailSender, type EmailSender } from "./sender.ts";
import { esc } from "./utils.ts";

export interface NotifyReservationChangeInput {
  reservationId: number;
  type: ReservationNotificationType;
  changes?: ReservationChangeItem[];
  reason?: string | null;
  now?: Date;
}

export interface ReservationChangeEmailDetails {
  reservationId: number;
  type: ReservationNotificationType;
  hikerName: string;
  slotDate: string;
  slotFrom: string;
  slotTo: string;
  tableCode: string;
  partySize: number;
  changes: ReservationChangeItem[];
  reason: string | null;
}

export interface ReservationChangeEmailDelivery {
  to: string;
  details: ReservationChangeEmailDetails;
}

export function renderReservationChangeEmail(
  details: ReservationChangeEmailDetails,
): { subject: string; text: string; html: string } {
  const actionLabel =
    details.type === "CANCELLED" ? "cancelled" : "modified";
  const subject = `Your Mountain Hut reservation #${details.reservationId} was ${actionLabel}`;

  const changeLines =
    details.changes.length > 0
      ? details.changes.map(
          (c) => `- ${c.field}: ${c.before ?? "—"} -> ${c.after ?? "—"}`,
        )
      : [];
  const tableLabel = details.tableCode.includes(",") ? "tables" : "table";

  const textParts = [
    `Hi ${details.hikerName},`,
    "",
    `Your reservation (#${details.reservationId}) for ${details.slotDate} (${details.slotFrom} - ${details.slotTo}, ${tableLabel} ${details.tableCode}, party of ${details.partySize}) has been ${actionLabel} by hut staff.`,
  ];
  if (details.reason) {
    textParts.push("", `Reason: ${details.reason}`);
  }
  if (changeLines.length > 0) {
    textParts.push("", "Changes:", ...changeLines);
  }
  textParts.push("", "— Mountain Hut Team");

  const safeName = esc(details.hikerName);
  const safeDate = esc(details.slotDate);
  const safeFrom = esc(details.slotFrom);
  const safeTo = esc(details.slotTo);
  const safeTable = esc(details.tableCode);
  const safeReason = details.reason ? esc(details.reason) : null;

  const changesHtml =
    details.changes.length > 0
      ? `<p><strong>Changes:</strong></p><ul>${details.changes
          .map(
            (c) =>
              `<li><strong>${esc(c.field)}:</strong> ${esc(c.before ?? "—")} &rarr; ${esc(c.after ?? "—")}</li>`,
          )
          .join("")}</ul>`
      : "";

  const reasonHtml = safeReason
    ? `<p><strong>Reason:</strong> ${safeReason}</p>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /></head>
<body style="font-family:sans-serif;color:#1c1917;max-width:480px;margin:auto;padding:24px">
  <h2 style="color:#16a34a">Mountain Hut — Reservation ${details.type === "CANCELLED" ? "Cancelled" : "Updated"}</h2>
  <p>Hi ${safeName},</p>
  <p>Your reservation <strong>#${details.reservationId}</strong> for <strong>${safeDate}</strong> (${safeFrom} - ${safeTo}, ${tableLabel} ${safeTable}, party of ${details.partySize}) has been <strong>${actionLabel}</strong> by hut staff.</p>
  ${reasonHtml}
  ${changesHtml}
  <p style="color:#78716c;font-size:0.9em">— Mountain Hut Team</p>
</body>
</html>`;

  return { subject, text: textParts.join("\n"), html };
}

async function loadReservationChangeContext(
  executor: DbExecutor,
  input: NotifyReservationChangeInput,
) {
  const [row] = await executor
    .select({
      reservationId: reservationsTable.id,
      userId: reservationsTable.userId,
      slotId: reservationsTable.slotId,
      createdAt: reservationsTable.createdAt,
      status: reservationsTable.status,
      hikerName: usersTable.name,
      hikerEmail: usersTable.email,
      slotDate: timeSlotTable.date,
      slotFrom: timeSlotTable.from,
      slotTo: timeSlotTable.to,
    })
    .from(reservationsTable)
    .innerJoin(usersTable, eq(reservationsTable.userId, usersTable.id))
    .innerJoin(timeSlotTable, eq(reservationsTable.slotId, timeSlotTable.id))
    .where(eq(reservationsTable.id, input.reservationId))
    .limit(1);

  if (!row) return null;

  const bookingRows = await executor
    .select({
      partySize: reservationsTable.partySize,
      tableCode: tablesTable.code,
    })
    .from(reservationsTable)
    .innerJoin(tablesTable, eq(reservationsTable.tableId, tablesTable.id))
    .where(
      and(
        eq(reservationsTable.userId, row.userId),
        eq(reservationsTable.slotId, row.slotId),
        eq(reservationsTable.createdAt, row.createdAt),
        eq(reservationsTable.status, row.status),
      ),
    );

  return {
    userId: row.userId,
    hikerEmail: row.hikerEmail,
    details: {
      reservationId: row.reservationId,
      type: input.type,
      hikerName: row.hikerName,
      slotDate: row.slotDate,
      slotFrom: row.slotFrom,
      slotTo: row.slotTo,
      tableCode: [...new Set(bookingRows.map(({ tableCode }) => tableCode))]
        .join(", "),
      partySize: bookingRows.reduce((total, booking) => total + booking.partySize, 0),
      changes: input.changes ?? [],
      reason: input.reason ?? null,
    } satisfies ReservationChangeEmailDetails,
  };
}

export async function createReservationChangeNotification(
  executor: DbExecutor,
  input: NotifyReservationChangeInput,
) {
  const context = await loadReservationChangeContext(executor, input);
  if (!context) return null;

  const [notification] = await executor
    .insert(reservationNotificationsTable)
    .values({
      reservationId: context.details.reservationId,
      userId: context.userId,
      type: input.type,
      changes: context.details.changes,
      reason: context.details.reason,
      read: false,
      createdAt: (input.now ?? new Date()).toISOString(),
    })
    .returning();
  if (!notification) return null;

  const email: ReservationChangeEmailDelivery | null = context.hikerEmail
    ? { to: context.hikerEmail, details: context.details }
    : null;
  return { notification, email };
}

export async function sendReservationChangeEmail(
  delivery: ReservationChangeEmailDelivery | null,
  deps: {
    sendEmail?: EmailSender["send"];
    log?: { error: (err: unknown, msg?: string) => void };
  } = {},
) {
  if (!delivery) return false;

  const send = deps.sendEmail ?? ((mail) => emailSender.send(mail));
  try {
    await send({
      to: delivery.to,
      ...renderReservationChangeEmail(delivery.details),
    });
    return true;
  } catch (err) {
    deps.log?.error(
      err,
      `Failed to send reservation ${delivery.details.type.toLowerCase()} email for reservation #${delivery.details.reservationId}`,
    );
    return false;
  }
}

export async function notifyReservationChange(
  input: NotifyReservationChangeInput,
  deps: {
    sendEmail?: EmailSender["send"];
    log?: { error: (err: unknown, msg?: string) => void };
  } = {},
) {
  const created = await createReservationChangeNotification(db, input);
  if (!created) return null;
  const emailSent = await sendReservationChangeEmail(created.email, deps);
  return { notification: created.notification, emailSent };
}
