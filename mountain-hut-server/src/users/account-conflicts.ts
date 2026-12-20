import { UserRepository } from "./user-repository.ts";

export const EMAIL_TAKEN = "An account with this email already exists";
export const PHONE_TAKEN = "An account with this phone number already exists";

export async function findAccountConflict(email: string | null, phoneNumber: string | null) {
  if (email !== null && await UserRepository.getUserByEmail(email)) return EMAIL_TAKEN;
  if (phoneNumber !== null && await UserRepository.getUserByPhoneNumber(phoneNumber)) return PHONE_TAKEN;
  return null;
}
