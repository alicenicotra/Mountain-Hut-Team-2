import { sendValidationError } from "#src/shared/errors";
import { coercedPositiveIdField, dateField } from "#src/shared/fields";
import type { FastifyInstance } from "fastify";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { getAvailability } from "../services/availability.ts";

const querySchema = z.object({
  date: dateField,
  partySize: coercedPositiveIdField.max(1000).default(1),
  slotId: coercedPositiveIdField.optional(),
});

export async function availabilityRoutes(app: FastifyInstance) {
  app.get(
    "/availability",
    {
      schema: {
        tags: ["Availability"],
        summary: "Check the free seats of a day",
        description:
          "A day with no slots answers `200` with an empty `slots` list.",
        operationId: "getAvailability",
        // querystring: querySchema,
        // response: {
        //   [StatusCodes.OK]: availabilityResponseSchema.describe(
        //     "The slots of that day, by start time",
        //   ),
        //   [StatusCodes.BAD_REQUEST]: errorSchema,
        //   [StatusCodes.NOT_FOUND]: errorSchema.describe(
        //     "`slotId` is not a slot of that day",
        //   ),
        // },
      },
    },
    async (request, reply) => {
      const parsed = querySchema.safeParse(request.query);

      if (!parsed.success) {
        return sendValidationError(reply, "Invalid query parameters", parsed.error.issues);
      }

      const { date, partySize, slotId } = parsed.data;
      const availability = await getAvailability(date, partySize);

      if (slotId === undefined) {
        return availability;
      }

      const slot = availability.slots.find((item) => item.slotId === slotId);

      if (!slot) {
        return reply.status(StatusCodes.NOT_FOUND).send({
          error: "Slot not configured for date",
        });
      }

      return { date, partySize, slots: [slot] };
    },
  );
}
