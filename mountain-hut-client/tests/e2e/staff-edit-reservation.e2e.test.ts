import { test, expect, type Page } from "@playwright/test";

import {
  apiLogIn,
  createSlotViaApi,
  EMPLOYEE,
  farFutureDay,
  getSeedTables,
  HUT_TIME_ZONE,
  logInAsEmployee,
  registerHiker,
} from "../utils.ts";

test.use({ timezoneId: HUT_TIME_ZONE });

async function seedSlotAndBooking(
  page: Page,
  day: string,
  hikerId: number,
  partySize = 2,
) {
  const [t2, t4] = await getSeedTables(page.request, ["T2", "T4"]);
  const slotId = await createSlotViaApi(
    page.request,
    day,
    "19:00",
    "21:00",
    [t2.id, t4.id],
  );

  const bookingRes = await page.request.post("/api/v1/staff/bookings", {
    data: { hikerId, slotId, partySize },
  });
  expect(bookingRes.status()).toBe(201);
  const booking = (await bookingRes.json()) as {
    reservations: { reservationId: number }[];
  };
  return booking.reservations[0].reservationId;
}

test.describe("MH-13 / MH-257: Staff edit reservation", () => {
  test("employee edits party size and dietary requirements, reallocating tables", async ({
    page,
    request,
  }) => {
    const day = farFutureDay();
    const hiker = await registerHiker(request);
    await logInAsEmployee(page);
    const bookingId = await seedSlotAndBooking(page, day, hiker.id, 2);

    await page.goto(`/employee/reservations?date=${day}`);
    const row = page.getByRole("listitem", {
      name: `Reservation #${bookingId}`,
    });
    await expect(row).toBeVisible();
    await expect(row).toContainText("2 people");
    await expect(row).toContainText("T2 · 2 seats");

    await row
      .getByRole("button", { name: `Edit reservation #${bookingId}` })
      .click();

    const editForm = row.getByRole("group", {
      name: `Edit reservation #${bookingId}`,
    });
    await editForm.getByLabel("People").fill("4");
    await editForm
      .getByLabel("The hiker has allergies, intolerances or special requests")
      .check();
    await editForm.locator(`#edit-requirements-${bookingId}`).fill("Gluten-free");

    await editForm.getByRole("button", { name: "Save changes" }).click();

    await expect(editForm).toHaveCount(0);
    await expect(row).toContainText("4 people");
    await expect(row).toContainText("T4 · 4 seats");
    await expect(row).toContainText("Gluten-free");

    await page.reload();
    await expect(row).toContainText("4 people");
    await expect(row).toContainText("T4 · 4 seats");
    await expect(row).toContainText("Gluten-free");
  });

  test("shows validation error on no-op save and insufficient seats, and cancel discards edits", async ({
    page,
    request,
  }) => {
    const day = farFutureDay();
    const hiker = await registerHiker(request);
    await logInAsEmployee(page);
    const bookingId = await seedSlotAndBooking(page, day, hiker.id, 2);

    await page.goto(`/employee/reservations?date=${day}`);
    const row = page.getByRole("listitem", {
      name: `Reservation #${bookingId}`,
    });
    await row
      .getByRole("button", { name: `Edit reservation #${bookingId}` })
      .click();

    const editForm = row.getByRole("group", {
      name: `Edit reservation #${bookingId}`,
    });

    await editForm.getByRole("button", { name: "Save changes" }).click();
    await expect(editForm).toContainText("You haven't changed anything yet.");

    await editForm.getByLabel("People").fill("10");
    await editForm.getByRole("button", { name: "Save changes" }).click();
    await expect(editForm).toContainText(
      "Not enough available seats for this time slot",
    );

    await editForm.getByRole("button", { name: "Cancel" }).click();
    await expect(editForm).toHaveCount(0);
    await expect(row).toContainText("2 people");
  });

  test("hides the Edit button on canceled reservations", async ({
    page,
    request,
  }) => {
    const day = farFutureDay();
    const hiker = await registerHiker(request);
    await logInAsEmployee(page);
    const bookingId = await seedSlotAndBooking(page, day, hiker.id, 2);

    // Log in as the hiker to cancel their own booking, then restore employee session
    await apiLogIn(request, hiker);
    const cancelRes = await request.delete(`/api/v1/bookings/${bookingId}`);
    expect(cancelRes.status()).toBe(200);

    await apiLogIn(request, EMPLOYEE);

    await page.goto(`/employee/reservations?date=${day}`);
    const row = page.getByRole("listitem", {
      name: `Reservation #${bookingId}`,
    });
    await expect(row).toContainText("Canceled");
    await expect(
      row.getByRole("button", { name: `Edit reservation #${bookingId}` }),
    ).toHaveCount(0);
  });
});
