import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import {
  addDays,
  apiLogIn,
  bookViaApi,
  chooseSlotsDay,
  dayFromToday,
  fillSlotTimes,
  logInAsEmployee,
  registerHiker,
  slotsOfTheDay,
  tableTile,
} from "../utils.ts";

// A far away Monday whose week and the three after it have no slots yet, so
// leftovers of earlier runs in a local database cannot get in the way. It
// starts beyond the days used by employee-slots.e2e.test.ts (365 to 3365).
async function freeMonday(page: Page): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const far = dayFromToday(4000 + Math.floor(Math.random() * 3000));
    const weekday = new Date(`${far}T00:00:00.000Z`).getUTCDay();
    const monday = addDays(far, -((weekday + 6) % 7));
    const days = Array.from({ length: 28 }, (_, i) => addDays(monday, i));
    const lists = await Promise.all(
      days.map(async (day) =>
        (await page.request.get(`/api/v1/slots?from=${day}&to=${day}`)).json(),
      ),
    );
    if (lists.every((slots: unknown[]) => slots.length === 0)) return monday;
  }
  throw new Error("No free weeks found: reseed the database");
}

async function openAsEmployee(page: Page) {
  await logInAsEmployee(page);
  await page.goto('/employee/slots')
}

// Books one seat in the slot of that day and time, as a new hiker. Uses its own
// API session, so the page stays logged in as the employee.
async function bookAsNewHiker(
  request: APIRequestContext,
  day: string,
  from: string,
) {
  const hiker = await registerHiker(request);
  await apiLogIn(request, hiker);

  const slots: { id: number; from: string }[] = await (
    await request.get(`/api/v1/slots?from=${day}&to=${day}`)
  ).json();
  const slot = slots.find((s) => s.from === from);
  expect(slot).toBeDefined();

  await bookViaApi(request, slot!.id, 1);
}

const copySection = (page: Page) =>
  page.locator("section", {
    has: page.getByRole("heading", { name: "Copy weekly schedule" }),
  });
const copyButton = (page: Page) =>
  page.getByRole("button", { name: "Copy week" });
const dayField = (page: Page) => page.getByLabel("Day", { exact: true });

async function createSlotOn(
  page: Page,
  day: string,
  from: string,
  to: string,
  tables: string[],
) {
  await chooseSlotsDay(page, day);
  await fillSlotTimes(page, from, to);
  for (const code of tables) await tableTile(page, code).click();
  await page.getByRole("button", { name: /^Create slot/ }).click();
  await expect(page.getByText(`Slot ${from}–${to} created`)).toBeVisible();
}

