import { z } from "zod";
import { emailField, passwordField, accountProfileFields } from "../shared/fields.ts";

//
// REGISTRATION
//
export const registerSchema = z.object({
  email: emailField,
  password: passwordField,
  ...accountProfileFields,
});

export type RegisterInput = z.infer<typeof registerSchema>;

//
// LOGIN
//
export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, "Password is required"),
});

export type LoginInput = z.infer<typeof loginSchema>;

//
// CHANGE PASSWORD
//
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(8, "New password is required"),
});

export const forgotPasswordSchema = z.object({
  email: emailField,
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1, "Reset token is required"),
  newPassword: passwordField,
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
