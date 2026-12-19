import { randomUUID } from "node:crypto";
import {
  test,
  expect,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import { clickNavMenuItem } from "./navbar.ts";
import { uniquePhone } from "./test-data.ts";

// MH-14 / MH-245: staff edits send reservation notifications to the hiker
// (toast, navbar badge and highlighted change in My bookings).

const EMPLOYEE = {
  email: "test.employee@example.com",
  password: "Password123!",
};
const PASSWORD = "Password123!";
const HUT_TIME_ZONE = "Europe/Rome";

test.use({ timezoneId: HUT_TIME_ZONE });

interface Hiker {
  id: number;
  name: string;
  surname: string;
  email: string;
  password: string;
  phone: string;
}

interface Credentials {
  email: string;
  password: string;
}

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

// "YYYY-MM-DD" in local time
function toDateString(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function tomorrowDate(): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return toDateString(tomorrow);
}

// A far away day, different for each test, so runs do not clash with each
// other or with the seed
function freeDay(): string {
  const d = new Date(`${hutDate()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 400 + Math.floor(Math.random() * 25000));
  return d.toISOString().slice(0, 10);
}

// The instant of a day and time of the hut, also when the tests run in UTC
function hutInstant(date: string, time: string): Date {
  const asUtc = new Date(`${date}T${time}:00Z`);
  const inHut = new Date(
    asUtc.toLocaleString("en-US", { timeZone: HUT_TIME_ZONE }),
  );
  const inUtc = new Date(asUtc.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(asUtc.getTime() - (inHut.getTime() - inUtc.getTime()));
}

async function registerHiker(request: APIRequestContext): Promise<Hiker> {
  const id = randomUUID().replaceAll("-", "").slice(0, 10);
  const password = PASSWORD;
  const hiker = {
    name: `Notify${id}`,
    surname: `Hiker${id}`,
    email: `e2e.notify.${id}@example.com`,
    password,
    phone: uniquePhone(),
  };
  const res = await request.post("/api/v1/auth/register", {
    data: {
      email: hiker.email,
      password,
      name: hiker.name,
      surname: hiker.surname,
      phoneNumber: hiker.phone,
    },
  });
  expect(res.status()).toBe(201);
  const created = (await res.json()) as { id: number };
  return { ...hiker, id: created.id };
}

async function apiLogin(request: APIRequestContext, user: Credentials) {
  const res = await request.post("/api/v1/auth/login", { data: user });
  expect(res.status()).toBe(200);
}

async function newPage(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  return { context, page };
}

function waitForNotificationList(page: Page) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === "GET" &&
      url.pathname === "/api/v1/reservation-notifications"
    );
  });
}

function waitForMarkRead(page: Page) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === "PATCH" &&
      /^\/api\/v1\/reservation-notifications\/\d+\/read$/.test(url.pathname)
    );
  });
}

async function logInAsHiker(page: Page, hiker: Hiker) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(hiker.email);
  await page.getByLabel("Password").fill(hiker.password);
  const fetched = waitForNotificationList(page);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/booking$/);
  const response = await fetched;
  expect(response.status()).toBe(200);
  return response;
}

async function logOut(page: Page) {
  await page.getByRole("button", { name: "User menu" }).click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Log out?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/$/);
}

// Books tomorrow's seeded 19:00 dinner through the booking page (MH-18)
async function bookTomorrowDinner(page: Page, partySize: number) {
  const day = tomorrowDate();
  await expect(
    page.getByRole("heading", { name: "Book a table" }),
  ).toBeVisible();
  if (Number(day.slice(-2)) === 1) {
    await page.getByRole("button", { name: /next month/i }).click();
  }
  await page.locator(`[data-day="${day}"] button`).click();
  await page
    .getByRole("spinbutton", { name: "Party size" })
    .fill(String(partySize));
  await page.getByRole("button", { name: /19:00/ }).click();
  await page.getByRole("button", { name: "Book", exact: true }).click();

  await expect(
    page.getByRole("heading", { name: "Booking confirmed" }),
  ).toBeVisible();
  await expect(
    page.getByText(`${partySize} ${partySize === 1 ? "person" : "people"}`),
  ).toBeVisible();
  return day;
}

async function logInAsStaff(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(EMPLOYEE.email);
  await page.getByLabel("Password").fill(EMPLOYEE.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/employee$/);
}

async function createSlot(
  api: APIRequestContext,
  day: string,
  from: string,
  to: string,
  tableCode = "T4",
) {
  const tablesRes = await api.get("/api/v1/tables");
  expect(tablesRes.status()).toBe(200);
  const tables = (await tablesRes.json()) as { id: number; code: string }[];
  const table = tables.find((t) => t.code === tableCode);
  expect(table).toBeDefined();

  const res = await api.post("/api/v1/slots", {
    data: { date: day, from, to, tableIds: [table!.id] },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: number }).id;
}

async function createStaffBooking(
  api: APIRequestContext,
  hikerId: number,
  slotId: number,
  partySize: number,
) {
  const res = await api.post("/api/v1/staff/bookings", {
    data: { hikerId, slotId, partySize },
  });
  expect(res.status()).toBe(201);
  const booking = (await res.json()) as {
    reservations: { reservationId: number }[];
  };
  return booking.reservations[0].reservationId;
}

async function editBookingViaApi(
  api: APIRequestContext,
  bookingId: number,
  changes: { partySize?: number; description?: string | null },
) {
  const res = await api.patch(`/api/v1/bookings/${bookingId}`, {
    data: changes,
  });
  expect(res.status()).toBe(200);
}

async function editViaStaffUi(
  page: Page,
  day: string,
  bookingId: number,
  people: string,
) {
  await page.goto(`/employee/reservations?date=${day}`);
  const row = page.getByRole("listitem", {
    name: `Reservation #${bookingId}`,
  });
  await expect(row).toBeVisible();
  await row
    .getByRole("button", { name: `Edit reservation #${bookingId}` })
    .click();

  const form = row.getByRole("group", {
    name: `Edit reservation #${bookingId}`,
  });
  await form.getByLabel("People").fill(people);
  await form.getByRole("button", { name: "Save changes" }).click();

  await expect(form).toHaveCount(0);
  await expect(row).toContainText(`${people} people`);
}

