import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from '@playwright/test'
import { uniquePhone } from '../utils.ts'

// MH-201: E2E tests for story MH-12 "Monitor occupancy". Every test creates its
// own slot (on a free far away day) and hikers through the API, and only checks
// its own slot on the staff slots page. Tables T3 and T4 come from the seed.

// From the backend seed, see the server README
const EMPLOYEE = { email: 'test.employee@example.com', password: 'Password123!' }
const PASSWORD = 'Password123!'

interface Booking {
  reservations: { reservationId: number; tableId: number; seats: number }[]
}

// "YYYY-MM-DD" in local time, days away from today
function dayFromToday(offset: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

// A far away day without slots, so the booking deadline (2 hours before) never
// matters and the test does not meet slots of other tests or of the seed
async function freeFutureDay(request: APIRequestContext): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const day = dayFromToday(365 + Math.floor(Math.random() * 3000))
    const res = await request.get(`/api/v1/slots?from=${day}&to=${day}`)
    expect(res.status()).toBe(200)
    if ((await res.json()).length === 0) return day
  }
  throw new Error('No free day found')
}

async function logIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
}

// After this, page.request is logged in as the employee too (same cookies)
async function logInAsEmployee(page: Page) {
  await page.goto('/login')
  await logIn(page, EMPLOYEE.email, EMPLOYEE.password)
  // MH-173: staff land on the dashboard
  await expect(page).toHaveURL(/\/employee$/)
}

interface Table {
  id: number
  code: string
  seats: number
}

// Seed tables, looked up by code. Tables cannot be deleted, so creating new
// ones would leave them on the Manage slots page after every run. The expected
// numbers are computed from their real seats, not hard-coded.
async function seedTables(request: APIRequestContext, codes: string[]): Promise<Table[]> {
  const res = await request.get('/api/v1/tables')
  expect(res.status()).toBe(200)
  const all: Table[] = await res.json()
  return codes.map((code) => {
    const table = all.find((t) => t.code === code)
    expect(table, `Seed table ${code} must exist`).toBeDefined()
    return table!
  })
}

const seatsOf = (tables: Table[]) => tables.reduce((sum, t) => sum + t.seats, 0)

async function createSlot(
  request: APIRequestContext,
  day: string,
  from: string,
  to: string,
  tableIds: number[],
): Promise<number> {
  const res = await request.post('/api/v1/slots', { data: { date: day, from, to, tableIds } })
  expect(res.status()).toBe(201)
  return (await res.json()).id
}

// A new hiker with its own API session, so several hikers can book side by side
// while the page stays logged in as the employee
async function newHiker(playwright: PlaywrightWorkerArgs['playwright'], baseURL: string | undefined) {
  const request = await playwright.request.newContext({ baseURL })
  const email = `e2e.occupancy.${randomUUID()}@example.com`
  const registered = await request.post('/api/v1/auth/register', {
    data: { email, password: PASSWORD, name: 'E2E', surname: 'Occupancy', phoneNumber: uniquePhone() },
  })
  expect(registered.status()).toBe(201)
  const login = await request.post('/api/v1/auth/login', { data: { email, password: PASSWORD } })
  expect(login.status()).toBe(200)
  return request
}

async function book(hiker: APIRequestContext, slotId: number, partySize: number): Promise<Booking> {
  const res = await hiker.post('/api/v1/bookings', { data: { slotId, partySize } })
  expect(res.status()).toBe(201)
  return res.json()
}

const slotsOfTheDay = (page: Page) =>
  page.locator('section', { has: page.getByRole('heading', { name: 'Slots of the day' }) })

// The card of one slot; the table chips inside it are list items too, but they
// do not contain the time
const slotCard = (page: Page, time: string) =>
  slotsOfTheDay(page).getByRole('listitem').filter({ hasText: time })

async function openSlotsPage(page: Page, day: string) {
  await page.goto('/employee/slots')
  await page.getByLabel('Day', { exact: true }).fill(day)
  await expect(slotsOfTheDay(page).getByText('Loading…')).toHaveCount(0)
}

async function expectOccupancy(page: Page, time: string, booked: number, total: number) {
  const card = slotCard(page, time)
  await expect(card.getByRole('meter', { name: `${booked} of ${total} seats booked` })).toBeVisible()
  await expect(card.getByText(`${booked} booked`, { exact: true })).toBeVisible()
  await expect(card.getByText(`${total - booked} available`, { exact: true })).toBeVisible()
}

