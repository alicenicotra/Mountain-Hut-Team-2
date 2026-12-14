import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import z from "zod";

import { requireStaff } from "#src/shared/hooks/require-role";
import { dateField } from "#src/shared/fields";
import { listBookingsInRange } from "../services/list-bookings.ts";
import { StatusCodes } from "http-status-codes";

const listRangeQuerySchema = z
  .object({
    from: dateField,
    to: dateField,
  })
  .refine((value) => value.from <= value.to, {
    message: "`from` must be on or before `to`",
    path: ["from"],
  });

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
