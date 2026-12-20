import { coercedPositiveIdField } from "#src/shared/fields";
import z from "zod";

import { phoneFormat } from "#src/shared/fields";
import { hikePartySchema } from "./party-validation.ts";
/**
 * API uses ISO 8601 instants (Z or explicit offset) to avoid ambiguous
 * Europe/Rome DST transitions. Values are normalized to UTC when persisted.
 */
export const registerHikeSchema = z
  .object({
    departureAt: z.iso.datetime({ offset: true }),
    expectedReturnAt: z.iso.datetime({ offset: true }),
    destination: z.string().trim().min(1).max(200),
    routeDescription: z.string().trim().min(1).max(2000),
    intermediatePoints: z
      .array(z.string().trim().min(1).max(200))
      .max(30)
      .optional(),
    emergencyContactPhone: phoneFormat.optional(),
    party: hikePartySchema.optional(),
  })
  .strict();

export type RegisterHikeInput = z.infer<typeof registerHikeSchema>;

// Inclusive overlap bounds: departureAt <= bound, expectedReturnAt >= bound.
// Active status is based on actual completion, not the expected return.
export const staffHikeQuerySchema = z
  .object({
    departureAt: z.iso
      .datetime({ offset: true })
      .optional()
      .describe("Latest departure (inclusive)"),
    expectedReturnAt: z.iso
      .datetime({ offset: true })
      .optional()
      .describe("Earliest expected return (inclusive)"),
    status: z
      .enum(["active"])
      .optional()
      .describe("Started and not completed, including overdue hikes"),
  })
  .strict();

export type StaffHikeQuery = z.infer<typeof staffHikeQuerySchema>;

// MH-22: path parameter of PATCH /hikes/:id/complete
export const hikeParamsSchema = z.object({
  id: coercedPositiveIdField,
});

export const overdueNotificationSchema = z.object({
  id: z.number().int(),
  hikeId: z.number().int(),
  sequenceNumber: z.number().int().min(1).max(5),
  createdAt: z.string(),
  hike: z.object({
    id: z.number().int(),
    destination: z.string(),
    expectedReturnAt: z.string(),
    emergencyContactPhone: z.string().nullable(),
    hiker: z.object({
      name: z.string(),
      surname: z.string().nullable(),
      phoneNumber: z.string().nullable(),
    }),
  }),
});

export const overdueNotificationReadSchema = z.object({
  id: z.number().int(),
  read: z.literal(true),
});

export const overdueResolutionSchema = z.object({
  id: z.number().int(),
  hikeId: z.number().int(),
  resolvedAt: z.string(),
  hike: z.object({
    id: z.number().int(),
    destination: z.string(),
    expectedReturnAt: z.string(),
    completedAt: z.string(),
    emergencyContactPhone: z.string().nullable(),
    hiker: z.object({
      name: z.string(),
      surname: z.string().nullable(),
      phoneNumber: z.string().nullable(),
    }),
  }),
});

export const overdueResolutionReadSchema = z.object({
  id: z.number().int(),
  read: z.literal(true),
});

export const emergencyDetailsSchema = z.object({
  id: z.number().int(),
  destination: z.string(),
  routeDescription: z.string(),
  intermediatePoints: z.array(z.string()),
  departureAt: z.string(),
  expectedReturnAt: z.string(),
  completedAt: z.string().nullable(),
  outcome: z.enum(["COMPLETED", "CANCELLED"]).nullable(),
  emergencyContactPhone: z.string().nullable(),
  hiker: z.object({
    name: z.string(),
    surname: z.string().nullable(),
    phoneNumber: z.string().nullable(),
  }),
  partySize: z.number().int().min(1),
  partyMembers: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      surname: z.string().nullable(),
      phoneNumber: z.string().nullable(),
    }),
  ),
  overdue: z.object({
    isOverdue: z.boolean(),
    hoursOverdue: z.number().int().nullable(),
    alertCount: z.number().int().min(0),
    latestSequenceNumber: z.number().int().min(1).max(5).nullable(),
    latestNotifiedAt: z.string().nullable(),
  }),
});