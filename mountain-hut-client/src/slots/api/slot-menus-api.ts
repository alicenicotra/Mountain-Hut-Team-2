import { apiFetch, apiFetchNoContent } from "../../shared/api/client.ts";
import { getMenus } from "../../menus/api/menus-api.ts";
import type { ActiveMenu } from "../../menus/types/menu.ts";
import type { SlotMenu } from "../types/slot.ts";

export type { SlotMenu } from "../types/slot.ts";

export interface EditSlotMenuRequest {
  name?: string;
  dishes: number[];
}

export interface EditSlotMenuResult {
  id: number;
  name: string;
  type: "EXTRAORDINARY";
  dishIds: number[];
}

export async function getAvailableSlotMenus(): Promise<SlotMenu[]> {
  const menus = await getMenus();
  return menus.map(({ id, name, type }) => ({ id, name, type }));
}

export async function getAssignedSlotMenus(slotId: number): Promise<ActiveMenu[]> {
  return apiFetch<ActiveMenu[]>(`/slots/${slotId}/menus`);
}

export async function editMenuForSlot(
  slotId: number,
  menuId: number,
  input: EditSlotMenuRequest,
): Promise<EditSlotMenuResult> {
  return apiFetch<EditSlotMenuResult>(`/slots/${slotId}/menus/${menuId}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function deleteMenuForSlot(slotId: number, menuId: number): Promise<void> {
  await apiFetchNoContent(`/slots/${slotId}/menus/${menuId}`, {
    method: "DELETE",
  });
}