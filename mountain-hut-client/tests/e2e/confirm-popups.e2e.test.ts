import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { uniquePhone } from "../utils.ts";

// MH-180: deleting a booking and logging out ask for confirmation first.
// Fresh hikers for isolation; the booking uses the seeded 19:00 slot for tomorrow.

function tomorrowDate(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${mm}-${dd}`;
}

async function registerAndLoginHiker(page: Page) {
  const email = `e2e.confirm.${randomUUID()}@example.com`;
  const password = "Password123!";
  const registration = await page.request.post("/api/v1/auth/register", {
    data: {
      email,
      password,
      name: "E2E",
      surname: "Confirm",
      phoneNumber: uniquePhone(),
      type: "HIKER",
    },
  });
  expect(registration.status()).toBe(201);

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/booking$/);
}

async function bookTomorrowDinnerForOne(page: Page): Promise<number> {
  const date = tomorrowDate();
  if (Number(date.slice(-2)) === 1) {
    await page.getByRole("button", { name: /next month/i }).click();
  }
  await page.locator(`[data-day="${date}"] button`).click();
  await page.getByRole("spinbutton", { name: "Party size" }).fill("1");
  await page.getByRole("button", { name: /19:00/ }).click();
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();

  const response = await page.request.get("/api/v1/bookings/mine");
  const bookings = (await response.json()) as Array<{ id: number }>;
  expect(bookings).toHaveLength(1);
  return bookings[0].id;
}

async function bookingStatus(page: Page, bookingId: number): Promise<string | undefined> {
  const response = await page.request.get("/api/v1/bookings/mine");
  expect(response.status()).toBe(200);
  const bookings = (await response.json()) as Array<{ id: number; status: string }>;
  return bookings.find((b) => b.id === bookingId)?.status;
}

test.describe("MH-180: confirmation popups", () => {
  test("Keep booking and Escape leave the booking untouched", async ({ page }) => {
    await registerAndLoginHiker(page);
    const bookingId = await bookTomorrowDinnerForOne(page);

    // no DELETE may reach the server while the hiker only cancels the popup
    const deleteRequests: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "DELETE") deleteRequests.push(request.url());
    });

    try {
      await page.goto("/my-bookings");
      const deleteButton = page.getByRole("button", { name: "Delete", exact: true });

      await deleteButton.click();
      const dialog = page.getByRole("alertdialog", { name: "Delete this booking?" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("19:00");
      await expect(dialog).toContainText("1 person");
      await dialog.getByRole("button", { name: "Keep booking" }).click();
      await expect(dialog).toHaveCount(0);

      await deleteButton.click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      await page.reload();
      await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
      expect(deleteRequests).toEqual([]);
      expect(await bookingStatus(page, bookingId)).toBe("PLACED");
    } finally {
      // give the seat back, so the other tests find the seeded slot as before
      await page.request.delete(`/api/v1/bookings/${bookingId}`);
    }
  });

  test("Logout from the navbar asks first and logs out only on confirm", async ({ page }) => {
    await registerAndLoginHiker(page);

    const openLogoutDialog = async () => {
      await page.getByRole("button", { name: "User menu" }).click();
      await page.getByRole("menuitem", { name: "Logout" }).click();
      const dialog = page.getByRole("alertdialog", { name: "Log out?" });
      await expect(dialog).toBeVisible();
      return dialog;
    };

    let dialog = await openLogoutDialog();
    await dialog.getByRole("button", { name: "Stay logged in" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/booking$/);
    expect((await page.request.get("/api/v1/auth/me")).status()).toBe(200);

    dialog = await openLogoutDialog();
    await dialog.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name: "Login" })).toBeVisible();
    expect((await page.request.get("/api/v1/auth/me")).status()).toBe(401);
  });
});
