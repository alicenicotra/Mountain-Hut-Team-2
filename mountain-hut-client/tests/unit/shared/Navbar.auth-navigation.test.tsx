import { render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, it, expect } from "vitest";
import Navbar from "../../../src/shared/components/Navbar";
import { AuthContext, type AuthContextValue } from "../../../src/auth/context/auth-context.ts";
import type { User } from '../../../src/auth/types/auth.ts'

function renderNavbarAs(user: User | null, path = "/") {
  const auth: AuthContextValue = {
    user,
    loading: false,
    login: async () => {
      throw new Error("not used");
    },
    logout: async () => {},
  };
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[path]}>
        <Navbar />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

const fakeUser = (type: User['type']): User => ({
  id: 1,
  email: 'test@example.com',
  name: 'Test',
  surname: 'User',
  phoneNumber: '+390000000000',
  type,
})

describe("Navbar", () => {
  it("renders the brand name linking to home", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Navbar />
      </MemoryRouter>,
    );
    const brand = screen.getByText("Mountain Hut");
    expect(brand).toBeInTheDocument();
    expect(brand.closest("a")).toHaveAttribute("href", "/");
  });

  it("shows Home, Book a table, Login and Register to guests", () => {
    renderNavbarAs(null);
    expect(screen.getByText("Home")).toBeInTheDocument();
    expect(screen.getByText("Book a table")).toBeInTheDocument();
    expect(screen.getByText("Login")).toBeInTheDocument();
    expect(screen.getByText("Register")).toBeInTheDocument();
    expect(screen.queryByText("My bookings")).not.toBeInTheDocument();
    expect(screen.queryByText("Manage slots")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /hut mail/i })).not.toBeInTheDocument();
  });

  it("shows the action links and user menu to hikers, but not Manage slots, Hut Mail, Login or Register", () => {
    renderNavbarAs(fakeUser("HIKER"));
    expect(screen.getByText("Home")).toBeInTheDocument();
    expect(screen.getByText("Meals")).toBeInTheDocument();
    expect(screen.getByText("Book a table")).toBeInTheDocument();
    expect(screen.getByText("Register a hike")).toBeInTheDocument();
    expect(screen.queryByText("Manage slots")).not.toBeInTheDocument();
    expect(screen.queryByText("Login")).not.toBeInTheDocument();
    expect(screen.queryByText("Register")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /hut mail/i })).not.toBeInTheDocument();

    expect(screen.queryByText("My bookings")).not.toBeInTheDocument();
    expect(screen.queryByText("My hikes")).not.toBeInTheDocument();

    // User menu contains user name and reveals Logout when opened
    const userButton = screen.getByRole("button", { name: /user menu/i });
    expect(userButton).toBeInTheDocument();
    expect(screen.queryByText("Logout")).not.toBeInTheDocument();

    fireEvent.click(userButton);
    expect(screen.getByText("Logout")).toBeInTheDocument();
  });

  it("lists My bookings and My hikes in the hiker's user menu, between the profile and Logout", () => {
    renderNavbarAs(fakeUser("HIKER"));
    fireEvent.click(screen.getByRole("button", { name: /user menu/i }));

    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["My bookings", "My hikes", "Logout"]);
    expect(items[0]).toHaveAttribute("href", "/my-bookings");
    expect(items[1]).toHaveAttribute("href", "/my-hikes");

    const email = within(menu).getByText("test@example.com");
    expect(email.compareDocumentPosition(items[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(menu).queryByText("Hut Mail")).not.toBeInTheDocument();
  });

  it("closes the user menu when one of its links is clicked", () => {
    renderNavbarAs(fakeUser("HIKER"));
    const userButton = screen.getByRole("button", { name: /user menu/i });
    fireEvent.click(userButton);

    fireEvent.click(screen.getByRole("menuitem", { name: "My hikes" }));
    expect(userButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it.each(["/my-bookings", "/my-hikes"])("marks the user menu button as active on %s", (path) => {
    renderNavbarAs(fakeUser("HIKER"), path);
    const userButton = screen.getByRole("button", { name: /user menu/i });
    expect(userButton.className).toContain("text-green-700");
    expect(userButton.className).toContain("after:bg-green-600");

    fireEvent.click(userButton);
    const current = screen.getByRole("menuitem", { current: "page" });
    expect(current).toHaveAttribute("href", path);
  });

  it("does not mark the user menu button as active on a top-bar page", () => {
    renderNavbarAs(fakeUser("HIKER"), "/booking");
    const userButton = screen.getByRole("button", { name: /user menu/i });
    expect(userButton.className).not.toContain("after:bg-green-600");
  });

  it("shows Active hikes in the top bar and Hut Mail inside the user menu for employees", () => {
    renderNavbarAs(fakeUser("EMPLOYEE"));
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Active hikes")).toBeInTheDocument();
    // MH-249: the reservations page sits in the Manage dropdown
    expect(screen.queryByText("Manage reservations")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manage" })).toBeInTheDocument();
    expect(screen.queryByText("Book a table")).not.toBeInTheDocument();
    expect(screen.queryByText("My bookings")).not.toBeInTheDocument();
    expect(screen.queryByText("Login")).not.toBeInTheDocument();
    expect(screen.queryByText("Register")).not.toBeInTheDocument();

    expect(screen.queryByRole("link", { name: /hut mail/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /user menu/i }));
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Hut Mail", "Logout"]);

    const mailLink = items[0];
    expect(mailLink).toHaveAttribute("target", "_blank");
    expect(mailLink).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(menu).queryByText("My bookings")).not.toBeInTheDocument();
  });

  describe("Mobile menu groups (MH-238)", () => {
    const linkNames = (group: HTMLElement) =>
      within(group).queryAllByRole("link").map((link) => link.textContent);

    function openMobileMenu() {
      fireEvent.click(screen.getByRole("button", { name: "Toggle navigation menu" }));
    }

    it("lists the hiker's personal pages under My account, with no Manage group", () => {
      renderNavbarAs(fakeUser("HIKER"));
      openMobileMenu();

      const account = screen.getByRole("group", { name: "My account" });
      expect(linkNames(account)).toEqual(["My bookings", "My hikes"]);
      expect(within(account).getByText("Logged in as Test")).toBeInTheDocument();
      expect(within(account).getByRole("button", { name: "Logout" })).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Manage" })).not.toBeInTheDocument();

      // the action links stay at the top, outside the groups
      expect(screen.getAllByRole("link", { name: "Register a hike" }).length).toBeGreaterThanOrEqual(2);
    });

    it("lists the setup pages under Manage and Hut Mail under My account for staff", () => {
      renderNavbarAs(fakeUser("EMPLOYEE"));
      openMobileMenu();

      const manage = screen.getByRole("group", { name: "Manage" });
      expect(linkNames(manage)).toEqual(["Manage slots", "Manage menus", "Manage reservations"]);

      const account = screen.getByRole("group", { name: "My account" });
      expect(linkNames(account)).toEqual(["Hut Mail"]);
      expect(within(account).getByRole("link", { name: /hut mail/i })).toHaveAttribute("target", "_blank");
      expect(within(account).getByRole("button", { name: "Logout" })).toBeInTheDocument();

      // Manage comes before My account
      expect(manage.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("shows no groups to guests", () => {
      renderNavbarAs(null);
      openMobileMenu();

      expect(screen.queryByRole("group", { name: "Manage" })).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "My account" })).not.toBeInTheDocument();
      expect(screen.getAllByRole("link", { name: "Login" }).length).toBeGreaterThanOrEqual(1);
    });

    it("closes the mobile menu when a grouped link is clicked", () => {
      renderNavbarAs(fakeUser("EMPLOYEE"));
      openMobileMenu();

      fireEvent.click(within(screen.getByRole("group", { name: "Manage" })).getByRole("link", { name: "Manage menus" }));
      expect(screen.getByRole("button", { name: "Toggle navigation menu" })).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("group", { name: "Manage" })).not.toBeInTheDocument();
    });
  });

  describe("Manage dropdown (MH-238)", () => {
    it.each(["EMPLOYEE", "WARDEN"] as const)("holds Manage slots, Manage menus and Manage reservations for %s", (type) => {
      renderNavbarAs(fakeUser(type));
      // the setup pages are not in the top bar until the dropdown is opened
      expect(screen.queryByText("Manage slots")).not.toBeInTheDocument();
      expect(screen.queryByText("Manage menus")).not.toBeInTheDocument();
      expect(screen.queryByText("Manage reservations")).not.toBeInTheDocument();

      const manageButton = screen.getByRole("button", { name: "Manage" });
      expect(manageButton).toHaveAttribute("aria-haspopup", "true");
      expect(manageButton).toHaveAttribute("aria-expanded", "false");

      fireEvent.click(manageButton);
      expect(manageButton).toHaveAttribute("aria-expanded", "true");
      const items = within(screen.getByRole("menu", { name: "Manage" })).getAllByRole("menuitem");
      expect(items.map((item) => item.textContent)).toEqual(["Manage slots", "Manage menus", "Manage reservations"]);
      expect(items[0]).toHaveAttribute("href", "/employee/slots");
      expect(items[1]).toHaveAttribute("href", "/employee/menus");
      expect(items[2]).toHaveAttribute("href", "/employee/reservations");
    });

    it.each([null, "HIKER"] as const)("is not shown to %s", (type) => {
      renderNavbarAs(type ? fakeUser(type) : null);
      expect(screen.queryByRole("button", { name: "Manage" })).not.toBeInTheDocument();
    });

    it.each(["/employee/slots", "/employee/menus", "/employee/reservations"])("looks active on %s", (path) => {
      renderNavbarAs(fakeUser("EMPLOYEE"), path);
      const manageButton = screen.getByRole("button", { name: "Manage" });
      expect(manageButton.className).toContain("font-semibold");
      expect(manageButton.className).toContain("after:scale-x-100");

      fireEvent.click(manageButton);
      expect(screen.getByRole("menuitem", { current: "page" })).toHaveAttribute("href", path);
    });

    it("does not look active on a page in the top bar", () => {
      renderNavbarAs(fakeUser("EMPLOYEE"), "/employee/hikes");
      const manageButton = screen.getByRole("button", { name: "Manage" });
      expect(manageButton.className).not.toContain("font-semibold");
      expect(manageButton.className).toContain("after:scale-x-0");
    });

    it("closes when one of its links is clicked", () => {
      renderNavbarAs(fakeUser("EMPLOYEE"));
      const manageButton = screen.getByRole("button", { name: "Manage" });
      fireEvent.click(manageButton);
      fireEvent.click(screen.getByRole("menuitem", { name: "Manage menus" }));
      expect(manageButton).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("can be used with the keyboard: Enter opens, Tab reaches the links, Escape closes", async () => {
      const user = userEvent.setup();
      renderNavbarAs(fakeUser("EMPLOYEE"));
      const manageButton = screen.getByRole("button", { name: "Manage" });

      manageButton.focus();
      await user.keyboard("{Enter}");
      expect(manageButton).toHaveAttribute("aria-expanded", "true");

      await user.tab();
      expect(screen.getByRole("menuitem", { name: "Manage slots" })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole("menuitem", { name: "Manage menus" })).toHaveFocus();

      await user.keyboard("{Escape}");
      expect(manageButton).toHaveAttribute("aria-expanded", "false");
      expect(manageButton).toHaveFocus();
    });

    it("opens with Space too", async () => {
      const user = userEvent.setup();
      renderNavbarAs(fakeUser("WARDEN"));
      const manageButton = screen.getByRole("button", { name: "Manage" });

      manageButton.focus();
      await user.keyboard(" ");
      expect(manageButton).toHaveAttribute("aria-expanded", "true");
    });
  });

  it("toggles user dropdown menu open and closed, displaying profile info", () => {
    renderNavbarAs(fakeUser("HIKER"));
    const userButton = screen.getByRole("button", { name: /user menu/i });
    expect(userButton).toHaveAttribute("aria-expanded", "false");

    // Open dropdown
    fireEvent.click(userButton);
    expect(userButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Test User")).toBeInTheDocument();
    expect(screen.getByText("test@example.com")).toBeInTheDocument();
    expect(screen.getByText("hiker")).toBeInTheDocument();
    expect(screen.getByText("Logout")).toBeInTheDocument();

    // Close on second click
    fireEvent.click(userButton);
    expect(userButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Logout")).not.toBeInTheDocument();

    // Close on Escape key
    fireEvent.click(userButton);
    expect(userButton).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(userButton).toHaveAttribute("aria-expanded", "false");
  });

  it("highlights Home when on home route and inactive when on another page", () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={["/"]}>
        <Navbar />
      </MemoryRouter>,
    );
    const homeLink = screen.getByText("Home");
    expect(homeLink.className).toContain("text-green-700");
    expect(homeLink.className).toContain("font-semibold");

    const bookingLink = screen.getByText("Book a table");
    expect(bookingLink.className).not.toContain("font-semibold");

    unmount();

    // Test on another page
    render(
      <MemoryRouter initialEntries={["/booking"]}>
        <Navbar />
      </MemoryRouter>,
    );
    const homeLinkOnBooking = screen.getByText("Home");
    expect(homeLinkOnBooking.className).not.toContain("font-semibold");

    const bookingLinkActive = screen.getByText("Book a table");
    expect(bookingLinkActive.className).toContain("text-green-700");
    expect(bookingLinkActive.className).toContain("font-semibold");
  });

  it("toggles mobile menu when clicking the menu button", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Navbar />
      </MemoryRouter>,
    );
    const toggleButton = screen.getByLabelText("Toggle navigation menu");
    expect(toggleButton).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggleButton);
    expect(toggleButton).toHaveAttribute("aria-expanded", "true");

    const homeLinks = screen.getAllByText("Home");
    expect(homeLinks.length).toBeGreaterThanOrEqual(2);

    fireEvent.click(toggleButton);
    expect(toggleButton).toHaveAttribute("aria-expanded", "false");
  });
});
