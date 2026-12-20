import { AllergenRepository } from "#src/menus/allergens/allergen-repository";
import { AppError } from "#src/shared/errors";
import { sql, type InferSelectModel } from "drizzle-orm";

import { db } from "#src/db/database";
import { dishAllergenTable, dishesTable, type DishType } from "#src/db/schema";

export type Dish = InferSelectModel<typeof dishesTable>;

export class DishError extends AppError<400 | 409> {}

export interface NewDish {
  name: string;
  description: string | null;
  course: DishType;
  allergenIds: number[];
}

export class DishRepository {
  static async createDish(input: NewDish): Promise<Dish> {
    const name = input.name.trim();
    if (!name || name.length > 100) throw new DishError(400, "Invalid dish name");
    const ids = input.allergenIds;
    if (new Set(ids).size !== ids.length) {
      throw new DishError(400, "Duplicate allergen IDs are not allowed");
    }

    return db.transaction(async (tx) => {
      const [existing] = await tx.select({ id: dishesTable.id }).from(dishesTable)
        .where(sql`lower(${dishesTable.name}) = lower(${name})`).limit(1);
      if (existing) throw new DishError(409, "A dish with this name already exists");

      if (ids.length > 0) {
        const allergens = await AllergenRepository.findByIds(ids, tx);
        if (allergens.length !== ids.length) {
          throw new DishError(400, "One or more allergens do not exist");
        }
      }

      const [dish] = await tx.insert(dishesTable).values({
        name, description: input.description?.trim() || null, course: input.course,
      }).returning();
      if (ids.length > 0) {
        await tx.insert(dishAllergenTable).values(
          ids.map((allergenId) => ({ dishId: dish.id, allergenId })),
        );
      }
      return dish;
    }, { behavior: "immediate" });
  }

  static async getDishes(): Promise<Dish[]> {
    return await db.select().from(dishesTable);
  }
}
