import { randomUUID } from "node:crypto";
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

const EMPLOYEE = {
  email: "test.employee@example.com",
  password: "Password123!",
};
const PASSWORD = "Password123!";
const HUT_TIME_ZONE = "Europe/Rome";

test.use({ timezoneId: HUT_TIME_ZONE });

function hutDate(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: HUT_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function freeDay(): string {
  const d = new Date(`${hutDate()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 400 + Math.floor(Math.random() * 25000));
  return d.toISOString().slice(0, 10);
}

async function registerHiker(request: APIRequestContext) {
  const id = randomUUID().replaceAll("-", "").slice(0, 10);
  const hiker = {
    name: `Edit${id}`,
    surname: `Hiker${id}`,
    email: `e2e.edit.${id}@example.com`,
    phone: `+39${String(Math.floor(Math.random() * 1e10)).padStart(10, "0")}`,
  };
  const res = await request.post("/api/v1/auth/register", {
    data: {
      email: hiker.email,
      password: PASSWORD,
      name: hiker.name,
      surname: hiker.surname,
      phoneNumber: hiker.phone,
    },
  });
  expect(res.status()).toBe(201);
  const created = (await res.json()) as { id: number };
  return { ...hiker, id: created.id };
}

async function loginAsEmployee(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(EMPLOYEE.email);
  await page.getByLabel("Password").fill(EMPLOYEE.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/employee/);
}

async function seedSlotAndBooking(
  page: Page,
  day: string,
  hikerId: number,
  partySize = 2,
) {
  const tablesRes = await page.request.get("/api/v1/tables");
  expect(tablesRes.status()).toBe(200);
  const tables = (await tablesRes.json()) as { id: number; code: string }[];
  const t2 = tables.find((t) => t.code === "T2");
  const t4 = tables.find((t) => t.code === "T4");
  expect(t2).toBeDefined();
  expect(t4).toBeDefined();

  const slotRes = await page.request.post("/api/v1/slots", {
    data: {
      date: day,
      from: "19:00",
      to: "21:00",
      tableIds: [t2!.id, t4!.id],
    },
  });
  expect(slotRes.status()).toBe(201);
  const slot = (await slotRes.json()) as { id: number };

  const bookingRes = await page.request.post("/api/v1/staff/bookings", {
    data: { hikerId, slotId: slot.id, partySize },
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
    const day = freeDay();
    const hiker = await registerHiker(request);
    await loginAsEmployee(page);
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
    const day = freeDay();
    const hiker = await registerHiker(request);
    await loginAsEmployee(page);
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
    const day = freeDay();
    const hiker = await registerHiker(request);
    await loginAsEmployee(page);
    const bookingId = await seedSlotAndBooking(page, day, hiker.id, 2);

    // Log in as the hiker to cancel their own booking, then restore employee session
    const loginRes = await request.post("/api/v1/auth/login", {
      data: { email: hiker.email, password: PASSWORD },
    });
    expect(loginRes.status()).toBe(200);
    const cancelRes = await request.delete(`/api/v1/bookings/${bookingId}`);
    expect(cancelRes.status()).toBe(200);

    const empLoginRes = await request.post("/api/v1/auth/login", {
      data: EMPLOYEE,
    });
    expect(empLoginRes.status()).toBe(200);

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
