import { apiFetch } from "../../shared/api/client.ts";
import type { SlotMenu } from "../types/slot.ts";

export type { SlotMenu } from "../types/slot.ts";

type MenuResponse = SlotMenu | { id: number; name: string; type: "CANCELED" };

export interface EditSlotMenuRequest {
  name: string;
  dishes: number[];
}

export async function getSlotMenus(): Promise<SlotMenu[]> {
  const menus = await apiFetch<MenuResponse[]>("/menus");
  return menus.filter((menu): menu is SlotMenu => menu.type !== "CANCELED");
}

export async function editMenuForSlot(
  slotId: number,
  menuId: number,
  input: EditSlotMenuRequest,
): Promise<void> {
  await apiFetch<unknown>(`/slots/${slotId}/menus/${menuId}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function deleteMenuForSlot(slotId: number, menuId: number): Promise<void> {
  await apiFetch<unknown>(`/slots/${slotId}/menus/${menuId}`, {
    method: "DELETE",
  });
}