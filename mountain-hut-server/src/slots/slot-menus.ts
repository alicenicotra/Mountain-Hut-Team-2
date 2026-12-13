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
    const [existing] = await tx
      .select({ id: menusTable.id })
      .from(menusTable)
      .where(eq(menusTable.name, candidate))
      .limit(1);
    if (!existing) {
      return candidate;
    }
  }
}

/**
 * Copy-on-write customization of a menu for a single slot.
 * Creates a new EXTRAORDINARY menu and swaps the slot's link to it.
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

      const [assignment] = await tx
        .select({ slotId: timeSlotMenuTable.slotId })
        .from(timeSlotMenuTable)
        .where(
          and(
            eq(timeSlotMenuTable.slotId, slotId),
            eq(timeSlotMenuTable.menuId, menuId),
          ),
        )
        .limit(1);

      if (!assignment) {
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

      let newName: string;
      if (input.name !== undefined) {
        const [duplicate] = await tx
          .select({ id: menusTable.id })
          .from(menusTable)
          .where(eq(menusTable.name, input.name))
          .limit(1);
        if (duplicate) {
          throw new SlotError(409, "A menu with this name already exists");
        }
        newName = input.name;
      } else {
        newName = await generateUniqueMenuName(tx, menu.name, slot);
      }

      const [createdMenu] = await tx
        .insert(menusTable)
        .values({ name: newName, type: "EXTRAORDINARY" })
        .returning({
          id: menusTable.id,
          name: menusTable.name,
          type: menusTable.type,
        });

      if (input.dishes.length > 0) {
        await tx.insert(menuDishesTable).values(
          input.dishes.map((dishId) => ({
            menuId: createdMenu.id,
            dishId,
          })),
        );
      }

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
        .values({ slotId, menuId: createdMenu.id });

      await cleanupOrphanedExtraordinaryMenu(tx, menuId);

      return {
        id: createdMenu.id,
        name: createdMenu.name,
        type: createdMenu.type,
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
