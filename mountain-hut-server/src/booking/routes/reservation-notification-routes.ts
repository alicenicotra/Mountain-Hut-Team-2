import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { ReservationNotificationRepository } from "#src/booking/repositories/reservation-notification-repository";
import { coercedPositiveIdField } from "#src/shared/fields";
import { requireHiker } from "#src/shared/hooks/require-role";
import { errorSchema } from "#src/shared/schemas";

const notificationParamsSchema = z.object({
  id: coercedPositiveIdField,
});

const notificationQuerySchema = z.object({
  unreadOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

const reservationChangeItemSchema = z.object({
  field: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
});

const reservationNotificationSchema = z.object({
  id: z.number().int(),
  reservationId: z.number().int(),
  type: z.enum(["MODIFIED", "CANCELLED"]),
  changes: z.array(reservationChangeItemSchema),
  reason: z.string().nullable(),
  read: z.boolean(),
  createdAt: z.string(),
  reservation: z.object({
    id: z.number().int(),
    date: z.string(),
    from: z.string(),
    to: z.string(),
    tableCode: z.string(),
    partySize: z.number().int(),
    status: z.enum(["PLACED", "FULFILLED", "CANCELED"]),
  }),
});

const notificationReadSchema = z.object({
  id: z.number().int(),
  read: z.literal(true),
});

export const reservationNotificationRoutes: FastifyPluginAsync = async (
  server,
) => {
  const typed = server.withTypeProvider<ZodTypeProvider>();

  // MH-243: hiker-only list of reservation change/cancellation notifications
  typed.get(
    "/reservation-notifications",
    {
      preHandler: requireHiker,
      schema: {
        tags: ["Bookings"],
        summary: "List my reservation change notifications",
        description:
          "Roles: `HIKER`. Returns in-app notifications when staff modify or cancel one of the hiker's reservations, newest first. Use `unreadOnly=true` to return only unread notifications.",
        operationId: "listMyReservationNotifications",
        querystring: notificationQuerySchema,
        response: {
          [StatusCodes.OK]: z.array(reservationNotificationSchema),
        },
      },
    },
    async (request, reply) => {
      const notifications =
        await ReservationNotificationRepository.listForHiker(
          request.user!.id,
          { unreadOnly: request.query.unreadOnly },
        );
      return reply.status(StatusCodes.OK).send(notifications);
    },
  );

  // MH-243: mark a single reservation notification as read
  typed.patch(
    "/reservation-notifications/:id/read",
    {
      preHandler: requireHiker,
      schema: {
        tags: ["Bookings"],
        summary: "Mark a reservation notification as read",
        description:
          "Roles: `HIKER`. Marks a single reservation notification owned by the authenticated hiker as read. Returns 404 if not found or owned by another user.",
        operationId: "markReservationNotificationRead",
        params: notificationParamsSchema,
        response: {
          [StatusCodes.OK]: notificationReadSchema,
          [StatusCodes.NOT_FOUND]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const updated = await ReservationNotificationRepository.markAsRead(
        request.params.id,
        request.user!.id,
      );
      if (!updated) {
        return reply
          .status(StatusCodes.NOT_FOUND)
          .send({ error: "Reservation notification not found" });
      }
      return reply
        .status(StatusCodes.OK)
        .send({ id: request.params.id, read: true });
    },
  );
};
