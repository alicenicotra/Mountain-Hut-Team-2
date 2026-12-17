import type { FastifyInstance } from "fastify";

import { SmtpEmailSender, type EmailSender } from "#src/notifications/sender";
import { sendRouteError } from "#src/shared/errors";
import { requireHiker } from "#src/shared/hooks/require-role";

import { BookingError } from "../services/booking.ts";
import { cancelBookingWithDetails } from "../services/cancel-booking.ts";
import {
  bookingEmailDetails,
  sendBookingNotification,
} from "../services/booking-notification.ts";

export async function cancelBookingRoutes(
  app: FastifyInstance,
  options: { emailSender?: EmailSender } = {},
) {
  const mailSender = options.emailSender ?? new SmtpEmailSender();
  app.delete(
    "/bookings/:bookingId",
    {
      preHandler: requireHiker,
      schema: {
        tags: ["Bookings"],
        summary: "Cancel a booking",
        description: `Roles: \`HIKER\`. Cancels a placed booking at any time. All table
reservations for this booking are set to \`CANCELED\`, releasing the seats.`,
        operationId: "cancelBooking",
        // params: bookingParamSchema,
        // response: {
        //   200: canceledBookingSchema.describe("Booking canceled"),
        //   400: errorSchema.describe("Invalid booking id"),
        //   401: errorSchema.describe("Nobody is signed in"),
        //   403: errorSchema.describe(
        //     "The signed-in user does not have the right role",
        //   ),
        //   404: errorSchema.describe(
        //     "The booking does not exist or belongs to someone else",
        //   ),
        //   409: errorSchema.describe(
        //     "The booking is not \`PLACED\`",
        //   ),
        // },
      },
    },
    async (request, reply) => {
      const rawId = (request.params as { bookingId: string }).bookingId;
      const bookingId = Number(rawId);

      if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(bookingId)) {
        return reply.status(400).send({
          error: "Invalid booking ID",
        });
      }

      try {
        const {
          cancellation: result,
          slot,
          partySize,
          description,
          allergens,
        } = await cancelBookingWithDetails({
          bookingId,
          userId: request.user!.id,
        });

        if (request.user!.email) {
          void sendBookingNotification(
            mailSender,
            request.user!.email,
            bookingEmailDetails(
              `MH-${result.id}`,
              `${request.user!.name} ${request.user!.surname ?? ""}`.trim(),
              slot,
              partySize,
              description,
              allergens,
            ),
            "cancellation",
          ).catch((err) => {
            request.log.error(
              { err, bookingId },
              "Failed to send booking cancellation email",
            );
          });
        }
        return reply.status(200).send(result);
      } catch (error) {
        return sendRouteError(request, reply, error, BookingError);
      }
    },
  );
}
