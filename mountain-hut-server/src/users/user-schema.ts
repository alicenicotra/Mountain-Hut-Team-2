import { z } from "zod";
import { emailField, nameField, phoneField, phoneFormat, normalizePhoneNumber, passwordField, accountProfileFields } from "../shared/fields.ts";

//
// QUERY
//
// Searches use the same normalization as stored values, so they always match
export const getUserQuerySchema = z.object({
  // MH-274: free text, matched against the start of name, surname and email, or digits of the phone
  q: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().toLowerCase().optional(),
  name: z.string().trim().optional(),
  surname: z.string().trim().optional(),
  phoneNumber: z
    .string()
    .trim()
    .transform(normalizePhoneNumber)
    .optional(),
});

export type GetUserQuery = z.infer<typeof getUserQuerySchema>;

//
// CREATION
//
const contactFields = z.object({
  email: emailField,
  ...accountProfileFields,
});

export const standardUserCreationSchema = contactFields.extend({
  password: passwordField,
  type: z.enum(["HIKER", "EMPLOYEE", "WARDEN"]),
});

export const temporaryUserCreationSchema = contactFields.extend({
  type: z.literal("TEMPORARY"),
});

export const throwawayUserCreationSchema = z.object({
  name: nameField("Name"),
  phoneNumber: phoneField.nullable().optional(),
  type: z.literal("THROWAWAY"),
  notes: z.string().optional(),
  emergencyContact: phoneFormat.optional(),
});

export const userCreationSchema = z.discriminatedUnion("type", [
  standardUserCreationSchema,
  temporaryUserCreationSchema,
  throwawayUserCreationSchema,
]);

export type UserCreation = z.infer<typeof userCreationSchema>;

//
// RESPONSE
//
const baseUser = {
  id: z.number(),
  name: z.string(),
  phoneNumber: z.string().nullable(),
  notes: z.string().nullable().optional(),
  emergencyContact: z.string().nullable().optional(),
};

const standardUserSchema = z.object({
  ...baseUser,
  email: z.string(),
  surname: z.string(),
  type: z.enum(["HIKER", "EMPLOYEE", "WARDEN", "TEMPORARY"]),
  temporaryPassword: z.string().optional(),
});

const throwawayUserSchema = z.object({
  ...baseUser,
  email: z.string().nullable(),
  surname: z.string().nullable(),
  type: z.literal("THROWAWAY"),
});

export const userResponseSchema = z.discriminatedUnion("type", [
  standardUserSchema,
  throwawayUserSchema,
]);

export type UserResponse = z.infer<typeof userResponseSchema>;
