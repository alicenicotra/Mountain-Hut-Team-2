import { z } from "zod";

export const MAX_PARTY_SIZE = 1000;

// Digits with an optional leading +, spaces, dashes or brackets; 6–20 characters
export const PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{5,19}$/;

/** Emails are case-insensitive: spaces are removed and they are stored in lowercase */
export const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Invalid email format"));

/** A name or surname: spaces around it are removed first, so "   " is rejected */
export const nameField = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(100, `${label} is too long`);

/** Stored without spaces, dashes or brackets, so the same number always matches */
/** A phone number in a valid format, kept as typed (e.g. emergency contacts) */
export const phoneFormat = z
  .string()
  .trim()
  .regex(PHONE_PATTERN, "Invalid phone number");

/** Account phone numbers: stored without spaces, dashes or brackets, so duplicates and searches always match */
export const normalizePhoneNumber = (value: string) =>
  value.replace(/[\s()-]/g, "");
export const phoneField = phoneFormat.transform(normalizePhoneNumber);

export const passwordField = z
  .string()
  .min(8, "Password must be at least 8 characters long");
export const positiveIdField = z.number().int().positive();
export const coercedPositiveIdField = z.coerce.number().int().positive();
export const bookingPartySizeField = z
  .number()
  .int()
  .positive()
  .min(1)
  .max(MAX_PARTY_SIZE);

export function isValidCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const [, year, month, day] = match.map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export const dateField = z
  .string()
  .refine(isValidCalendarDate, "Invalid date format, expected YYYY-MM-DD");

export const accountProfileFields = {
  name: nameField("Name"),
  surname: nameField("Surname"),
  phoneNumber: phoneField,
  notes: z.string().optional(),
  emergencyContact: phoneFormat.optional(),
};

