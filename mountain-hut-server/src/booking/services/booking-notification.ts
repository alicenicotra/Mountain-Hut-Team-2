import { dayFmt, timeFmt, esc } from "../../notifications/utils.ts";
import type { EmailSender } from "../../notifications/sender.ts";
import { hutSlotStartMs } from "../rules/booking-rules.ts";

export interface BookingConfirmation {
  reference: string;
  hikerName: string;
  slotStart: Date;
  slotEnd: Date;
  partySize: number;
  requirements?: string;
}

export function bookingEmailDetails(
  reference: string,
  hikerName: string,
  slot: { date: string; from: string; to: string },
  partySize: number,
  description: string | null | undefined,
  allergens: readonly string[],
): BookingConfirmation {
  return {
    reference,
    hikerName,
    slotStart: new Date(hutSlotStartMs(slot.date, slot.from)),
    slotEnd: new Date(hutSlotStartMs(slot.date, slot.to)),
    partySize,
    requirements: formatBookingRequirements(description, allergens),
  };
}

export function formatBookingRequirements(
  description: string | null | undefined,
  allergens: readonly string[] = [],
): string | undefined {
  const details = description?.trim();
  const allergyDetails =
    allergens.length > 0 ? `Allergens: ${allergens.join(", ")}` : undefined;

  if (allergyDetails && details)
    return `${allergyDetails}. Details: ${details}`;
  return allergyDetails ?? details ?? undefined;
}

export async function sendBookingConfirmation(
  sender: EmailSender,
  to: string,
  booking: BookingConfirmation,
): Promise<boolean> {
  try {
    const { subject, text, html } = renderBookingConfirmation(booking);
    await sender.send({ to, subject, text, html });
    return true;
  } catch (err) {
    // Log only the reference and error message: never log requirements (may contain allergy info)
    console.error(
      `Confirmation email failed for booking ${booking.reference}:`,
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

export function renderBookingConfirmation(
  b: BookingConfirmation,
  kind: "confirmation" | "update" | "cancellation" = "confirmation",
) {
  const day = dayFmt.format(b.slotStart);
  const slot = `${timeFmt.format(b.slotStart)}–${timeFmt.format(b.slotEnd)}`;
  const req = b.requirements?.trim() || "None";

  const subject =
    kind === "confirmation"
      ? `Booking confirmation ${b.reference}`
      : kind === "update"
        ? `Booking updated ${b.reference}`
        : `Booking canceled ${b.reference}`;
  const message =
    kind === "confirmation"
      ? "your booking has been confirmed."
      : kind === "update"
        ? "your booking has been updated."
        : "your booking has been canceled.";
  const text = [
    `Hello ${b.hikerName},`,
    message,
    ``,
    `Booking Reference: ${b.reference}`,
    `Date: ${day}`,
    `Time Slot: ${slot}`,
    `Party Size: ${b.partySize}`,
    `Special Requirements: ${req}`,
  ].join("\n");
  const html = `<p>Hello ${esc(b.hikerName)},</p>
<p>${message}</p>
<ul>
<li><strong>Booking Reference:</strong> ${esc(b.reference)}</li>
<li><strong>Date:</strong> ${esc(day)}</li>
<li><strong>Time Slot:</strong> ${esc(slot)}</li>
<li><strong>Party Size:</strong> ${b.partySize}</li>
<li><strong>Special Requirements:</strong> ${esc(req)}</li>
</ul>`;
  return { subject, text, html };
}

export async function sendBookingUpdate(
  sender: EmailSender,
  to: string,
  booking: BookingConfirmation,
): Promise<void> {
  await sender.send({ to, ...renderBookingConfirmation(booking, "update") });
}

export async function sendBookingCancellation(
  sender: EmailSender,
  to: string,
  booking: BookingConfirmation,
): Promise<void> {
  await sender.send({
    to,
    ...renderBookingConfirmation(booking, "cancellation"),
  });
}
