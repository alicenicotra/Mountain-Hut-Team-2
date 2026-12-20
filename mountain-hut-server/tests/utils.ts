import argon2 from "argon2";
import { randomInt } from "node:crypto";

import { usersTable, type UserType } from "#src/db/schema";
import type { FullUser, User, UserData } from "#src/users/user-repository";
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

export const randomPhone = () => `+393${randomInt(100_000_000, 1_000_000_000)}`;

export const TEST_PASSWORD = "Password123!";

type SeedUserInput = { type: UserType; id?: number } & Partial<
  Omit<UserData, "type">
>;

export async function seedUser(
  executor: DbExecutor,
  input: SeedUserInput,
): Promise<User> {
  const {
    id,
    type,
    name = type,
    email = `${name}@hut.test`,
    passwordHash = await argon2.hash(TEST_PASSWORD),
    surname = type,
    phoneNumber = randomPhone(),
    notes = "Test notes",
    emergencyContact = randomPhone(),
  } = input;

  const [user] = await executor
    .insert(usersTable)
    .values({
      ...(id === undefined ? {} : { id }),
      email,
      passwordHash,
      name,
      surname,
      phoneNumber,
      type,
      notes,
      emergencyContact,
    })
    .returning();

  return user;
}

export async function seedRandomUserWithRole(
  executor: DbExecutor,
  type: UserType,
  name: string = type,
): Promise<FullUser> {
  const user = await seedUser(executor, {
    email: `${name}@hut.test`,
    name: type,
    surname: type,
    type,
  });

  return user as FullUser;
}
