import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";

import { sendRouteError, sendValidationError } from "#src/shared/errors";
import { requireStaff } from "#src/shared/hooks/require-role";
import { SlotError, createSlot, getSlot, listSlots } from "./slots.ts";
import { copyWeeklySchedule } from "./copy-week.ts";
import {
  copyWeekSchema,
  createSlotSchema,
  listSlotsQuerySchema,
  slotParamsSchema,
} from "./slots-schema.ts";

export const slotRoutes: FastifyPluginAsync = async (server) => {
  const typed = server.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/slots",
    {
      schema: {
        tags: ["Slots"],
        summary: "List the slots in a date range",
        querystring: listSlotsQuerySchema,
      },
    },
    async (request) => listSlots(request.query.from, request.query.to),
  );

  typed.post(
    "/slots/copy-week",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Slots"],
        summary: "Repeat a week's slots and table allocations",
        description: `Roles: \`EMPLOYEE\`, \`WARDEN\`.

Copies slot times and existing table associations from a Monday-Sunday source week into one or more consecutive destination weeks.

- It does not copy table records, reservations or menus.
- Existing destination slots (overlapping or not) are replaced only when none has active bookings.
- Canceled bookings in replaced slots are deleted.
- If any destination week has active bookings, no destination week is modified (409).
- Both start dates must be Mondays; the first destination Monday must not be in the past.
- The source and destination periods cannot overlap.`,
        operationId: "copyWeeklySchedule",
        // body: copyWeekSchema,
        // response: {
        //   [StatusCodes.CREATED]: copyWeekResponseSchema,
        //   [StatusCodes.NOT_FOUND]: errorSchema,
        //   [StatusCodes.CONFLICT]: errorSchema,
        // },
      },
    },
    async (request, reply) => {
      const parsed = copyWeekSchema.safeParse(request.body);
      if (!parsed.success) {
        return sendValidationError(
          reply,
          "Invalid request body",
          parsed.error.issues,
        );
      }
      try {
        return reply.status(201).send(await copyWeeklySchedule(parsed.data));
      } catch (error) {
        return sendRouteError(request, reply, error, SlotError);
      }
    },
  );

  typed.get(
    "/slots/:id",
    {
      schema: {
        tags: ["Slots"],
        summary: "Get a slot",
        operationId: "getSlot",
        // params: slotParamsSchema,
        // response: {
        //   [StatusCodes.OK]: slotSchema,
        //   [StatusCodes.NOT_FOUND]: errorSchema,
        // },
      },
    },
    async (request, reply) => {
      const parsed = slotParamsSchema.safeParse(request.params);

      if (!parsed.success) {
        return sendValidationError(
          reply,
          "Invalid path parameters",
          parsed.error.issues,
        );
      }

      try {
        return await getSlot(parsed.data.id);
      } catch (error) {
        return sendRouteError(request, reply, error, SlotError);
      }
    },
  );

  typed.post(
    "/slots",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Slots"],
        summary: "Create a slot",
        description: "Roles: `EMPLOYEE`, `WARDEN`.",
        operationId: "createSlot",
        // body: createSlotSchema,
        // response: {
        //   [StatusCodes.CREATED]: slotSchema,
        //   [StatusCodes.NOT_FOUND]: errorSchema,
        //   [StatusCodes.CONFLICT]: errorSchema,
        // },
      },
    },
    async (request, reply) => {
      const parsed = createSlotSchema.safeParse(request.body);

      if (!parsed.success) {
        return sendValidationError(
          reply,
          "Invalid request body",
          parsed.error.issues,
        );
      }

      try {
        const slot = await createSlot(parsed.data);
        return reply.status(201).send(slot);
      } catch (error) {
        return sendRouteError(request, reply, error, SlotError);
      }
    },
  );
};