test.describe('MH-12: staff see how full each slot is', () => {
  const hikers: APIRequestContext[] = []

  test.beforeEach(async ({ page }) => {
    await logInAsEmployee(page)
  })

  test.afterEach(async () => {
    await Promise.all(hikers.splice(0).map((hiker) => hiker.dispose()))
  })

  test('a new slot without bookings shows 0 booked and all seats available', async ({ page }) => {
    const day = await freeFutureDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    await createSlot(page.request, day, '12:00', '14:00', tables.map((t) => t.id))

    await openSlotsPage(page, day)

    await expectOccupancy(page, '12:00–14:00', 0, seatsOf(tables))
    const card = slotCard(page, '12:00–14:00')
    for (const table of tables) {
      await expect(
        card.getByRole('listitem', { name: `${table.code}: 0 of ${table.seats} seats booked` }),
      ).toBeVisible()
    }
  })

  test('a hiker booking for 3 shows 3 booked and the rest available', async ({ page, playwright, baseURL }) => {
    const day = await freeFutureDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const slotId = await createSlot(page.request, day, '12:00', '14:00', tables.map((t) => t.id))

    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    await book(hiker, slotId, 3)

    await openSlotsPage(page, day)

    await expectOccupancy(page, '12:00–14:00', 3, seatsOf(tables))
  })

  test('a booking split across two tables is counted once', async ({ page, playwright, baseURL }) => {
    const day = await freeFutureDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const slotId = await createSlot(page.request, day, '12:00', '14:00', tables.map((t) => t.id))

    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    // One more than the biggest table: the backend has to split the party
    const party = Math.max(...tables.map((t) => t.seats)) + 1
    const booking = await book(hiker, slotId, party)
    expect(booking.reservations).toHaveLength(2)

    await openSlotsPage(page, day)

    // Booked = party size: not counted once per table, and not whole tables
    await expectOccupancy(page, '12:00–14:00', party, seatsOf(tables))
  })

  test('a canceled booking is no longer counted', async ({ page, playwright, baseURL }) => {
    const day = await freeFutureDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const total = seatsOf(tables)
    const slotId = await createSlot(page.request, day, '12:00', '14:00', tables.map((t) => t.id))

    const first = await newHiker(playwright, baseURL)
    const second = await newHiker(playwright, baseURL)
    hikers.push(first, second)
    const canceled = await book(first, slotId, 3)
    await book(second, slotId, 2)

    await openSlotsPage(page, day)
    await expectOccupancy(page, '12:00–14:00', 5, total)

    const res = await first.delete(`/api/v1/bookings/${canceled.reservations[0].reservationId}`)
    expect(res.status()).toBe(200)

    await openSlotsPage(page, day)
    await expectOccupancy(page, '12:00–14:00', 2, total)
  })

  test('a full slot shows all seats booked and 0 available', async ({ page, playwright, baseURL }) => {
    const day = await freeFutureDay(page.request)
    const [table] = await seedTables(page.request, ['T3'])
    const slotId = await createSlot(page.request, day, '12:00', '14:00', [table.id])

    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    await book(hiker, slotId, table.seats)

    await openSlotsPage(page, day)

    await expectOccupancy(page, '12:00–14:00', table.seats, table.seats)
    await expect(
      slotCard(page, '12:00–14:00').getByRole('listitem', {
        name: `${table.code}: ${table.seats} of ${table.seats} seats booked`,
      }),
    ).toBeVisible()
  })

  test('a slot without tables does not break the page', async ({ page, playwright, baseURL }) => {
    const day = await freeFutureDay(page.request)
    const tables = await seedTables(page.request, ['T3'])
    await createSlot(page.request, day, '12:00', '14:00', [])
    const dinnerId = await createSlot(page.request, day, '19:00', '21:00', tables.map((t) => t.id))

    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    await book(hiker, dinnerId, 2)

    await openSlotsPage(page, day)

    const empty = slotCard(page, '12:00–14:00')
    await expect(empty.getByText('0 seats', { exact: true })).toBeVisible()
    await expect(empty.getByRole('img', { name: 'No seats' })).toBeVisible()
    await expect(empty.getByRole('meter')).toHaveCount(0)

    // The other slot of the same day still shows its occupancy
    await expectOccupancy(page, '19:00–21:00', 2, seatsOf(tables))
  })
})

test.describe('MH-12: only staff can open the slots page', () => {
  test('a guest is sent to the login', async ({ page }) => {
    await page.goto('/employee/slots')

    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { name: 'Slots and tables' })).toHaveCount(0)
  })

  test('a hiker does not see the link and cannot open the page', async ({ page }) => {
    const email = `e2e.occupancy.${randomUUID()}@example.com`
    const res = await page.request.post('/api/v1/auth/register', {
      data: { email, password: PASSWORD, name: 'E2E', surname: 'Hiker', phoneNumber: uniquePhone() },
    })
    expect(res.status()).toBe(201)

    await page.goto('/login')
    await logIn(page, email, PASSWORD)
    await expect(page).toHaveURL(/\/booking/)
    await expect(page.getByRole('link', { name: 'Manage slots' })).toHaveCount(0)

    await page.goto('/employee/slots')

    await expect(page).not.toHaveURL(/\/employee\/slots/)
    await expect(page.getByRole('heading', { name: 'Slots and tables' })).toHaveCount(0)
  })
})
