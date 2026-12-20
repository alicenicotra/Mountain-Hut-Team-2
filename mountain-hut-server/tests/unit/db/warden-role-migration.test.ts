import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asc } from "drizzle-orm";

import { usersTable } from "#src/db/schema";
import { getMockedDatabase } from "../../integration/helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { seedUser } from "../../utils.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } =
    await import("../../integration/helpers/db.ts");
  return createMockDatabaseModule();
});

const { db, client, cleanup } = await getMockedDatabase();
const { migrateLegacyWardenRoleValues } =
  await import("#src/db/migrations/migrate-legacy-warden-role");

beforeEach(async () => {
  await resetTestDatabase(client);
  await seedUser(db, {
    id: 1,
    email: "legacy-warden@example.test",
    passwordHash: "hash",
    name: "Legacy",
    surname: "Warden",
    type: "HIKER",
  });
  await seedUser(db, {
    id: 2,
    email: "employee@example.test",
    passwordHash: "hash",
    name: "Elena",
    surname: "Employee",
    type: "EMPLOYEE",
  });
  await seedUser(db, {
    id: 3,
    email: "hiker@example.test",
    passwordHash: "hash",
    name: "Hugo",
    surname: "Hiker",
    type: "HIKER",
  });
  await client.execute("UPDATE users SET type = 'MANAGER' WHERE id = 1");
});

afterAll(async () => {
  await client.close();
  cleanup();
});

describe("legacy role migration", () => {
  it("renames legacy account types without changing other roles", async () => {
    await migrateLegacyWardenRoleValues();
    await migrateLegacyWardenRoleValues();

    const users = await db
      .select({ id: usersTable.id, type: usersTable.type })
      .from(usersTable)
      .orderBy(asc(usersTable.id));

    expect(users).toEqual([
      { id: 1, type: "WARDEN" },
      { id: 2, type: "EMPLOYEE" },
      { id: 3, type: "HIKER" },
    ]);

    const remainingLegacyRoles = await client.execute(
      "SELECT id FROM users WHERE type = 'MANAGER'",
    );
    expect(remainingLegacyRoles.rows).toHaveLength(0);
  });
});
