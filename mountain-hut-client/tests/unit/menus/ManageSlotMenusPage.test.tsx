import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ManageSlotMenusPage from "../../../src/menus/pages/ManageSlotMenusPage.tsx";
import { getDishes, getDishAllergens } from "../../../src/menus/api/menus-api.ts";
import {
  deleteMenuForSlot,
  editMenuForSlot,
  getAssignedSlotMenus,
} from "../../../src/slots/api/slot-menus-api.ts";
import { getSlot } from "../../../src/slots/api/slots-api.ts";
import type { TimeSlot } from "../../../src/slots/types/slot.ts";
import type { Dish, Menu } from "../../../src/menus/types/menu.ts";

vi.mock("../../../src/menus/api/menus-api.ts", () => ({
  createDish: vi.fn(),
  getDishes: vi.fn(),
  getDishAllergens: vi.fn(),
}));

vi.mock("../../../src/slots/api/slot-menus-api.ts", () => ({
  deleteMenuForSlot: vi.fn(),
  editMenuForSlot: vi.fn(),
  getAssignedSlotMenus: vi.fn(),
}));

vi.mock("../../../src/slots/api/slots-api.ts", () => ({
  getSlot: vi.fn(),
}));

const dishes: Dish[] = [
  { id: 1, name: "Soup", description: null, course: "APPETIZER" },
  { id: 2, name: "Polenta", description: null, course: "MAIN" },
  { id: 3, name: "Apple cake", description: null, course: "DESSERT" },
];
const menu: Menu = { id: 4, name: "Hut Lunch", type: "TEMPLATE", dishes: [dishes[0], dishes[1]] };
const unassignedMenu: Menu = { id: 5, name: "Other menu", type: "TEMPLATE", dishes: [dishes[2]] };
const slot: TimeSlot = {
  id: 12,
  date: "2026-11-23",
  from: "13:00",
  to: "14:00",
  totalSeats: 4,
  tables: [],
};

function renderPage(withPreviousPage = false) {
  const entries = withPreviousPage
    ? ["/employee/slots", "/employee/slots/12/menus"]
    : ["/employee/slots/12/menus"];
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route path="/employee/slots" element={<p>Manage slots</p>} />
        <Route path="/employee/slots/:slotId/menus" element={<ManageSlotMenusPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ManageSlotMenusPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getDishes).mockResolvedValue(dishes);
    vi.mocked(getDishAllergens).mockResolvedValue([]);
    vi.mocked(getAssignedSlotMenus).mockResolvedValue([menu]);
    vi.mocked(getSlot).mockResolvedValue(slot);
    vi.mocked(editMenuForSlot).mockImplementation(async (_slotId, _menuId, input) => ({
      id: 8,
      name: input.name === "Hut Lunch" ? "Hut Lunch (slot)" : input.name ?? "Hut Lunch (slot)",
      type: "EXTRAORDINARY",
      dishIds: input.dishes,
    }));
    vi.mocked(deleteMenuForSlot).mockResolvedValue(undefined);
  });

  it("lists only menus assigned to the slot and expands the shared editor", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole("heading", { name: "Manage slot menus" })).toBeInTheDocument();
    expect(getSlot).toHaveBeenCalledWith(slot.id);
    expect(getAssignedSlotMenus).toHaveBeenCalledWith(slot.id);
    expect(screen.getByRole("button", { name: /Hut Lunch/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Other menu")).not.toBeInTheDocument();
    const sectionHeading = screen.getByRole("heading", { name: "Menus for this slot" });
    expect(sectionHeading.parentElement).toContainElement(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("banner")).not.toContainElement(screen.getByRole("button", { name: "Back" }));

    await user.click(screen.getByRole("button", { name: /Hut Lunch/ }));
    expect(await screen.findByRole("textbox", { name: "Menu name" })).toHaveValue("Hut Lunch");
    expect(screen.getByRole("heading", {
      name: "Edit menu Hut Lunch for slot 13:00 → 14:00 on 23/11/2026",
    })).toBeInTheDocument();
  });

  it("saves changes for the selected slot and updates the expanded menu", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Hut Lunch/ }));

    const name = await screen.findByRole("textbox", { name: "Menu name" });
    await user.clear(name);
    await user.type(name, "Hut Dinner");
    await user.selectOptions(screen.getByLabelText("Course 1"), "3");
    await user.click(screen.getByRole("button", { name: "Edit menu" }));

    await waitFor(() => {
      expect(editMenuForSlot).toHaveBeenCalledWith(12, 4, {
        name: "Hut Dinner",
        dishes: [3, 2],
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent('"Hut Dinner" updated for slot 12.');
    expect(screen.getByRole("button", { name: /Hut Dinner/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("button", { name: /Hut Lunch/ })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Course 1"), "1");
    await user.click(screen.getByRole("button", { name: "Edit menu" }));
    await waitFor(() => {
      expect(editMenuForSlot).toHaveBeenLastCalledWith(12, 8, {
        name: "Hut Dinner",
        dishes: [1, 2],
      });
    });
  });

  it("confirms and removes a menu from this slot without leaving the page", async () => {
    const user = userEvent.setup();
    renderPage(true);
    await user.click(await screen.findByRole("button", { name: /Hut Lunch/ }));
    await user.click(screen.getByRole("button", { name: "Delete Menu" }));

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      'This removes "Hut Lunch" from slot 13:00 → 14:00 on 23/11/2026 only.',
    );
    expect(deleteMenuForSlot).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Remove menu" }));
    await waitFor(() => expect(deleteMenuForSlot).toHaveBeenCalledWith(12, 4));
    expect(await screen.findByText("No menus are assigned to this slot.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Menu removed from this slot.");
  });

  it("keeps the editor open and reports a save error", async () => {
    const user = userEvent.setup();
    vi.mocked(editMenuForSlot).mockRejectedValue(new Error("Save failed"));
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Hut Lunch/ }));
    await user.clear(await screen.findByRole("textbox", { name: "Menu name" }));
    await user.type(screen.getByRole("textbox", { name: "Menu name" }), "Hut Dinner");
    await user.click(screen.getByRole("button", { name: "Edit menu" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Save failed");
    expect(screen.getByRole("textbox", { name: "Menu name" })).toHaveValue("Hut Dinner");
  });

  it("scrolls to the new dish form and focuses its first field", async () => {
    const user = userEvent.setup();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;

    try {
      renderPage();
      await user.click(await screen.findByRole("button", { name: /Hut Lunch/ }));
      await user.click(screen.getByRole("button", { name: /Define new dish/i }));

      await screen.findByRole("region", { name: "Define new dish" });
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({
        behavior: "smooth",
        block: "start",
      }));
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Dish name" }));
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it("lists only the menus returned for this slot", async () => {
    vi.mocked(getAssignedSlotMenus).mockResolvedValue([unassignedMenu]);
    renderPage();

    expect(await screen.findByRole("button", { name: /Other menu/ })).toBeInTheDocument();
    expect(screen.queryByText("Hut Lunch")).not.toBeInTheDocument();
  });

  it("keeps the back button beside the section heading when slot loading fails", async () => {
    vi.mocked(getSlot).mockRejectedValueOnce(new Error("Network unavailable"));
    renderPage();

    const heading = screen.getByRole("heading", { name: "Menus for this slot" });
    const backButton = screen.getByRole("button", { name: "Back" });
    expect(heading.parentElement).toContainElement(backButton);
    expect(screen.getByRole("banner")).not.toContainElement(backButton);
    expect(await screen.findByRole("alert")).toHaveTextContent("Network unavailable");
  });
});
