import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";

import { z } from "zod";

import { menuSchema } from "#src/menus/menu-schema";
import { sendRouteError, sendValidationError } from "#src/shared/errors";
import { requireStaff } from "#src/shared/hooks/require-role";
import { errorSchema } from "#src/shared/schemas";
import { SlotError, createSlot, getSlot, listSlots } from "./slots.ts";
import { copyWeeklySchedule } from "./copy-week.ts";
import { customizeSlotMenu, getSlotMenus, removeSlotMenu } from "./slot-menus.ts";
import {
  copyWeekSchema,
  createSlotSchema,
  customizeSlotMenuSchema,
  listSlotsQuerySchema,
  slotIdParamsSchema,
  slotMenuParamsSchema,
  slotParamsSchema,
} from "./slots-schema.ts";
import { StatusCodes } from "http-status-codes";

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

  typed.get(
    "/slots/:slotId/menus",
    {
      schema: {
        tags: ["Slots"],
        summary: "List the menus assigned to a given slot.",
        params: slotIdParamsSchema,
        response: {
          [StatusCodes.OK]: z.array(menuSchema),
          [StatusCodes.NOT_FOUND]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const menus = await getSlotMenus(request.params.slotId);
      return reply.status(StatusCodes.OK).send(menus);
    },
  );

  typed.post(
    "/slots/:slotId/menus/:menuId",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Slots"],
        summary: "Customize a menu for a single slot",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Shared menus are copied to an EXTRAORDINARY menu for this slot. An EXTRAORDINARY menu assigned only to this slot is updated in place.",
        params: slotMenuParamsSchema,
        body: customizeSlotMenuSchema,
      },
    },
    async (request, reply) => {
      const menu = await customizeSlotMenu(
        request.params.slotId,
        request.params.menuId,
        request.body,
      );
      const status = menu.id === request.params.menuId
        ? StatusCodes.OK
        : StatusCodes.CREATED;
      return reply.status(status).send(menu);
    },
  );

  typed.delete(
    "/slots/:slotId/menus/:menuId",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Slots"],
        summary: "Remove a menu from a single slot",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Unlinks the menu from the given slot only, and deletes it if it is an unreferenced EXTRAORDINARY menu.",
        params: slotMenuParamsSchema,
      },
    },
    async (request, reply) => {
      await removeSlotMenu(request.params.slotId, request.params.menuId);
      return reply.status(StatusCodes.NO_CONTENT).send(null);
    },
  );
};
