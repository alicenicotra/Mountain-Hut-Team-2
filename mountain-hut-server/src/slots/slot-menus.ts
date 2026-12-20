import { and, asc, eq, inArray, ne } from "drizzle-orm";

import { db } from "#src/db/database";
import {
  dishesTable,
  menuDishesTable,
  menusTable,
  timeSlotMenuTable,
  timeSlotTable,
} from "#src/db/schema";
import type { DbExecutor } from "#src/db/types";
import { MenuRepository, type MenuWithDishes } from "#src/menus/menu-repository";
import { isPastSlot } from "#src/slots/slot-rules";
import { SlotError } from "#src/slots/slots";

export interface CustomizeSlotMenuInput {
  name?: string;
  dishes: number[];
}

async function menuNameExists(
  tx: DbExecutor,
  name: string,
  exceptId?: number,
): Promise<boolean> {
  const condition = exceptId === undefined
    ? eq(menusTable.name, name)
    : and(eq(menusTable.name, name), ne(menusTable.id, exceptId));
  const [existing] = await tx
    .select({ id: menusTable.id })
    .from(menusTable)
    .where(condition)
    .limit(1);
  return existing !== undefined;
}

async function requireUniqueMenuName(
  tx: DbExecutor,
  name: string,
  exceptId?: number,
): Promise<void> {
  if (await menuNameExists(tx, name, exceptId)) {
    throw new SlotError(409, "A menu with this name already exists");
  }
}

async function replaceMenuDishes(
  tx: DbExecutor,
  menuId: number,
  dishIds: number[],
): Promise<void> {
  await tx.delete(menuDishesTable).where(eq(menuDishesTable.menuId, menuId));
  if (dishIds.length > 0) {
    await tx.insert(menuDishesTable).values(
      dishIds.map((dishId) => ({ menuId, dishId })),
    );
  }
}

async function cleanupOrphanedExtraordinaryMenu(
  tx: DbExecutor,
  menuId: number,
): Promise<void> {
  const [menu] = await tx
    .select({ id: menusTable.id, type: menusTable.type })
    .from(menusTable)
    .where(eq(menusTable.id, menuId))
    .limit(1);

  if (!menu || menu.type !== "EXTRAORDINARY") {
    return;
  }

  const [remainingLink] = await tx
    .select({ slotId: timeSlotMenuTable.slotId })
    .from(timeSlotMenuTable)
    .where(eq(timeSlotMenuTable.menuId, menuId))
    .limit(1);

  if (!remainingLink) {
    await tx.delete(menusTable).where(eq(menusTable.id, menuId));
  }
}

async function generateUniqueMenuName(
  tx: DbExecutor,
  baseName: string,
  slot: { date: string; from: string },
): Promise<string> {
  const prefix = `${baseName} (${slot.date} ${slot.from})`;
  for (let attempt = 1; ; attempt += 1) {
    const candidate = attempt === 1 ? prefix : `${prefix} #${attempt}`;
    if (!await menuNameExists(tx, candidate)) return candidate;
  }
}

async function resolveMenuName(
  tx: DbExecutor,
  inputName: string | undefined,
  menu: { id: number; name: string },
  slot: { date: string; from: string },
  updateInPlace: boolean,
): Promise<string> {
  if (inputName === undefined) {
    return updateInPlace
      ? menu.name
      : generateUniqueMenuName(tx, menu.name, slot);
  }
  if (!updateInPlace && inputName === menu.name) {
    return generateUniqueMenuName(tx, menu.name, slot);
  }
  if (inputName === menu.name) return inputName;

  await requireUniqueMenuName(tx, inputName, updateInPlace ? menu.id : undefined);
  return inputName;
}

/**
 * Customizes a menu for one slot without changing a shared menu.
 * An unshared EXTRAORDINARY menu is updated in place; shared menus are copied.
 */
