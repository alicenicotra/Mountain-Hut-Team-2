import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { SmtpEmailSender, type EmailSender } from "#src/notifications/sender";
import { sendRouteError } from "#src/shared/errors";
import { requireRole } from "#src/shared/hooks/require-role";
import { notifyReservationChange } from "#src/notifications/reservation-change-notification";

import { BookingError } from "../services/booking.ts";
import {
  cancelBookingByWardenWithDetails,
  cancelBookingWithDetails,
} from "../services/cancel-booking.ts";
import {
  bookingEmailDetails,
  sendBookingNotification,
} from "../services/booking-notification.ts";

const cancelReasonSchema = z
  .object({
    reason: z.string().max(500).optional(),
  })
  .strict();

export async function cancelBookingRoutes(
  app: FastifyInstance,
  options: { emailSender?: EmailSender } = {},
) {
  const mailSender = options.emailSender ?? new SmtpEmailSender();
  app.delete(
    "/bookings/:bookingId",
    {
      preHandler: requireRole(["HIKER", "WARDEN"]),
      schema: {
        tags: ["Bookings"],
        summary: "Cancel a booking",
        description: `Roles: \`HIKER\`, \`WARDEN\`. Hikers may cancel only their own
bookings at any time. Wardens may cancel any placed booking before its slot
starts. Canceled table reservations release their seats. Wardens may provide an
optional cancellation reason of up to 500 characters; the hiker is notified.`,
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
        if (request.user!.type === "WARDEN") {
          const parsedBody = cancelReasonSchema.safeParse(request.body ?? {});
          if (!parsedBody.success) {
            return reply.status(400).send({
              error: "Invalid request body",
              details: parsedBody.error.issues,
            });
          }

          const { booking } = await cancelBookingByWardenWithDetails({
            bookingId,
            wardenId: request.user!.id,
          });
          const notification = await notifyReservationChange(
            {
              reservationId: bookingId,
              type: "CANCELLED",
              reason: parsedBody.data.reason,
            },
            {
              log: {
                error: (err, message) =>
                  request.log.error({ err, bookingId }, message),
              },
            },
          );
          if (!notification) {
            throw new Error(
              `Reservation cancellation notification could not be created for booking ${bookingId}`,
            );
          }
          return reply.status(200).send(booking);
        }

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
