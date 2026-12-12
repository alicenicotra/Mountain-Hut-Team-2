import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ManageSlotMenusPage from "../../../src/menus/pages/ManageSlotMenusPage.tsx";
import { getDishes, getMenus } from "../../../src/menus/api/menus-api.ts";
import { deleteMenuForSlot, editMenuForSlot } from "../../../src/slots/api/slot-menus-api.ts";
import { getSlots } from "../../../src/slots/api/slots-api.ts";
import type { TimeSlot } from "../../../src/slots/types/slot.ts";
import type { Dish, Menu } from "../../../src/menus/types/menu.ts";

vi.mock("../../../src/menus/api/menus-api.ts", () => ({
  createDish: vi.fn(),
  getDishes: vi.fn(),
  getMenus: vi.fn(),
}));

vi.mock("../../../src/slots/api/slot-menus-api.ts", () => ({
  deleteMenuForSlot: vi.fn(),
  editMenuForSlot: vi.fn(),
}));

vi.mock("../../../src/slots/api/slots-api.ts", () => ({
  getSlots: vi.fn(),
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
  menus: [{ id: menu.id, name: menu.name, type: menu.type }],
};

function renderPage(withPreviousPage = false) {
  const entries = withPreviousPage
    ? ["/employee/slots?date=2026-11-23", "/employee/slots/12/menus?date=2026-11-23"]
    : ["/employee/slots/12/menus?date=2026-11-23"];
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
    vi.mocked(getMenus).mockResolvedValue([menu, unassignedMenu]);
    vi.mocked(getDishes).mockResolvedValue(dishes);
    vi.mocked(getSlots).mockResolvedValue([slot]);
    vi.mocked(editMenuForSlot).mockResolvedValue(undefined);
    vi.mocked(deleteMenuForSlot).mockResolvedValue(undefined);
  });

  it("lists only menus assigned to the slot and expands the shared editor", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole("heading", { name: "Manage slot menus" })).toBeInTheDocument();
    expect(getSlots).toHaveBeenCalledWith(slot.date);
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

  it("shows assigned menu names when full menu details are unavailable", async () => {
    const user = userEvent.setup();
    vi.mocked(getMenus).mockResolvedValue([unassignedMenu]);
    renderPage();

    await user.click(await screen.findByRole("button", { name: /Hut Lunch/ }));
    expect(await screen.findByText(/Menu details are unavailable/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Menu" })).toBeInTheDocument();
  });

  it("does not mistake a slot with missing menu data for an empty assignment", async () => {
    vi.mocked(getSlots).mockResolvedValue([{ ...slot, menus: undefined }]);
    renderPage();

    expect(await screen.findByText("Menu information is unavailable for this slot.")).toBeInTheDocument();
    expect(screen.queryByText("No menus are assigned to this slot.")).not.toBeInTheDocument();
  });

  it("keeps the back button beside the section heading when slot loading fails", async () => {
    vi.mocked(getSlots).mockRejectedValueOnce(new Error("Network unavailable"));
    renderPage();

    const heading = screen.getByRole("heading", { name: "Menus for this slot" });
    const backButton = screen.getByRole("button", { name: "Back" });
    expect(heading.parentElement).toContainElement(backButton);
    expect(screen.getByRole("banner")).not.toContainElement(backButton);
    expect(await screen.findByRole("alert")).toHaveTextContent("Network unavailable");
  });
});