export async function customizeSlotMenu(
  slotId: number,
  menuId: number,
  input: CustomizeSlotMenuInput,
  now = new Date(),
) {
  if (new Set(input.dishes).size !== input.dishes.length) {
    throw new SlotError(400, "dishes must not contain duplicates");
  }

  return db.transaction(
    async (tx) => {
      const [slot] = await tx
        .select()
        .from(timeSlotTable)
        .where(eq(timeSlotTable.id, slotId))
        .limit(1);

      if (!slot) {
        throw new SlotError(404, "Time slot not found");
      }

      if (isPastSlot(slot.date, slot.from, now)) {
        throw new SlotError(400, "Cannot modify a slot in the past");
      }

      const [menu] = await tx
        .select()
        .from(menusTable)
        .where(eq(menusTable.id, menuId))
        .limit(1);

      if (!menu || menu.type === "CANCELED") {
        throw new SlotError(404, "Menu not found");
      }

      const assignments = await tx
        .select({ slotId: timeSlotMenuTable.slotId })
        .from(timeSlotMenuTable)
        .where(eq(timeSlotMenuTable.menuId, menuId));

      if (!assignments.some((assignment) => assignment.slotId === slotId)) {
        throw new SlotError(404, "Menu is not assigned to this slot");
      }

      if (input.dishes.length > 0) {
        const existingDishes = await tx
          .select({ id: dishesTable.id })
          .from(dishesTable)
          .where(inArray(dishesTable.id, input.dishes));

        const existingDishIds = new Set(existingDishes.map((d) => d.id));
        const missingDishes = input.dishes.filter(
          (id) => !existingDishIds.has(id),
        );
        if (missingDishes.length > 0) {
          throw new SlotError(
            400,
            `Dishes not found: ${missingDishes.join(", ")}`,
          );
        }
      }

      const updateInPlace =
        menu.type === "EXTRAORDINARY" &&
        assignments.length === 1 &&
        assignments[0].slotId === slotId;
      const name = await resolveMenuName(
        tx,
        input.name,
        menu,
        slot,
        updateInPlace,
      );
      let updatedMenu: { id: number; name: string; type: typeof menu.type };

      if (updateInPlace) {
        if (name !== menu.name) {
          await tx
            .update(menusTable)
            .set({ name })
            .where(eq(menusTable.id, menuId));
        }
        updatedMenu = { id: menuId, name, type: menu.type };
      } else {
        const [createdMenu] = await tx
          .insert(menusTable)
          .values({ name, type: "EXTRAORDINARY" })
          .returning({
            id: menusTable.id,
            name: menusTable.name,
          });
        updatedMenu = { ...createdMenu, type: "EXTRAORDINARY" };
      }

      await replaceMenuDishes(tx, updatedMenu.id, input.dishes);

      if (!updateInPlace) {
        await tx
          .delete(timeSlotMenuTable)
          .where(
            and(
              eq(timeSlotMenuTable.slotId, slotId),
              eq(timeSlotMenuTable.menuId, menuId),
            ),
          );
        await tx
          .insert(timeSlotMenuTable)
          .values({ slotId, menuId: updatedMenu.id });

        await cleanupOrphanedExtraordinaryMenu(tx, menuId);
      }

      return {
        ...updatedMenu,
        dishIds: input.dishes,
      };
    },
    { behavior: "immediate" },
  );
}

/**
 * Unlinks a menu from a single slot, deleting it if it was an EXTRAORDINARY
 * menu no longer referenced by any other slot.
 */
export async function removeSlotMenu(
  slotId: number,
  menuId: number,
  now = new Date(),
): Promise<void> {
  await db.transaction(
    async (tx) => {
      const [slot] = await tx
        .select()
        .from(timeSlotTable)
        .where(eq(timeSlotTable.id, slotId))
        .limit(1);

      if (!slot) {
        throw new SlotError(404, "Time slot not found");
      }

      if (isPastSlot(slot.date, slot.from, now)) {
        throw new SlotError(400, "Cannot modify a slot in the past");
      }

      const deleted = await tx
        .delete(timeSlotMenuTable)
        .where(
          and(
            eq(timeSlotMenuTable.slotId, slotId),
            eq(timeSlotMenuTable.menuId, menuId),
          ),
        )
        .returning({ menuId: timeSlotMenuTable.menuId });

      if (deleted.length === 0) {
        throw new SlotError(404, "Menu is not assigned to this slot");
      }

      await cleanupOrphanedExtraordinaryMenu(tx, menuId);
    },
    { behavior: "immediate" },
  );
}

/**
 * Returns all active (non-canceled) menus assigned to a given slot, with their dishes.
 */
export async function getSlotMenus(slotId: number): Promise<MenuWithDishes[]> {
  const [slot] = await db
    .select({ id: timeSlotTable.id })
    .from(timeSlotTable)
    .where(eq(timeSlotTable.id, slotId))
    .limit(1);

  if (!slot) {
    throw new SlotError(404, "Time slot not found");
  }

  const rows = await db
    .select({ menu: menusTable })
    .from(timeSlotMenuTable)
    .innerJoin(menusTable, eq(timeSlotMenuTable.menuId, menusTable.id))
    .where(
      and(
        eq(timeSlotMenuTable.slotId, slotId),
        ne(menusTable.type, "CANCELED"),
      ),
    )
    .orderBy(asc(menusTable.name));

  return MenuRepository.attachDishes(rows.map((r) => r.menu));
}
