import { randomInt, randomUUID } from "node:crypto";
import {
  expect,
  type APIRequestContext,
  type Page,
  type PlaywrightWorkerArgs,
} from "@playwright/test";

//
// SHARED VARIABLES
//
export const API = '/api/v1'

export const HUT_TIME_ZONE = "Europe/Rome";
export const WARDEN = { email: "warden@example.com", password: "warden" };

export const PASSWORD = "Password123!";
export const EMPLOYEE = {
  email: "test.employee@example.com",
  password: PASSWORD,
};

export const SECOND = 1000;
export const HOUR = 60 * 60 * SECOND;
export const DAY = 24 * HOUR

//
// TYPES
//
export interface Credentials {
  email: string;
  password: string;
}

export interface Hiker extends Credentials {
  id: number;
  name: string;
  surname: string;
  phone: string;
}

export type HikerOptions = Partial<
  Pick<Hiker, "name" | "surname" | "email" | "password" | "phone">
>;

export interface Table {
  id: number;
  code: string;
  seats: number;
}

export interface Booking {
  reservations: { reservationId: number; tableId: number; seats: number }[];
}

//
// FORMATTING
//

let counter = 0;

/**
 * @returns a unique phone number.
 */
export function uniquePhone(): string {
  counter += 1;
  const digits = `${Date.now() % 1_000_000}${counter}`
    .padStart(8, "0")
    .slice(-8);
  return `+3933${digits}`;
}

/**
 * @returns a unique name.
 */
export function unique(name: string): string {
  return `${name} ${randomUUID().slice(0, 8)}`;
}

/**
 * @returns "YYYY-MM-DD" in the hut time zone
 */
