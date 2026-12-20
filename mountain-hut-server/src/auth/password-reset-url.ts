import { env } from "#src/config";
import { PasswordResetRepository } from "./auth-repository.ts";

export async function createPasswordResetUrl(userId: number): Promise<string> {
  const token = await PasswordResetRepository.createToken(userId);
  return `${env.APP_URL}/reset-password?token=${token}`;
}
