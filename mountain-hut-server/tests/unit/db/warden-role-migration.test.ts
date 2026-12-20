import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@libsql/client";
import { asc } from "drizzle-orm";

import { usersTable } from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";

vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return { db, __testClient: client, __testCleanup: cleanup };
});

const {
  db,
  __testClient: client,
  __testCleanup: cleanup,
} = (await import("#src/db/database")) as unknown as {
  db: (typeof import("#src/db/database"))["db"];
  __testClient: Client;
  __testCleanup: () => void;
};
const { migrateLegacyWardenRoleValues } =
  await import("#src/db/migrations/migrate-legacy-warden-role");

beforeEach(async () => {
  await resetTestDatabase(client);
  await db.insert(usersTable).values([
    {
      id: 1,
      email: "legacy-warden@example.test",
      passwordHash: "hash",
      name: "Legacy",
      surname: "Warden",
      type: "HIKER",
    },
    {
      id: 2,
      email: "employee@example.test",
      passwordHash: "hash",
      name: "Elena",
      surname: "Employee",
      type: "EMPLOYEE",
    },
    {
      id: 3,
      email: "hiker@example.test",
      passwordHash: "hash",
      name: "Hugo",
      surname: "Hiker",
      type: "HIKER",
    },
  ]);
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
