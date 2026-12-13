# MH-162 — Manage Menus frontend

Route: `/employee/menus` (EMPLOYEE / WARDEN only).

This page uses the menu/dish response contracts from the work-in-progress
`feature/backend-menu-support` branch, not yet merged into `dev` at the time
of implementation:

- `GET /api/v1/menus` — `{ id, name, type, dishes[] }[]`
- `POST /api/v1/menus` — `{ name, type: "MODIFIED", dishes: number[] }` -> `{ id }`
- `GET /api/v1/dishes` — `{ id, name, description, course }[]`

Saving a menu **always creates a new `MODIFIED` menu**; the UI does not
silently overwrite a `TEMPLATE` or an existing custom menu.

## Known backend dependencies

- `POST /api/v1/dishes` now creates a persistent dish (staff only).
  Body: `{ name, description?, course, allergenIds? }`; returns the created dish.
- Optional allergens come from `GET /api/v1/allergens` and are stored using the
  existing dish-allergen relation. Ingredients are not the same as allergens;
  ingredient persistence is not part of this implementation.
- The current `menu_dishes` join table has no position column; the numbered
  course slots are an editing aid and order cannot yet be promised after a
  reload. Add an explicit `position`/`sortOrder` if persistent ordering is needed.
- Slot menu management loads assignments from
  `GET /api/v1/slots/:slotId/menus`; `GET /api/v1/slots` does not include them.
  Customizing a shared menu creates a uniquely named `EXTRAORDINARY` menu for
  that slot. An `EXTRAORDINARY` menu used only by that slot is updated in place.
  Slot creation and weekly schedule copying remain separate workflows.
- The client menu APIs always use the backend. Unit tests mock these APIs at
  the boundary instead of enabling fake menu data in the application.

## Manual verification

1. Log in as EMPLOYEE or WARDEN; open **Manage menus** in the navbar.
2. Select a default menu and verify its numbered dishes appear on the right.
3. Change a dish, enter a unique name, and save a **custom copy**.
4. Create a blank menu using **New menu** and select at least one dish.
5. Create a dish with a name, category and optional allergens and select it
   from a course dropdown.
6. Reload in backend mode and verify that the new dish is still available.
   Try a duplicate name to verify error handling.

Tests: `npm test -- tests/unit/menus` from `mountain-hut-client`.
