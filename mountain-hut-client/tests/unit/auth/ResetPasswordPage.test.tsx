import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi, beforeEach } from "vitest";
import ResetPasswordPage from "../../../src/auth/pages/ResetPasswordPage.tsx";
import * as authApi from "../../../src/auth/api/auth-api.ts";
import { ApiError } from "../../../src/shared/api/client.ts";

vi.mock("../../../src/auth/api/auth-api.ts", () => ({
  resetPassword: vi.fn(),
}));

function renderResetPasswordPage(
  initialEntries = ["/reset-password?token=valid-test-token"],
) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ResetPasswordPage />
    </MemoryRouter>,
  );
}

function fillAndSubmit(password: string, confirmPassword = password) {
  fireEvent.change(screen.getByLabelText(/^New Password/i), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText(/^Confirm New Password/i), {
    target: { value: confirmPassword },
  });
  fireEvent.click(screen.getByRole("button", { name: /reset password/i }));
}

const API_ERROR_CASES = [
  {
    name: "handles invalid or expired token error (400)",
    apiMessage: "Invalid or expired reset token. Please request a new one.",
    password: "newpassword123",
    expected: /Invalid or expired reset token/i,
    notExpected: undefined,
  },
  {
    name: "formats raw API error message cleanly without JSON wrappers",
    apiMessage:
      'API error 400: {"message":"For safety reasons, you cannot change the password to your old one."}',
    password: "sameoldpassword123",
    expected:
      "For safety reasons, you cannot change the password to your old one.",
    notExpected: "API error 400",
  },
  {
    name: "handles old password rejection error from API (400)",
    apiMessage:
      "For safety reasons, you cannot change the password to your old one.",
    password: "sameoldpassword123",
    expected:
      "For safety reasons, you cannot change the password to your old one.",
    notExpected: undefined,
  },
] as const;

describe("ResetPasswordPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("warns when token is missing", () => {
    renderResetPasswordPage(["/reset-password"]);

    expect(screen.getByRole("alert")).toHaveTextContent(/Missing reset token/i);
    expect(
      screen.getByRole("button", { name: /reset password/i }),
    ).toBeDisabled();
  });

  it("validates password length and matching passwords", async () => {
    renderResetPasswordPage();

    fillAndSubmit("short");
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Password must be at least 8 characters long/i,
      );
    });

    fillAndSubmit("password123", "mismatch123");
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Passwords do not match/i,
      );
    });
  });

  it("submits successfully and shows success state", async () => {
    vi.mocked(authApi.resetPassword).mockResolvedValue({ message: "Success" });

    renderResetPasswordPage();
    fillAndSubmit("newpassword123");

    await waitFor(() => {
      expect(authApi.resetPassword).toHaveBeenCalledWith(
        "valid-test-token",
        "newpassword123",
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        /Your password has been reset successfully/i,
      );
    });
  });

  it.each(API_ERROR_CASES)(
    "$name",
    async ({ apiMessage, password, expected, notExpected }) => {
      vi.mocked(authApi.resetPassword).mockRejectedValue(
        new ApiError(400, apiMessage),
      );

      renderResetPasswordPage();
      fillAndSubmit(password);

      await waitFor(() => {
        const alert = screen.getByRole("alert");
        expect(alert).toHaveTextContent(expected);
        if (notExpected) {
          expect(alert).not.toHaveTextContent(notExpected);
        }
      });
    },
  );
});
