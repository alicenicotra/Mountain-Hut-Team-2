import { eq, inArray } from "drizzle-orm";
import { db } from "#src/db/database";
import { menuDishesTable, dishesTable } from "#src/db/schema";

/** Load dishes for all requested menus in one query. */
export async function loadMenuDishes(menuIds: number[]) {
  if (menuIds.length === 0) return [];
  return db.select({ menuId: menuDishesTable.menuId, dish: dishesTable })
    .from(menuDishesTable).innerJoin(dishesTable, eq(menuDishesTable.dishId, dishesTable.id))
    .where(inArray(menuDishesTable.menuId, menuIds));
}
