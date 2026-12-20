import type { Client } from "@libsql/client";
import { createIsolatedTestDatabase } from "../../test-database.ts";

export function createMockDatabaseModule() {
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return {
    db,
    __testClient: client,
    __testCleanup: cleanup,
  };
}

export async function getMockedDatabase(
  dbModulePromise: Promise<unknown> = import("#src/db/database"),
) {
  const mod = (await dbModulePromise) as {
    db: (typeof import("#src/db/database"))["db"];
    __testClient: Client;
    __testCleanup: () => void;
  };
  return {
    db: mod.db,
    client: mod.__testClient,
    cleanup: mod.__testCleanup,
  };
}