const badgeLabel = (count: number) =>
  `${count} unread notification${count === 1 ? "" : "s"}`;

const unreadBadge = (page: Page, count: number) =>
  page.getByRole("link", { name: badgeLabel(count), exact: true });

const anyUnreadBadge = (page: Page) =>
  page.getByRole("link", { name: /^\d+ unread notifications?$/ });

const toast = (page: Page) => page.getByRole("dialog");

const bookingCard = (page: Page, text: string) =>
  page.locator("main li").filter({ hasText: text });

interface ApiNotification {
  id: number;
  reservationId: number;
  read: boolean;
}

async function listNotifications(api: APIRequestContext) {
  const res = await api.get("/api/v1/reservation-notifications");
  expect(res.status()).toBe(200);
  return (await res.json()) as ApiNotification[];
}

test.describe("MH-14 / MH-245: reservation change notifications", () => {
  test("hiker sees the toast, badge and highlighted change after a staff edit", async ({
    page,
    browser,
    baseURL,
    playwright,
  }) => {
    const hiker = await registerHiker(page.request);
    const staff = await newPage(browser, baseURL);
    let bookingId: number | undefined;
    try {
      // Hiker registers, logs in and books tomorrow's dinner for 2 people
      await logInAsHiker(page, hiker);
      const day = await bookTomorrowDinner(page, 2);

      const mineRes = await page.request.get("/api/v1/bookings/mine");
      expect(mineRes.status()).toBe(200);
      const mine = (await mineRes.json()) as {
        id: number;
        status: string;
      }[];
      const booking = mine.find((b) => b.status === "PLACED");
      expect(booking).toBeDefined();
      bookingId = booking!.id;

      await logOut(page);

      // Employee logs in and changes the party size from 2 to 4
      await logInAsStaff(staff.page);
      await editViaStaffUi(staff.page, day, bookingId, "4");
      // Staff are not the recipient: no toast or badge on the employee page
      await expect(toast(staff.page)).toHaveCount(0);
      await expect(anyUnreadBadge(staff.page)).toHaveCount(0);

      // Hiker logs back in, landing on /booking (a non-bookings page)
      await logInAsHiker(page, hiker);
      const dialog = page.getByRole("dialog", {
        name: "Your reservation was changed",
      });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("party size 2 → 4");
      await expect(unreadBadge(page, 1)).toBeVisible();

      const readResponse = waitForMarkRead(page);
      await dialog.getByRole("button", { name: "View" }).click();
      await expect(page).toHaveURL(/\/my-bookings$/);
      await expect(
        page.getByRole("heading", { name: "My bookings" }),
      ).toBeVisible();
      expect((await readResponse).status()).toBe(200);

      const card = bookingCard(page, "19:00–21:00 · 4 people");
      await expect(card).toBeVisible();
      await expect(card.getByText("Changed", { exact: true })).toBeVisible();
      await expect(card).toContainText("The hut staff changed this booking:");
      const changes = card.locator("ul");
      await expect(
        changes.getByText("Party size:", { exact: true }),
      ).toBeVisible();
      const partyChange = changes
        .locator("li")
        .filter({ hasText: "Party size:" });
      await expect(partyChange.locator("del")).toHaveText("2");
      await expect(partyChange.locator("ins")).toHaveText("4");
      await expect(anyUnreadBadge(page)).toHaveCount(0);

      // Marked read on the backend: survives a reload and no popup comes back
      const reloaded = waitForNotificationList(page);
      await page.reload();
      const reloadedResponse = await reloaded;
      expect(reloadedResponse.status()).toBe(200);
      const reloadedList = (await reloadedResponse.json()) as ApiNotification[];
      expect(reloadedList.some((n) => !n.read)).toBe(false);
      await expect(
        page.getByRole("heading", { name: "My bookings" }),
      ).toBeVisible();
      await expect(anyUnreadBadge(page)).toHaveCount(0);
      await expect(bookingCard(page, "19:00–21:00 · 4 people")).toBeVisible();

      const homeFetched = waitForNotificationList(page);
      await page.goto("/");
      const homeResponse = await homeFetched;
      expect(homeResponse.status()).toBe(200);
      await expect(toast(page)).toHaveCount(0);
      await expect(anyUnreadBadge(page)).toHaveCount(0);
    } finally {
      await staff.context.close();
      // Give the seeded dinner seats back to the following tests
      if (bookingId !== undefined) {
        const hikerApi = await playwright.request.newContext({ baseURL });
        try {
          await apiLogin(hikerApi, hiker);
          const cancelled = await hikerApi.delete(
            `/api/v1/bookings/${bookingId}`,
          );
          expect(cancelled.status()).toBe(200);
        } finally {
          await hikerApi.dispose();
        }
      }
    }
  });

  const dismissals: { name: string; dismiss: (page: Page) => Promise<void> }[] =
    [
      {
        name: "Dismiss",
        dismiss: async (page) => {
          await toast(page).getByRole("button", { name: "Dismiss" }).click();
        },
      },
      {
        name: "the close button",
        dismiss: async (page) => {
          await toast(page)
            .getByRole("button", { name: "Close notifications" })
            .click();
        },
      },
      {
        name: "Escape",
        dismiss: async (page) => {
          await page.keyboard.press("Escape");
        },
      },
    ];

  for (const dismissal of dismissals) {
    test(`dismissing the toast with ${dismissal.name} keeps the notification unread`, async ({
      page,
      request,
    }) => {
      const hiker = await registerHiker(request);
      await apiLogin(request, EMPLOYEE);
      const day = freeDay();
      const slotId = await createSlot(request, day, "12:00", "13:00");
      const bookingId = await createStaffBooking(request, hiker.id, slotId, 2);
      await editBookingViaApi(request, bookingId, { partySize: 4 });

      await logInAsHiker(page, hiker);
      await expect(toast(page)).toBeVisible();
      await expect(toast(page)).toContainText("party size 2 → 4");
      await expect(unreadBadge(page, 1)).toBeVisible();

      await dismissal.dismiss(page);
      await expect(toast(page)).toHaveCount(0);
      await expect(unreadBadge(page, 1)).toBeVisible();

      // SPA navigation keeps the toast dismissed; the notification is unread
      await page.getByRole("link", { name: "Meals", exact: true }).click();
      await expect(page).toHaveURL(/\/meals$/);
      await expect(toast(page)).toHaveCount(0);
      await expect(unreadBadge(page, 1)).toBeVisible();

      // A reload fetches the still unread notification: toast and badge return
      const fetched = waitForNotificationList(page);
      await page.reload();
      const fetchedResponse = await fetched;
      expect(fetchedResponse.status()).toBe(200);
      const fetchedList = (await fetchedResponse.json()) as ApiNotification[];
      expect(fetchedList.filter((n) => !n.read)).toHaveLength(1);
      await expect(toast(page)).toBeVisible();
      await expect(unreadBadge(page, 1)).toBeVisible();

      // Visiting My bookings marks it as read
      const readResponse = waitForMarkRead(page);
      await clickNavMenuItem(page, "User menu", "My bookings");
      await expect(page).toHaveURL(/\/my-bookings$/);
      expect((await readResponse).status()).toBe(200);
      await expect(anyUnreadBadge(page)).toHaveCount(0);

      const reloaded = waitForNotificationList(page);
      await page.reload();
      const reloadedResponse = await reloaded;
      expect(reloadedResponse.status()).toBe(200);
      const reloadedList = (await reloadedResponse.json()) as ApiNotification[];
      expect(reloadedList.some((n) => !n.read)).toBe(false);
      await expect(anyUnreadBadge(page)).toHaveCount(0);
    });
  }

  test("marking read is scoped to the open My bookings tab", async ({
    page,
    request,
  }) => {
    const hiker = await registerHiker(request);
    await apiLogin(request, EMPLOYEE);
    const day = freeDay();
    const slotA = await createSlot(request, day, "18:00", "19:00");
    const slotB = await createSlot(request, day, "20:00", "21:00");
    const bookingA = await createStaffBooking(request, hiker.id, slotA, 2);
    const bookingB = await createStaffBooking(request, hiker.id, slotB, 2);

    // One change on the 18:00 booking, two changes on the 20:00 booking
    await editBookingViaApi(request, bookingA, { partySize: 3 });
    await editBookingViaApi(request, bookingB, {
      partySize: 4,
      description: "Quiet corner",
    });

    await logInAsHiker(page, hiker);
    const dialog = page.getByRole("dialog", {
      name: "2 reservation updates",
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("party size 2 → 3");
    await expect(dialog).toContainText("party size 2 → 4, notes updated");
    await expect(unreadBadge(page, 2)).toBeVisible();

    // The 18:00 slot has started by 18:30, so its booking sits in Past; the
    // 20:00 booking is still in Upcoming. Only the browser clock moves.
    await page.clock.setFixedTime(hutInstant(day, "18:30"));
    const fetched = waitForNotificationList(page);
    const readB = waitForMarkRead(page);
    await page.goto("/my-bookings");
    expect((await fetched).status()).toBe(200);
    expect((await readB).status()).toBe(200);

    const upcomingTab = page.getByRole("tab", { name: /^Upcoming/ });
    const pastTab = page.getByRole("tab", { name: /^Past/ });
    await expect(upcomingTab).toHaveAttribute("aria-selected", "true");

    const cardB = bookingCard(page, "20:00–21:00 · 4 people");
    await expect(cardB).toBeVisible();
    await expect(cardB.getByText("Changed", { exact: true })).toBeVisible();
    await expect(cardB).toContainText("The hut staff changed this booking:");
    const changesB = cardB.locator("ul");
    await expect(
      changesB.getByText("Party size:", { exact: true }),
    ).toBeVisible();
    await expect(changesB.getByText("Notes:", { exact: true })).toBeVisible();
    await expect(changesB.locator("del")).toHaveText(["2", "—"]);
    await expect(changesB.locator("ins")).toHaveText(["4", "Quiet corner"]);

    // Upcoming changes are read, the Past one keeps the tab mark and the badge
    await expect(unreadBadge(page, 1)).toBeVisible();
    await expect(
      page.getByRole("tab", { name: /Past.*changed by the hut staff/ }),
    ).toBeVisible();
    await expect(upcomingTab).not.toContainText("changed by the hut staff");

    const afterUpcoming = await listNotifications(page.request);
    expect(afterUpcoming.find((n) => n.reservationId === bookingB)?.read).toBe(
      true,
    );
    expect(afterUpcoming.find((n) => n.reservationId === bookingA)?.read).toBe(
      false,
    );

    // Switching to Past marks its notification as read too
    const readA = waitForMarkRead(page);
    await pastTab.click();
    expect((await readA).status()).toBe(200);
    await expect(pastTab).toHaveAttribute("aria-selected", "true");
    const cardA = bookingCard(page, "18:00–19:00 · 3 people");
    await expect(cardA).toBeVisible();
    await expect(cardA.getByText("Changed", { exact: true })).toBeVisible();
    await expect(anyUnreadBadge(page)).toHaveCount(0);
    await expect(
      page.getByRole("tab", { name: /changed by the hut staff/ }),
    ).toHaveCount(0);

    const afterPast = await listNotifications(page.request);
    expect(afterPast).toHaveLength(2);
    expect(afterPast.every((n) => n.read)).toBe(true);

    const reloaded = waitForNotificationList(page);
    await page.reload();
    const reloadedResponse = await reloaded;
    expect(reloadedResponse.status()).toBe(200);
    const reloadedList = (await reloadedResponse.json()) as ApiNotification[];
    expect(reloadedList.every((n) => n.read)).toBe(true);
    await expect(anyUnreadBadge(page)).toHaveCount(0);
  });

  test("staff never see notification toast or badge after editing a hiker's reservation", async ({
    browser,
    baseURL,
    playwright,
  }) => {
    const staff = await newPage(browser, baseURL);
    let hikerApi: APIRequestContext | undefined;
    try {
      await logInAsStaff(staff.page);
      const hiker = await registerHiker(staff.page.request);
      const day = freeDay();
      const slotId = await createSlot(
        staff.page.request,
        day,
        "12:00",
        "13:00",
      );
      const bookingId = await createStaffBooking(
        staff.page.request,
        hiker.id,
        slotId,
        2,
      );

      await editViaStaffUi(staff.page, day, bookingId, "4");
      await expect(toast(staff.page)).toHaveCount(0);
      await expect(anyUnreadBadge(staff.page)).toHaveCount(0);

      await staff.page.reload();
      await expect(
        staff.page.getByRole("heading", { name: "Manage reservations" }),
      ).toBeVisible();
      await expect(toast(staff.page)).toHaveCount(0);
      await expect(anyUnreadBadge(staff.page)).toHaveCount(0);

      // The notification exists for the hiker, not for the staff member
      hikerApi = await playwright.request.newContext({ baseURL });
      await apiLogin(hikerApi, hiker);
      const notifications = await listNotifications(hikerApi);
      expect(notifications).toHaveLength(1);
      expect(notifications[0].read).toBe(false);
    } finally {
      await hikerApi?.dispose();
      await staff.context.close();
    }
  });

  test("another hiker does not see or read the first hiker's notification", async ({
    page,
    request,
    playwright,
    baseURL,
  }) => {
    const hiker1 = await registerHiker(request);
    const hiker2 = await registerHiker(request);
    await apiLogin(request, EMPLOYEE);
    const day = freeDay();
    const slotId = await createSlot(request, day, "12:00", "13:00");
    const bookingId = await createStaffBooking(request, hiker1.id, slotId, 2);
    await editBookingViaApi(request, bookingId, { partySize: 4 });

    const loginResponse = await logInAsHiker(page, hiker2);
    expect(await loginResponse.json()).toEqual([]);
    await expect(toast(page)).toHaveCount(0);
    await expect(anyUnreadBadge(page)).toHaveCount(0);

    await clickNavMenuItem(page, "User menu", "My bookings");
    await expect(page).toHaveURL(/\/my-bookings$/);
    await expect(
      page.getByText("You don't have any bookings yet."),
    ).toBeVisible();
    await expect(page.getByText("Changed", { exact: true })).toHaveCount(0);
    await expect(
      page.getByText("The hut staff changed this booking."),
    ).toHaveCount(0);
    await expect(anyUnreadBadge(page)).toHaveCount(0);

    // The first hiker's notification is still unread
    const hiker1Api = await playwright.request.newContext({ baseURL });
    try {
      await apiLogin(hiker1Api, hiker1);
      const unreadRes = await hiker1Api.get(
        "/api/v1/reservation-notifications?unreadOnly=true",
      );
      expect(unreadRes.status()).toBe(200);
      const unread = (await unreadRes.json()) as ApiNotification[];
      expect(unread).toHaveLength(1);
      expect(unread[0].reservationId).toBe(bookingId);
    } finally {
      await hiker1Api.dispose();
    }
  });
});
