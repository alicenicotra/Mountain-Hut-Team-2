import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { requireAccount } from "#src/shared/hooks/require-role";
import {
  positiveIdField,
  coercedPositiveIdField,
  bookingPartySizeField,
} from "#src/shared/fields";
import { changeBookingWithDetails } from "#src/booking/services/change-booking";
import {
  sendBookingNotification,
  bookingEmailDetails,
} from "#src/booking/services/booking-notification";
import { emailSender } from "#src/notifications/sender";
import { notifyReservationChange } from "#src/notifications/reservation-change-notification";

const bookingParamSchema = z.object({
  bookingId: coercedPositiveIdField,
});

const changeSchema = z
  .object({
    slotId: positiveIdField.optional(),
    partySize: bookingPartySizeField.optional(),
    description: z.string().max(1000).nullable().optional(),
    allergenIds: z.array(positiveIdField).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.slotId !== undefined ||
      value.partySize !== undefined ||
      value.description !== undefined ||
      value.allergenIds !== undefined,
    {
      message:
        "At least one of slotId, partySize, description, or allergenIds must be supplied",
    },
  );

export async function changeBookingRoutes(app: FastifyInstance) {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.patch(
    "/bookings/:bookingId",
    {
      preHandler: requireAccount,
      schema: {
        tags: ["Bookings"],
        summary: "Change a booking",
        description: `Roles: \`HIKER\`, \`EMPLOYEE\`, \`WARDEN\`. Moves a booking to another slot,
changes the party size, updates the description, replaces the allergens
(\`allergenIds\`, where \`[]\` clears them), or any combination. Hikers may
only change their own bookings at least 48 hours before the slot; staff may
change any placed booking until the slot starts.`,
        params: bookingParamSchema,
        body: changeSchema,
      },
    },
    async (request, reply) => {
      const { bookingId } = request.params;

      const {
        booking: result,
        slot,
        allergens,
        hasChanges,
        changes,
      } = await changeBookingWithDetails({
        ...request.body,
        bookingId,
        userId: request.user!.id,
      });

      // The database transaction has already committed. SMTP is best effort.
      if (request.user?.type === "HIKER" && hasChanges && request.user.email) {
        void sendBookingNotification(
          emailSender,
          request.user.email,
          bookingEmailDetails(
            `MH-${result.bookingId}`,
            `${request.user.name} ${request.user.surname ?? ""}`.trim(),
            slot,
            result.partySize,
            result.description,
            allergens,
          ),
          "update",
        );
      }

      // MH-14: tell the hiker what staff changed, in the app and by email.
      // The change is already saved, so a failure here must not fail the request.
      if (request.user?.type !== "HIKER" && hasChanges) {
        try {
          await notifyReservationChange(
            { reservationId: bookingId, type: "MODIFIED", changes },
            {
              log: request.log,
              // Do not keep staff waiting for the mail server
              sendEmail: async (mail) => {
                void emailSender.send(mail).catch((err) => {
                  request.log.error(
                    { err, bookingId },
                    "Failed to send reservation change email",
                  );
                });
              },
            },
          );
        } catch (err) {
          request.log.error(
            { err, bookingId },
            "Failed to notify the hiker of a reservation change",
          );
        }
      }

      return reply.status(StatusCodes.OK).send(result);
    },
  );
}
