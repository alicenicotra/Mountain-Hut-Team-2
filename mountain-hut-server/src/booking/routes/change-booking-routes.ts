import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { requireHiker } from "#src/shared/hooks/require-role";
import {
  positiveIdField,
  coercedPositiveIdField,
  bookingPartySizeField,
} from "#src/shared/fields";
import { bookingEmailDetails } from "#src/booking/services/booking-email-details";
import { changeBookingWithDetails } from "#src/booking/services/change-booking";
import { sendBookingUpdate } from "#src/booking/services/booking-notification";
import { emailSender } from "#src/notifications/sender";

const bookingParamSchema = z.object({
  bookingId: coercedPositiveIdField,
});

const changeSchema = z
  .object({
    slotId: positiveIdField.optional(),
    partySize: bookingPartySizeField.optional(),
    description: z.string().max(1000).nullable().optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.slotId !== undefined ||
      value.partySize !== undefined ||
      value.description !== undefined,
    {
      message:
        "At least one of slotId, partySize, or description must be supplied",
    },
  );

export async function changeBookingRoutes(app: FastifyInstance) {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.patch(
    "/bookings/:bookingId",
    {
      preHandler: requireHiker,
      schema: {
        tags: ["Bookings"],
        summary: "Change my booking",
        description: `Roles: \`HIKER\`. Moves a booking to another slot, changes the party size,
or both. It is allowed within 48 hours of creating the booking, and the
new slot must still start at least 2 hours later.`,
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
      } = await changeBookingWithDetails({
        ...request.body,
        bookingId,
        userId: request.user!.id,
      });

      // The database transaction has already committed. SMTP is best effort.
      if (hasChanges && request.user!.email) {
        try {
          void sendBookingUpdate(
            emailSender,
            request.user!.email,
            bookingEmailDetails(
              `MH-${result.bookingId}`,
              `${request.user!.name} ${request.user!.surname ?? ""}`.trim(),
              slot,
              result.partySize,
              result.description,
              allergens,
            ),
          ).catch((err) => {
            request.log.error(
              { err, bookingId },
              "Failed to send booking update email",
            );
          });
        } catch (err) {
          request.log.error(
            { err, bookingId },
            "Failed to prepare booking update email",
          );
        }
      }
      return reply.status(StatusCodes.OK).send(result);
    },
  );
}
