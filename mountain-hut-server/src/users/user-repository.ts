import {
  eq,
  and,
  or,
  SQL,
  type AnyColumn,
  type InferSelectModel,
  sql,
} from "drizzle-orm";

import { db } from "#src/db/database";
import { usersTable, type UserType } from "#src/db/schema";

export interface UserData {
  email: string | null;
  passwordHash: string | null;
  name: string;
  surname: string | null;
  phoneNumber: string | null;
  type: UserType;
  notes?: string | null;
  emergencyContact?: string | null;
}

export type User = InferSelectModel<typeof usersTable>;
export type FullUser = { [K in keyof User]: NonNullable<User[K]> };

// Most people a search returns: enough to choose from while typing
export const SEARCH_LIMIT = 20;

// Only digits, spaces and an optional leading "+": a phone number
const PHONE_LIKE = /^\+?[\d\s]+$/;

// What the user typed is plain text: "%" and "_" must not work as LIKE wildcards
function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

const startsWith = (column: AnyColumn, text: string): SQL =>
  sql`LOWER(COALESCE(${column}, '')) LIKE ${`${likeEscape(text)}%`} ESCAPE '\\'`;

// Phone numbers are stored with the prefix ("+393331234567"): "333 1234" must still find them
const phoneContains = (digits: string): SQL =>
  sql`${usersTable.phoneNumber} LIKE ${`%${digits}%`}`;

export class UserRepository {
  static async getUserByEmail(email: string): Promise<User | null> {
    const cleanEmail = email.trim().toLowerCase();
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(sql`LOWER(${usersTable.email})`, cleanEmail))
      .limit(1);
    return user ?? null;
  }

  static async getUserById(id: number): Promise<User | null> {
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, id))
      .limit(1);
    return user ?? null;
  }

  static async getUsersByName(
    name: string = "",
    surname: string = "",
  ): Promise<User[] | null> {
    const cleanName = name.trim().toLowerCase();
    const cleanSurname = surname.trim().toLowerCase();

    const conditions: SQL[] = [
      ...(cleanName ? [eq(sql`LOWER(${usersTable.name})`, cleanName)] : []),
      ...(cleanSurname
        ? [eq(sql`LOWER(${usersTable.surname})`, cleanSurname)]
        : []),
    ];

    if (conditions.length === 0) {
      return null;
    }

    return db
      .select()
      .from(usersTable)
      .where(and(...conditions));
  }

  // MH-274: free-text search while typing, case-insensitive. "gi" finds Giulia Verdi;
  // "giulia ver" needs every word to start her name, surname or email.
  // Digits find the phone numbers that contain them
  static async searchUsers(
    text: string,
    limit = SEARCH_LIMIT,
  ): Promise<User[]> {
    const clean = text.trim().toLowerCase();
    if (!clean) return [];

    let condition: SQL | undefined;
    if (PHONE_LIKE.test(clean)) {
      condition = phoneContains(clean.replace(/\D/g, ""));
    } else {
      const words = clean.split(/\s+/);
      condition = and(
        ...words.map((word) =>
          or(
            startsWith(usersTable.name, word),
            startsWith(usersTable.surname, word),
            startsWith(usersTable.email, word),
          ),
        ),
      );
    }

    return db
      .select()
      .from(usersTable)
      .where(condition)
      .orderBy(usersTable.surname, usersTable.name)
      .limit(limit);
  }

  static async getUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.phoneNumber, phoneNumber))
      .limit(1);
    return user ?? null;
  }

  static async getWardenEmailAddresses(): Promise<string[]> {
    const wardens = await db
      .select({ email: usersTable.email })
      .from(usersTable)
      .where(eq(usersTable.type, "WARDEN"));

    return wardens.flatMap(({ email }) => (email ? [email] : []));
  }

  static async saveUser(data: UserData): Promise<User> {
    const [newUser] = await db.insert(usersTable).values(data).returning();
    return newUser;
  }

  static async updatePasswordHash(
    userId: number,
    passwordHash: string,
  ): Promise<void> {
    await db
      .update(usersTable)
      .set({ passwordHash })
      .where(eq(usersTable.id, userId));
  }

  static async updateUser(userId: number, newData: UserData): Promise<boolean> {
    const [updated] = await db
      .update(usersTable)
      .set(newData)
      .where(eq(usersTable.id, userId))
      .returning({ id: usersTable.id });

    return Boolean(updated);
  }
}
