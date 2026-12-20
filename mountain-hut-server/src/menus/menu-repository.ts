import { loadMenuDishes } from "./menu-dishes.ts";
import { AppError } from "#src/shared/errors";
import { and, eq, inArray, ne, type InferSelectModel } from "drizzle-orm";

import { db } from "#src/db/database";
import {
  menusTable,
  menuDishesTable,
  dishesTable,
  type MenuType,
} from "#src/db/schema";
import type { Dish } from "#src/menus/dishes/dish-repository";

export class MenuError extends AppError<400 | 409> {}

export type Menu = InferSelectModel<typeof menusTable>;

export interface MenuWithDishes extends Menu {
  dishes: Dish[];
}

import type { DbExecutor } from "#src/db/types";
export type { DbClient, DbTransaction, DbExecutor } from "#src/db/types";

export class MenuRepository {
  static async attachDishes(menus: Menu[]): Promise<MenuWithDishes[]> {
    if (menus.length === 0) {
      return [];
    }

    const menuIds = menus.map((m) => m.id);
    const menuDishRows = await loadMenuDishes(menuIds);

    const dishesByMenuId = new Map<number, Dish[]>();
    for (const menu of menus) {
      dishesByMenuId.set(menu.id, []);
    }

    for (const row of menuDishRows) {
      dishesByMenuId.get(row.menuId)?.push(row.dish);
    }

    return menus.map((menu) => ({
      ...menu,
      dishes: dishesByMenuId.get(menu.id) ?? [],
    }));
  }

  static async getMenus(type?: MenuType): Promise<MenuWithDishes[]> {
    const menus = await db
      .select()
      .from(menusTable)
      .where(type ? eq(menusTable.type, type) : undefined);

    return MenuRepository.attachDishes(menus);
  }

  static async createMenu(
    name: string,
    type: MenuType,
    dishIds: number[],
  ): Promise<number> {
    if (new Set(dishIds).size !== dishIds.length) {
      throw new MenuError(400, "Duplicate dish IDs are not allowed");
    }

    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: menusTable.id })
        .from(menusTable)
        .where(eq(menusTable.name, name))
        .limit(1);

      if (existing) {
        throw new MenuError(409, "A menu with this name already exists");
      }

      if (dishIds.length > 0) {
        const existingDishes = await tx
          .select({ id: dishesTable.id })
          .from(dishesTable)
          .where(inArray(dishesTable.id, dishIds));

        const existingDishIds = new Set(existingDishes.map((d) => d.id));
        const missingDishes = dishIds.filter((id) => !existingDishIds.has(id));
        if (missingDishes.length > 0) {
          throw new MenuError(
            400,
            `Dishes not found: ${missingDishes.join(", ")}`,
          );
        }
      }

      const [insertedMenu] = await tx
        .insert(menusTable)
        .values({
          name,
          type,
        })
        .returning({ id: menusTable.id });

      if (dishIds.length > 0) {
        await tx.insert(menuDishesTable).values(
          dishIds.map((dishId) => ({
            menuId: insertedMenu.id,
            dishId,
          })),
        );
      }

      return insertedMenu.id;
    });
  }

  static async cancelMenu(id: number): Promise<boolean> {
    const result = await db
      .update(menusTable)
      .set({ type: "CANCELED" })
      .where(eq(menusTable.id, id))
      .returning({ id: menusTable.id });

    return result.length > 0;
  }

  /**
   * Verifies that the provided menu ids are active (non-canceled) menus saved in the database.
   *
   * @returns an array containing the ids that don't match any active menu saved in the database.
   *          if all ids are valid, the array is empty.
   */
  static async verifyIds(
    ids: number[],
    tx: DbExecutor = db,
  ): Promise<number[]> {
    if (ids.length === 0) {
      return [];
    }

    const existingMenus = await tx
      .select({ id: menusTable.id })
      .from(menusTable)
      .where(
        and(inArray(menusTable.id, ids), ne(menusTable.type, "CANCELED")),
      );

    const existingIds = new Set(existingMenus.map((m) => m.id));
    return ids.filter((id) => !existingIds.has(id));
  }
}
