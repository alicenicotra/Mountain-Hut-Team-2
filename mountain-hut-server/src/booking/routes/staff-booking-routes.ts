import { positiveIdField, bookingPartySizeField } from "#src/shared/fields";
import { sendRouteError, sendValidationError } from "#src/shared/errors";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { BookingError, createBooking } from "../services/booking.ts";
import { requireStaff } from "#src/shared/hooks/require-role";

// MH-07: staff may reserve for an EXISTING hiker. The temporary-hiker flow
// depends on separate schema/auth work and is intentionally not accepted here.
const staffBookingSchema = z
  .object({
    hikerId: positiveIdField,
    slotId: positiveIdField,
    partySize: bookingPartySizeField,
    description: z.string().max(1000).optional(),
  })
  .strict();

export async function staffBookingRoutes(app: FastifyInstance) {
  app.post(
    "/staff/bookings",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Bookings"],
        summary: "Book a slot for a hiker",
        description: `Roles: \`EMPLOYEE\`, \`WARDEN\`. Books for an existing hiker. Unlike hikers,
staff can book until the slot starts. An optional \`description\` carries allergies,
intolerances and notes. No confirmation email is sent.`,
        operationId: "createStaffBooking",
        // body: staffBookingSchema,
        // response: {
        //   201: createdBookingSchema.describe("Booking placed"),
        //   400: errorSchema,
        //   401: errorSchema.describe("Nobody is signed in"),
        //   403: errorSchema.describe(
        //     "The signed-in user is not staff, or `hikerId` is not a hiker",
        //   ),
        //   404: errorSchema.describe("The hiker or the slot does not exist"),
        //   409: errorSchema.describe(
        //     "The slot has ended, the hiker already has a booking in it, or there are not enough seats.",
        //   ),
        // },
      },
    },
    async (request, reply) => {
      const parsed = staffBookingSchema.safeParse(request.body);
      if (!parsed.success) {
        return sendValidationError(reply, "Invalid request body", parsed.error.issues);
      }

      const { hikerId, slotId, partySize, description } = parsed.data;
      try {
        // Only authenticated staff can bypass the hiker two-hour cutoff.
        // The slot must not have started; all other booking rules remain.
        const booking = await createBooking({
          userId: hikerId,
          slotId,
          partySize,
          description,
          allowStaffLateBooking: true,
        });
        return reply.status(201).send(booking);
      } catch (error) {
        return sendRouteError(request, reply, error, BookingError);
      }
    },
  );
}