export function hutDate(): string {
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

/**
 * @returns a "YYYY-MM-DD" date in local time
 */
export function toDateString(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/**
 * Date-only arithmetic, independent of DST.
 */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * @returns "YYYY-MM-DD" in local time, days away from today
 */
export function dayFromToday(offset: number): string {
  return addDays(toDateString(new Date()), offset);
}

export function tomorrowDate(): string {
  return dayFromToday(1);
}

/**
 * A far away day, different for each test, so runs do not clash with each
 * other or with the seed.
 */
export function farFutureDay(minOffset = 365, span = 30000): string {
  const randomOffset = span > 0 ? randomInt(span) : 0;
  return addDays(hutDate(), minOffset + randomOffset);
}

/**
 * The instant of a day and time of the hut, also when tests run in UTC.
 */
export function hutInstant(date: string, time: string): Date {
  const asUtc = new Date(`${date}T${time}:00Z`);
  const inHut = new Date(
    asUtc.toLocaleString("en-US", { timeZone: HUT_TIME_ZONE }),
  );
  const inUtc = new Date(asUtc.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(asUtc.getTime() - (inHut.getTime() - inUtc.getTime()));
}

//
// AUTH
//
export async function registerHiker(
  request: APIRequestContext,
  overrides: HikerOptions = {},
): Promise<Hiker> {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const hiker = {
    name: overrides.name ?? `E2E${suffix}`,
    surname: overrides.surname ?? `Hiker${suffix}`,
    email: overrides.email ?? `e2e.hiker.${suffix}@example.com`,
    password: overrides.password ?? PASSWORD,
    phone: overrides.phone ?? uniquePhone(),
  };
  const res = await request.post(`${API}/auth/register`, {
    data: {
      email: hiker.email,
      password: hiker.password,
      name: hiker.name,
      surname: hiker.surname,
      phoneNumber: hiker.phone,
    },
  });
  expect(res.status()).toBe(201);
  const created = (await res.json()) as { id: number };
  return { ...hiker, id: created.id };
}

export async function apiLogIn(request: APIRequestContext, user: Credentials) {
  const res = await request.post(`${API}/auth/login`, { data: user });
  expect(res.status()).toBe(200);
  return res;
}

export async function fillLoginForm(
  page: Page,
  email: string,
  password: string,
) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
}

export async function logIn(
  page: Page,
  email: string,
  password: string,
  options: { navigate?: boolean } = {},
) {
  if (options.navigate ?? true) {
    await page.goto("/login");
  }
  await fillLoginForm(page, email, password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

export async function logInAsEmployee(page: Page) {
  await logIn(page, EMPLOYEE.email, EMPLOYEE.password);
  await expect(page).toHaveURL(/\/employee$/);
}

export async function registerAndLoginHiker(
  page: Page,
  overrides: HikerOptions = {},
): Promise<Hiker> {
  const hiker = await registerHiker(page.request, overrides);
  await logIn(page, hiker.email, hiker.password);
  await expect(page).toHaveURL(/\/booking$/);
  await expect(
    page.getByRole("heading", { name: "Book a table" }),
  ).toBeVisible();
  return hiker;
}

// A new hiker with its own API session, so several hikers can book side by
// side while the page stays logged in as someone else.
export async function newHikerRequest(
  playwright: PlaywrightWorkerArgs["playwright"],
  baseURL: string | undefined,
  overrides: HikerOptions = {},
): Promise<APIRequestContext> {
  const request = await playwright.request.newContext({ baseURL });
  const hiker = await registerHiker(request, overrides);
  await apiLogIn(request, hiker);
  return request;
}

//
// API SEEDING
//
export async function getSeedTables(
  request: APIRequestContext,
  codes: string[],
): Promise<Table[]> {
  const res = await request.get(`${API}/tables`);
  expect(res.status()).toBe(200);
  const all = (await res.json()) as Table[];
  return codes.map((code) => {
    const table = all.find((t) => t.code === code);
    expect(table, `Seed table ${code} must exist`).toBeDefined();
    return table!;
  });
}

export async function createSlotViaApi(
  request: APIRequestContext,
  day: string,
  from: string,
  to: string,
  tableIds: number[],
): Promise<number> {
  const res = await request.post(`${API}/slots`, {
    data: { date: day, from, to, tableIds },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: number }).id;
}

export async function createSlotForTables(
  request: APIRequestContext,
  day: string,
  from: string,
  to: string,
  tableCodes: string[],
): Promise<number> {
  const tables = await getSeedTables(request, tableCodes);
  return createSlotViaApi(
    request,
    day,
    from,
    to,
    tables.map((table) => table.id),
  );
}

export async function bookViaApi(
  request: APIRequestContext,
  slotId: number,
  partySize: number,
): Promise<Booking> {
  const res = await request.post(`${API}/bookings`, {
    data: { slotId, partySize },
  });
  expect(res.status()).toBe(201);
  return (await res.json()) as Booking;
}

//
// SHARED UI FLOWS
//
export async function bookTable(
  page: Page,
  options: { date: Date; slot: RegExp; partySize: number },
) {
  const { date, slot, partySize } = options;
  const today = new Date();
  if (
    date.getMonth() !== today.getMonth() ||
    date.getFullYear() !== today.getFullYear()
  ) {
    await page.getByRole("button", { name: /next month/i }).click();
  }
  await page.locator(`[data-day="${toDateString(date)}"] button`).click();
  await page
    .getByRole("spinbutton", { name: "Party size" })
    .fill(String(partySize));
  await page.getByRole("button", { name: slot }).click();
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Booking confirmed" }),
  ).toBeVisible();
}

export const slotsOfTheDay = (page: Page) =>
  page.locator("section", {
    has: page.getByRole("heading", { name: "Slots of the day" }),
  });

export const tableTile = (page: Page, code: string) =>
  page.getByRole("button", { name: new RegExp(`^${code} `) });

export async function chooseSlotsDay(page: Page, day: string) {
  const field = page.getByLabel("Day", { exact: true });
  await field.fill(day);
  await expect(field).toHaveValue(day);
  await expect(slotsOfTheDay(page).getByText("Loading…")).toHaveCount(0);
}

export async function fillSlotTimes(page: Page, from: string, to: string) {
  await page.getByLabel("Start").fill(from);
  await page.getByLabel("End").fill(to);
  await page.getByLabel("End").blur();
}
