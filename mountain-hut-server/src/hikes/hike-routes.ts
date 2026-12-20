import { errorSchema } from "#src/shared/schemas";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { hikeIdParamsSchema, hikePartySchema } from "./party-validation.ts";
import { listHikeParty, replaceHikeParty } from "./party-members.ts";

import {
  requireAccount,
  requireHiker,
  requireStaff,
} from "#src/shared/hooks/require-role";
import { validateHikeChronology } from "#src/hikes/hike-validation";
import {
  emergencyDetailsSchema,
  hikeParamsSchema,
  overdueNotificationReadSchema,
  overdueNotificationSchema,
  overdueResolutionReadSchema,
  overdueResolutionSchema,
  registerHikeSchema,
  staffHikeQuerySchema,
} from "#src/hikes/hike-schema";
import { HikeRepository } from "#src/hikes/hike-repository";
import { completeHike, withOutcome } from "#src/hikes/hike-completion";
import { getHikeEmergencyDetails } from "#src/hikes/emergency-details";
import { OverdueNotificationRepository } from "#src/hikes/overdue-notification-repository";

export const hikeRoutes: FastifyPluginAsync = async (server) => {
  const typed = server.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Hikes"],
        summary: "List hikes for hut staff",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Without filters returns all hikes. Optional departureAt (latest departure) and expectedReturnAt (earliest expected return) are inclusive overlap bounds. status=active includes started, uncompleted hikes, even overdue. Ordered by expected return time, then hike ID; includes hiker contact details.",
        querystring: staffHikeQuerySchema,
      },
    },
    async (request, reply) => {
      return reply
        .status(StatusCodes.OK)
        .send(await HikeRepository.listRegisteredHikes(request.query));
    },
  );

  typed.get(
    "/:id/party-members",
    {
      preHandler: requireAccount,
      schema: {
        tags: ["Hikes"],
        summary: "Get hike party size and companion details",
        description: `
Returns the total party size and the list of additional companions registered for a hike.

- Hikers can view only their own hikes, while employees and managers can view any hike.
- Returns 404 if the hike does not exist or is not accessible to the caller.
`,
        params: hikeIdParamsSchema,
      },
    },
    async (request, reply) => {
      const ownerId =
        request.user!.type === "HIKER" ? request.user!.id : undefined;
      const party = await listHikeParty(request.params.id, ownerId);

      if (!party) {
        return reply
          .status(StatusCodes.NOT_FOUND)
          .send({ error: "Hike not found" });
      }

      return reply.status(StatusCodes.OK).send(party);
    },
  );

  typed.put(
    "/:id/party-members",
    {
      preHandler: requireHiker,
      schema: {
        tags: ["Hikes"],
        summary: "Replace hike party size and companion details",
        description: `
Updates the total party size and replaces the list of additional companions for a hike owned by the authenticated hiker.

- Accepts up to partySize - 1 additional members (with required name and optional surname and phone number), or an empty list to reset to a solo hike.
- The party can be changed until the hike starts. Returns 409 once it has started or after it was completed or cancelled.
- Returns 404 if the hike does not exist or belongs to another hiker.
`,
        params: hikeIdParamsSchema,
        body: hikePartySchema,
      },
    },
    async (request, reply) => {
      const result = await replaceHikeParty(
        request.params.id,
        request.user!.id,
        request.body,
      );

      switch (result.status) {
        case "not-found":
          return reply
            .status(StatusCodes.NOT_FOUND)
            .send({ error: "Hike not found" });
        case "closed":
          return reply
            .status(StatusCodes.CONFLICT)
            .send({ error: "The party can no longer be changed for this hike" });
        case "replaced":
          return reply.status(StatusCodes.OK).send(result.party);
      }
    },
  );

  typed.get(
    "/mine",
    {
      preHandler: requireHiker,
      schema: {
        tags: ["Hikes"],
        summary: "List my registered hikes",
        description:
          "Roles: `HIKER`. The account is determined from the session, not request parameters. " +
            "Each hike has `completedAt` and `outcome` (`COMPLETED`, `CANCELLED`, or null while not confirmed).",
      },
    },
    async (request, reply) => {
      const hikes = await HikeRepository.listMyHikes(request.user!.id);
      return reply.status(StatusCodes.OK).send(hikes.map(withOutcome));
    },
  );

  typed.post(
    "/",
    {
      preHandler: requireHiker,
      schema: {
        tags: ["Hikes"],
        summary: "Register my planned hike",
        description:
          "Roles: `HIKER`. Departure must be in the future, return after departure, and a hike lasts at most 24 hours. " +
          "It cannot overlap another hike of the same hiker. Date-times must contain Z or an explicit UTC offset.",
        body: registerHikeSchema,
      },
    },
    async (request, reply) => {
      const chronologyError = validateHikeChronology(request.body);
      if (chronologyError) {
        return reply
          .status(StatusCodes.BAD_REQUEST)
          .send({ error: chronologyError });
      }

      // MH-183: a hiker cannot be on two hikes at the same time
      const overlapping = await HikeRepository.findOverlappingHike(
        request.user!.id,
        request.body.departureAt,
        request.body.expectedReturnAt,
      );
      if (overlapping) {
        return reply
          .status(StatusCodes.CONFLICT)
          .send({ error: "You already have a hike registered at this time" });
      }

      const hike = await HikeRepository.registerHike(
        request.user!.id,
        request.body,
      );
      return reply.status(StatusCodes.CREATED).send(withOutcome(hike));
    },
  );

  typed.patch(
    "/:id/complete",
    {
      preHandler: requireHiker,
      schema: {
        tags: ["Hikes"],
        summary: "Mark my hike as completed",
        description:
          "Roles: `HIKER`. Sets `completedAt` to the current time. No request body. " +
          "Doing it before the planned departure means the hike is cancelled, and `outcome` is `CANCELLED`; " +
          "otherwise it is `COMPLETED`. 404 if the hike does not exist or belongs to another hiker, " +
          "409 if it was already completed or cancelled (nothing changes).",
        operationId: "completeHike",
        params: hikeParamsSchema,
      },
    },
    async (request, reply) => {
      const result = await completeHike(request.params.id, request.user!.id);
      switch (result.status) {
        case "not-found":
          return reply
            .status(StatusCodes.NOT_FOUND)
            .send({ error: "Hike not found" });
        case "already-completed":
          return reply
            .status(StatusCodes.CONFLICT)
            .send({ error: "Hike already completed or cancelled" });
        case "completed":
          return reply.status(StatusCodes.OK).send(result.hike);
      }
    },
  );

  // MH-258: staff-only emergency details for rescue services
  typed.get(
    "/:id/emergency-details",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Hikes"],
        summary: "Get emergency details for a hike",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Returns route, expected return, hiker and emergency contacts, " +
          "party size and companions, and current overdue status for a hike.",
        operationId: "getHikeEmergencyDetails",
        params: hikeParamsSchema,
        response: {
          [StatusCodes.OK]: emergencyDetailsSchema,
          [StatusCodes.NOT_FOUND]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const details = await getHikeEmergencyDetails(request.params.id);
      if (!details) {
        return reply
          .status(StatusCodes.NOT_FOUND)
          .send({ error: "Hike not found" });
      }
      return reply.status(StatusCodes.OK).send(details);
    },
  );

  // MH-204: staff-only overdue hike alerts (unread & not yet completed)
  typed.get(
    "/overdue-notifications",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Hikes"],
        summary: "List unread overdue hike notifications",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Returns unread in-app overdue alerts for hikes that are still active (not completed or cancelled), newest first.",
        operationId: "listUnreadOverdueNotifications",
        response: {
          [StatusCodes.OK]: z.array(overdueNotificationSchema),
        },
      },
    },
    async (_request, reply) => {
      const alerts = await OverdueNotificationRepository.listUnread();
      return reply.status(StatusCodes.OK).send(alerts);
    },
  );

  typed.patch(
    "/overdue-notifications/:id/read",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Hikes"],
        summary: "Mark an overdue hike notification as read",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Marks a single overdue notification as read for all staff.",
        operationId: "markOverdueNotificationRead",
        params: hikeParamsSchema,
        response: {
          [StatusCodes.OK]: overdueNotificationReadSchema,
          [StatusCodes.NOT_FOUND]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const updated = await OverdueNotificationRepository.markAsRead(
        request.params.id,
      );
      if (!updated) {
        return reply
          .status(StatusCodes.NOT_FOUND)
          .send({ error: "Overdue notification not found" });
      }
      return reply
        .status(StatusCodes.OK)
        .send({ id: request.params.id, read: true });
    },
  );

  // MH-24: staff-only notices that an overdue hiker returned safely
  typed.get(
    "/overdue-notifications/resolved",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Hikes"],
        summary: "List unread resolved overdue hike notifications",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Returns unread in-app notices for overdue hikes whose hiker has confirmed a safe arrival, newest first.",
        operationId: "listUnreadOverdueResolutions",
        response: {
          [StatusCodes.OK]: z.array(overdueResolutionSchema),
        },
      },
    },
    async (_request, reply) => {
      const resolutions = await OverdueNotificationRepository.listUnreadResolved();
      return reply.status(StatusCodes.OK).send(resolutions);
    },
  );

  typed.patch(
    "/overdue-notifications/resolved/:id/read",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Hikes"],
        summary: "Mark a resolved overdue hike notification as read",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Marks a safe-return notice as read for all staff.",
        operationId: "markOverdueResolutionRead",
        params: hikeParamsSchema,
        response: {
          [StatusCodes.OK]: overdueResolutionReadSchema,
          [StatusCodes.NOT_FOUND]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const updated =
        await OverdueNotificationRepository.markResolutionAsRead(
          request.params.id,
        );
      if (!updated) {
        return reply
          .status(StatusCodes.NOT_FOUND)
          .send({ error: "Overdue resolution notification not found" });
      }
      return reply
        .status(StatusCodes.OK)
        .send({ id: request.params.id, read: true });
    },
  );
};
