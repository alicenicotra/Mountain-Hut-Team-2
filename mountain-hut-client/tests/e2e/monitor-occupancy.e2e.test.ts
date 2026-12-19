import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import {
  bookViaApi,
  createSlotViaApi,
  dayFromToday,
  getSeedTables,
  logInAsEmployee,
  newHikerRequest,
  registerAndLoginHiker,
} from '../utils.ts'

// MH-201: E2E tests for story MH-12 "Monitor occupancy". Every test creates its
// own slot (on a free far away day) and hikers through the API, and only checks
// its own slot on the staff slots page. Tables T3 and T4 come from the seed.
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

const seatsOf = (tables: { seats: number }[]) => tables.reduce((sum, t) => sum + t.seats, 0)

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
    const tables = await getSeedTables(page.request, ['T3', 'T4'])
    await createSlotViaApi(page.request, day, '12:00', '14:00', tables.map((t) => t.id))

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
    const tables = await getSeedTables(page.request, ['T3', 'T4'])
    const slotId = await createSlotViaApi(page.request, day, '12:00', '14:00', tables.map((t) => t.id))

    const hiker = await newHikerRequest(playwright, baseURL)
    hikers.push(hiker)
    await bookViaApi(hiker, slotId, 3)

    await openSlotsPage(page, day)

    await expectOccupancy(page, '12:00–14:00', 3, seatsOf(tables))
  })

  test('a booking split across two tables is counted once', async ({ page, playwright, baseURL }) => {
    const day = await freeFutureDay(page.request)
    const tables = await getSeedTables(page.request, ['T3', 'T4'])
    const slotId = await createSlotViaApi(page.request, day, '12:00', '14:00', tables.map((t) => t.id))

    const hiker = await newHikerRequest(playwright, baseURL)
    hikers.push(hiker)
    // One more than the biggest table: the backend has to split the party
    const party = Math.max(...tables.map((t) => t.seats)) + 1
    const booking = await bookViaApi(hiker, slotId, party)
    expect(booking.reservations).toHaveLength(2)

    await openSlotsPage(page, day)

    // Booked = party size: not counted once per table, and not whole tables
    await expectOccupancy(page, '12:00–14:00', party, seatsOf(tables))
  })

  test('a canceled booking is no longer counted', async ({ page, playwright, baseURL }) => {
    const day = await freeFutureDay(page.request)
    const tables = await getSeedTables(page.request, ['T3', 'T4'])
    const total = seatsOf(tables)
    const slotId = await createSlotViaApi(page.request, day, '12:00', '14:00', tables.map((t) => t.id))

    const first = await newHikerRequest(playwright, baseURL)
    const second = await newHikerRequest(playwright, baseURL)
    hikers.push(first, second)
    const canceled = await bookViaApi(first, slotId, 3)
    await bookViaApi(second, slotId, 2)

    await openSlotsPage(page, day)
    await expectOccupancy(page, '12:00–14:00', 5, total)

    const res = await first.delete(`/api/v1/bookings/${canceled.reservations[0].reservationId}`)
    expect(res.status()).toBe(200)

    await openSlotsPage(page, day)
    await expectOccupancy(page, '12:00–14:00', 2, total)
  })

  test('a full slot shows all seats booked and 0 available', async ({ page, playwright, baseURL }) => {
    const day = await freeFutureDay(page.request)
    const [table] = await getSeedTables(page.request, ['T3'])
    const slotId = await createSlotViaApi(page.request, day, '12:00', '14:00', [table.id])

    const hiker = await newHikerRequest(playwright, baseURL)
    hikers.push(hiker)
    await bookViaApi(hiker, slotId, table.seats)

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
    const tables = await getSeedTables(page.request, ['T3'])
    await createSlotViaApi(page.request, day, '12:00', '14:00', [])
    const dinnerId = await createSlotViaApi(page.request, day, '19:00', '21:00', tables.map((t) => t.id))

    const hiker = await newHikerRequest(playwright, baseURL)
    hikers.push(hiker)
    await bookViaApi(hiker, dinnerId, 2)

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
    await registerAndLoginHiker(page)
    await expect(page).toHaveURL(/\/booking/)
    await expect(page.getByRole('link', { name: 'Manage slots' })).toHaveCount(0)

    await page.goto('/employee/slots')

    await expect(page).not.toHaveURL(/\/employee\/slots/)
    await expect(page.getByRole('heading', { name: 'Slots and tables' })).toHaveCount(0)
  })
})