test.describe("copying a weekly schedule (MH-09)", () => {
  test.beforeEach(async ({ page }) => {
    await openAsEmployee(page);
  });

  test("repeats the slots and their tables in the following week", async ({
    page,
  }) => {
    const monday = await freeMonday(page);
    const wednesday = addDays(monday, 2);
    const target = addDays(monday, 7);

    await createSlotOn(page, monday, "12:00", "13:00", ["T1", "T3"]);
    await createSlotOn(page, wednesday, "19:00", "21:00", ["T2"]);

    // The form follows the selected day: its week is the source, the next one the destination
    await expect(copySection(page).getByText(`Monday ${monday}`)).toBeVisible();
    await expect(copySection(page).getByText(`Monday ${target}`)).toBeVisible();

    await copyButton(page).click();

    await expect(page.getByText("Copied 2 slots into 1 week")).toBeVisible();

    // The page moves to the Monday of the destination week
    await expect(dayField(page)).toHaveValue(target);
    await expect(slotsOfTheDay(page).getByText("12:00–13:00")).toBeVisible();
    await expect(slotsOfTheDay(page).getByText("6 seats")).toBeVisible();

    // Same weekday, same time, same tables
    await chooseSlotsDay(page, addDays(target, 2));
    await expect(slotsOfTheDay(page).getByText("19:00–21:00")).toBeVisible();
    await expect(slotsOfTheDay(page).getByText("2 seats")).toBeVisible();

    // A day without slots in the source week stays empty
    await chooseSlotsDay(page, addDays(target, 1));
    await expect(slotsOfTheDay(page).getByText("No slots yet")).toBeVisible();

    // The source week is untouched
    await chooseSlotsDay(page, monday);
    await expect(slotsOfTheDay(page).getByText("12:00–13:00")).toBeVisible();

    // And hikers can book the copied slot
    const res = await page.request.get(
      `/api/v1/availability?date=${target}&partySize=6`,
    );
    expect((await res.json()).slots[0]).toMatchObject({
      availableSeats: 6,
      available: true,
    });
  });

  test("repeats the week more than once", async ({ page }) => {
    const monday = await freeMonday(page);
    await createSlotOn(page, monday, "12:00", "14:00", ["T1"]);

    await page.getByLabel("Number of weeks", { exact: true }).fill("2");
    await copyButton(page).click();

    await expect(page.getByText("Copied 2 slots into 2 weeks")).toBeVisible();

    await expect(dayField(page)).toHaveValue(addDays(monday, 7));
    await expect(slotsOfTheDay(page).getByText("12:00–14:00")).toBeVisible();

    await chooseSlotsDay(page, addDays(monday, 14));
    await expect(slotsOfTheDay(page).getByText("12:00–14:00")).toBeVisible();

    await chooseSlotsDay(page, addDays(monday, 21));
    await expect(slotsOfTheDay(page).getByText("No slots yet")).toBeVisible();
  });

  test("replaces the slots already in the destination week", async ({
    page,
  }) => {
    const monday = await freeMonday(page);
    const target = addDays(monday, 7);

    await createSlotOn(page, monday, "12:00", "14:00", ["T1"]);
    // Already in the destination week, without bookings
    await createSlotOn(page, target, "15:00", "16:00", ["T2"]);
    await createSlotOn(page, addDays(target, 1), "12:30", "13:30", ["T3"]);

    await chooseSlotsDay(page, monday);
    await copyButton(page).click();

    await expect(page.getByText(/Copied 1 slots? into 1 week/)).toBeVisible();

    // Monday has the copy instead of its old slot
    await expect(dayField(page)).toHaveValue(target);
    await expect(slotsOfTheDay(page).getByText("12:00–14:00")).toBeVisible();
    await expect(slotsOfTheDay(page).getByText("15:00–16:00")).toHaveCount(0);

    // Tuesday had no slot in the source week, so its old slot is gone too
    await chooseSlotsDay(page, addDays(target, 1));
    await expect(slotsOfTheDay(page).getByText("No slots yet")).toBeVisible();
  });

  test("copies nothing when the destination week has bookings", async ({
    page,
    request,
  }) => {
    const monday = await freeMonday(page);
    const target = addDays(monday, 7);

    await createSlotOn(page, monday, "12:00", "14:00", ["T1"]);
    await createSlotOn(page, addDays(target, 2), "19:00", "21:00", ["T2"]);
    await bookAsNewHiker(request, addDays(target, 2), "19:00");

    // Back to the source week, so that the form copies from it
    await chooseSlotsDay(page, monday);
    await copyButton(page).click();

    await expect(copySection(page).getByRole("alert")).toContainText(
      "Destination week contains bookings",
    );
    await expect(page.getByText(/Copied \d+ slots?/)).toHaveCount(0);
    await expect(dayField(page)).toHaveValue(monday);

    // The booked slot is still there, and nothing was copied
    await chooseSlotsDay(page, addDays(target, 2));
    await expect(slotsOfTheDay(page).getByText("19:00–21:00")).toBeVisible();
    await chooseSlotsDay(page, target);
    await expect(slotsOfTheDay(page).getByText("No slots yet")).toBeVisible();
  });

  test("says so when the source week has no slots", async ({ page }) => {
    await chooseSlotsDay(page, await freeMonday(page));

    await copyButton(page).click();

    await expect(copySection(page).getByRole("alert")).toContainText(
      "Source week has no slots",
    );
  });

  test("does not allow copying a week onto itself", async ({ page }) => {
    const monday = await freeMonday(page);
    await chooseSlotsDay(page, monday);

    await page
      .getByLabel("First destination week", { exact: true })
      .fill(addDays(monday, 3));

    await expect(
      page.getByText("Source and destination weeks cannot overlap."),
    ).toBeVisible();
    await expect(copyButton(page)).toBeDisabled();
  });

  test("does not allow copying into the past", async ({ page }) => {
    // From two weeks ago, the suggested destination is last week
    await chooseSlotsDay(page, dayFromToday(-14));

    await expect(
      page.getByText("The destination week must not start in the past."),
    ).toBeVisible();
    await expect(copyButton(page)).toBeDisabled();
  });

  test("only accepts 1 to 12 weeks", async ({ page }) => {
    const monday = await freeMonday(page);
    await createSlotOn(page, monday, "12:00", "13:00", ["T1"]);
    const weeks = page.getByLabel("Number of weeks", { exact: true });

    for (const value of ["", "0", "13"]) {
      await weeks.fill(value);
      await expect(copyButton(page)).toBeDisabled();
    }

    await weeks.fill("12");
    await expect(copyButton(page)).toBeEnabled();
  });
});
