import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { requireStaff } from "#src/shared/hooks/require-role";
import { listBookingsInRange } from "../services/list-bookings.ts";
import {
  bookingListItemSchema,
  listRangeQuerySchema,
} from "../schemas/list-booking-schemas.ts";

export const listBookingRoutes: FastifyPluginAsync = async (server) => {
  const typed = server.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/bookings",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Bookings"],
        summary: "List bookings in a date range",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Returns all bookings (including `CANCELED`) between `from` and `to` inclusive, sorted by date and slot start time.",
        querystring: listRangeQuerySchema,
        response: {
          [StatusCodes.OK]: z.array(bookingListItemSchema),
        },
      },
    },
    async (request, reply) => {
      const bookings = await listBookingsInRange(
        request.query.from,
        request.query.to,
      );

      return reply.status(StatusCodes.OK).send(bookings);
    },
  );
};
