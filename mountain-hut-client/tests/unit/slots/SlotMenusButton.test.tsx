import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import SlotMenusButton from "../../../src/slots/components/SlotMenusButton.tsx";

describe("SlotMenusButton", () => {
  it("opens the menu management page for the selected slot with its date and time", () => {
    render(
      <MemoryRouter>
        <SlotMenusButton
          slotId={3}
          date="2026-11-23"
          from="13:00"
          to="14:00"
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "Manage slot menus" })).toHaveAttribute(
      "href",
      "/employee/slots/3/menus?date=2026-11-23&from=13%3A00&to=14%3A00",
    );
  });
});
