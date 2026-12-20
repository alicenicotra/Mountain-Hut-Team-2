import type { DbExecutor } from "#src/db/types";
import { asc, inArray } from "drizzle-orm";

import { db } from "#src/db/database";
import { allergensTable } from "#src/db/schema";
import type { Allergen } from "#src/menus/allergens/allergen-schema";

export class AllergenRepository {
  static async findByIds(ids: number[], executor: DbExecutor = db): Promise<Allergen[]> {
    if (ids.length === 0) return [];
    return executor.select({ id: allergensTable.id, name: allergensTable.name })
      .from(allergensTable).where(inArray(allergensTable.id, ids));
  }

  static async listAllergens(): Promise<Allergen[]> {
    return db
      .select({
        id: allergensTable.id,
        name: allergensTable.name,
      })
      .from(allergensTable)
      .orderBy(asc(allergensTable.id));
  }
}
