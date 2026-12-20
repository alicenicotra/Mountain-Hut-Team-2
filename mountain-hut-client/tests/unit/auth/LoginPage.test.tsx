import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "../../../src/auth/pages/LoginPage.tsx";
import { useAuth } from "../../../src/auth/hooks/useAuth.ts";
import { ApiError } from "../../../src/shared/api/client.ts";

vi.mock("../../../src/auth/hooks/useAuth.ts", () => ({
  useAuth: vi.fn(),
}));

describe("LoginPage", () => {
  const loginMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({
      user: null,
      loading: false,
      login: loginMock,
      logout: vi.fn(),
      refreshUser: vi.fn(),
    });
  });

  function renderLogin() {
    return render(
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/booking" element={<div>Booking Page</div>} />
          <Route path="/employee" element={<div>Employee Dashboard</div>} />
          <Route path="/" element={<div>Home Page</div>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("toggles password visibility without changing its value or submitting", async () => {
    const user = userEvent.setup();
    renderLogin();

    const password = screen.getByLabelText(/Password/i);

    expect(password).toHaveAttribute("type", "password");
    await user.type(password, "pass1234");

    await user.click(screen.getByRole("button", { name: "Show password" }));

    expect(password).toHaveAttribute("type", "text");
    expect(password).toHaveValue("pass1234");

    await user.click(screen.getByRole("button", { name: "Hide password" }));

    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveValue("pass1234");
    expect(loginMock).not.toHaveBeenCalled();
  });

  it("shows validation error when submitting empty credentials", async () => {
    const user = userEvent.setup();
    renderLogin();

    await user.click(screen.getByRole("button", { name: /Log in/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Please enter email and password.",
    );
    expect(loginMock).not.toHaveBeenCalled();
  });

  it("logs in hiker and redirects to /booking", async () => {
    const user = userEvent.setup();
    loginMock.mockResolvedValue({
      id: 1,
      name: "Mario",
      surname: "Rossi",
      email: "m@r.it",
      type: "HIKER",
    });
    renderLogin();

    await user.type(screen.getByLabelText(/Email/i), "m@r.it");
    await user.type(screen.getByLabelText(/Password/i), "pass1234");
    await user.click(screen.getByRole("button", { name: /Log in/i }));

    await waitFor(() => {
      expect(screen.getByText("Booking Page")).toBeInTheDocument();
    });
  });

  it("logs in employee and redirects to /employee", async () => {
    const user = userEvent.setup();
    loginMock.mockResolvedValue({
      id: 2,
      name: "Luca",
      surname: "Neri",
      email: "l@n.it",
      type: "EMPLOYEE",
    });
    renderLogin();

    await user.type(screen.getByLabelText(/Email/i), "l@n.it");
    await user.type(screen.getByLabelText(/Password/i), "pass1234");
    await user.click(screen.getByRole("button", { name: /Log in/i }));

    await waitFor(() => {
      expect(screen.getByText("Employee Dashboard")).toBeInTheDocument();
    });
  });

  it("shows 401 and generic error messages on login failure", async () => {
    const user = userEvent.setup();
    loginMock
      .mockRejectedValueOnce(new ApiError(401, "Unauthorized"))
      .mockRejectedValueOnce(new Error("Network down"));
    renderLogin();

    await user.type(screen.getByLabelText(/Email/i), "m@r.it");
    await user.type(screen.getByLabelText(/Password/i), "wrong");
    await user.click(screen.getByRole("button", { name: /Log in/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid email or password.",
    );

    await user.click(screen.getByRole("button", { name: /Log in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Please try again.",
    );
  });
});
