import { apiFetch } from "../../shared/api/client.ts";
import type { ActiveMenu, CreateDishRequest, CreateMenuRequest, Dish, Menu } from "../types/menu.ts";
import { getAllergens } from "../../booking/api/allergens-api.ts";
import type { Allergen } from "../../booking/types/booking.ts";

export async function getMenus(): Promise<ActiveMenu[]> {
  const result = await apiFetch<Menu[]>("/menus");
  return result.filter((menu): menu is ActiveMenu => menu.type !== "CANCELED");
}

export async function getDishes(): Promise<Dish[]> {
  return apiFetch<Dish[]>("/dishes");
}

export async function createMenu(input: CreateMenuRequest): Promise<{ id: number }> {
  return apiFetch<{ id: number }>("/menus", {
    method: "POST", body: JSON.stringify(input),
  });
}

export async function getDishAllergens(): Promise<Allergen[]> {
  return getAllergens();
}

export async function createDish(input: CreateDishRequest): Promise<Dish> {
  return apiFetch<Dish>("/dishes", {
    method: "POST", body: JSON.stringify(input),
  });
}
