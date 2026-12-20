import { asc, sql } from "drizzle-orm";

import { db } from "#src/db/database";
import { tablesTable } from "#src/db/schema";
import type { CreateTableInput } from "#src/slots/tables/table-schema";
import { SlotError } from "#src/slots/slots";

export class TableRepository {
  static async listTables() {
    return db.select().from(tablesTable).orderBy(asc(tablesTable.id));
  }

  static async createTable(input: CreateTableInput) {
    return db.transaction(
      async (tx) => {
        const [existing] = await tx
          .select()
          .from(tablesTable)
          .where(sql`lower(${tablesTable.code}) = lower(${input.code})`)
          .limit(1);

        if (existing) {
          throw new SlotError(409, `Table code ${input.code} already exists`);
        }

        const [table] = await tx.insert(tablesTable).values(input).returning();
        return table;
      },
      { behavior: "immediate" },
    );
  }
}
