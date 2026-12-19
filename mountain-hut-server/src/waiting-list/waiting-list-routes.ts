import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireHiker } from "#src/shared/hooks/require-role";
import { positiveIdField, bookingPartySizeField } from "#src/shared/fields";
import { sendRouteError, sendValidationError } from "#src/shared/errors";
import { SmtpEmailSender, type EmailSender } from "#src/notifications/sender";
import {
  bookingEmailDetails,
  sendBookingNotification,
} from "../booking/services/booking-notification.ts";
import {
  acceptWaitingListOffer,
  declineWaitingListOffer,
  joinWaitingList,
  listMyWaitingList,
  withdrawWaitingList,
  WaitingListError,
} from "./waiting-list-service.ts";

const joinSchema = z.object({
  slotId: positiveIdField,
  partySize: bookingPartySizeField,
  description: z.string().max(1000).optional(),
  requirements: z.string().max(1000).optional(),
  allergenIds: z.array(positiveIdField).optional().default([]),
}).strict();

export interface WaitingListRoutesOptions {
  emailSender?: EmailSender;
}

export async function waitingListRoutes(
  app: FastifyInstance,
  options: WaitingListRoutesOptions = {},
) {
  const mailSender = options.emailSender ?? new SmtpEmailSender();

  app.get("/waiting-list/mine", {
    preHandler: requireHiker,
    schema: {
      tags: ["Waiting list"],
      summary: "List my active waiting list requests",
      operationId: "listMyWaitingList",
    },
  }, async (request, reply) => {
    try {
      return reply.status(200).send(await listMyWaitingList(request.user!.id));
    } catch (error) {
      return sendRouteError(request, reply, error, WaitingListError);
    }
  });

  app.post("/waiting-list", {
    preHandler: requireHiker,
    schema: { tags: ["Waiting list"], summary: "Join a waiting list", operationId: "joinWaitingList" },
  }, async (request, reply) => {
    const parsed = joinSchema.safeParse(request.body);
    if (!parsed.success) return sendValidationError(reply, "Invalid request body", parsed.error.issues);
    try {
      const { slotId, partySize, description, requirements, allergenIds } = parsed.data;
      const entry = await joinWaitingList({ userId: request.user!.id, slotId, partySize, description: description ?? requirements, allergenIds });
      return reply.status(201).send(entry);
    } catch (error) {
      return sendRouteError(request, reply, error, WaitingListError);
    }
  });

  app.post("/waiting-list/:entryId/accept", {
    preHandler: requireHiker,
    schema: {
      tags: ["Waiting list"],
      summary: "Accept my active waiting list offer",
      operationId: "acceptWaitingListOffer",
    },
  }, async (request, reply) => {
    const raw = (request.params as { entryId: string }).entryId;
    const id = Number(raw);
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(id)) {
      return reply.status(400).send({ error: "Invalid waiting list request ID" });
    }
    try {
      const booking = await acceptWaitingListOffer(request.user!.id, id);
      if (request.user!.email) {
        try {
          const reference = `MH-${booking.reservations[0]?.reservationId ?? booking.slotId}`;
          const hikerName =
            `${request.user!.name} ${request.user!.surname ?? ""}`.trim();
          const details = bookingEmailDetails(
            reference,
            hikerName,
            booking,
            booking.partySize,
            booking.description,
            booking.allergens.map((allergen) => allergen.name),
          );
          void sendBookingNotification(
            mailSender,
            request.user!.email,
            details,
            "confirmation",
          ).catch((error) => {
            request.log.error(error, "Failed to send accepted booking confirmation email");
          });
        } catch (error) {
          request.log.error(error, "Error preparing accepted booking confirmation email");
        }
      }
      return reply.status(200).send(booking);
    } catch (error) {
      return sendRouteError(request, reply, error, WaitingListError);
    }
  });

  app.post("/waiting-list/:entryId/decline", {
    preHandler: requireHiker,
    schema: {
      tags: ["Waiting list"],
      summary: "Decline my active waiting list offer",
      operationId: "declineWaitingListOffer",
    },
  }, async (request, reply) => {
    const raw = (request.params as { entryId: string }).entryId;
    const id = Number(raw);
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(id)) {
      return reply.status(400).send({ error: "Invalid waiting list request ID" });
    }
    try {
      return reply.status(200).send(
        await declineWaitingListOffer(request.user!.id, id),
      );
    } catch (error) {
      return sendRouteError(request, reply, error, WaitingListError);
    }
  });

  app.delete("/waiting-list/:entryId", {
    preHandler: requireHiker,
    schema: { tags: ["Waiting list"], summary: "Withdraw my waiting list request", operationId: "withdrawWaitingList" },
  }, async (request, reply) => {
    const raw = (request.params as { entryId: string }).entryId;
    const id = Number(raw);
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(id)) return reply.status(400).send({ error: "Invalid waiting list request ID" });
    try {
      return reply.status(200).send(await withdrawWaitingList(request.user!.id, id));
    } catch (error) {
      return sendRouteError(request, reply, error, WaitingListError);
    }
  });
}
