import argon2 from "argon2";
import { randomInt } from "node:crypto";

import { usersTable, type UserType } from "#src/db/schema";
import type { FullUser } from "#src/users/user-repository";
import type { DbExecutor } from "#src/db/types";

export function formatHutDate(offsetDays: number): string {
  const target = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
}

export const randomPhone = () =>
  `+393${randomInt(100_000_000, 1_000_000_000)}`;

export const TEST_PASSWORD = "Password123!";
export async function seedRandomUserWithRole(
  executor: DbExecutor,
  type: UserType,
  name: string = type,
): Promise<FullUser> {
  const passwordHash = await argon2.hash(TEST_PASSWORD);
  const data = {
    email: `${name}@hut.test`,
    passwordHash,
    name: `${type}`,
    surname: `${type}`,
    phoneNumber: randomPhone(),
    type,
    notes: "Test notes",
    emergencyContact: randomPhone(),
  };

  const [user] = await executor.insert(usersTable).values(data).returning();

  return { id: user.id, ...data };
}
