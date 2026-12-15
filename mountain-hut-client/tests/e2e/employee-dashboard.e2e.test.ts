import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from '@playwright/test'
import { uniquePhone } from './test-data.ts'

// E2E tests for the staff dashboard (MH-173, story MH-12): the month and week
// calendar with booked and free seats. Every test creates its own slots on a
// free day a few months ahead (the dashboard has no date picker, so the test
// clicks "Next month" to get there) and only checks that day.
// Tables T3 and T4 come from the seed.

// From the backend seed, see the server README
const EMPLOYEE = { email: 'test.employee@example.com', password: 'Password123!' }
const PASSWORD = 'Password123!'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

interface Booking {
  reservations: { reservationId: number; tableId: number; seats: number }[]
}

interface Table {
  id: number
  code: string
  seats: number
}

interface TestDay {
  date: string // "YYYY-MM-DD"
  monthsAhead: number // how many times to click "Next month" from today
}

const pad = (n: number) => String(n).padStart(2, '0')
const toDateString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function parseDate(date: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day)
}

// A day without any slot, 3 to 8 months from now: far enough from the seed and
// the booking deadline, near enough to reach with the month arrows
async function freeDay(request: APIRequestContext): Promise<TestDay> {
  const now = new Date()
  for (let attempt = 0; attempt < 20; attempt++) {
    const monthsAhead = 3 + Math.floor(Math.random() * 6)
    const date = toDateString(new Date(now.getFullYear(), now.getMonth() + monthsAhead, 1 + Math.floor(Math.random() * 28)))
    const res = await request.get(`/api/v1/slots?from=${date}&to=${date}`)
    expect(res.status()).toBe(200)
    if ((await res.json()).length === 0) return { date, monthsAhead }
  }
  throw new Error('No free day found')
}

// "March 2027", the heading of the month calendar
function monthTitle(date: string): string {
  const d = parseDate(date)
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

// Start of the accessible name of a calendar day, "Tuesday 16 March 2027: ...".
// Browsers may put a comma after the weekday.
function dayName(date: string): RegExp {
  const d = parseDate(date)
  return new RegExp(`^${WEEKDAYS[d.getDay()]},? ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}:`)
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
  await expect(page).toHaveURL(/\/employee$/)
}

// Seed tables, looked up by code (tables cannot be deleted, so the tests do not create any)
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

// A new hiker with its own API session, so the page stays logged in as the employee
async function newHiker(playwright: PlaywrightWorkerArgs['playwright'], baseURL: string | undefined) {
  const request = await playwright.request.newContext({ baseURL })
  const email = `e2e.dashboard.${randomUUID()}@example.com`
  const registered = await request.post('/api/v1/auth/register', {
    data: { email, password: PASSWORD, name: 'E2E', surname: 'Dashboard', phoneNumber: uniquePhone() },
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

function addDays(date: string, days: number): string {
  const d = parseDate(date)
  d.setDate(d.getDate() + days)
  return toDateString(d)
}

// Weeks start on Monday
const mondayOf = (date: string) => addDays(date, -((parseDate(date).getDay() + 6) % 7))

// Every day the month calendar of `date` shows: from the Monday before the 1st
// to the Sunday after the last day of the month
function monthGridDays(date: string): string[] {
  const d = parseDate(date)
  const first = toDateString(new Date(d.getFullYear(), d.getMonth(), 1))
  const last = toDateString(new Date(d.getFullYear(), d.getMonth() + 1, 0))
  const days: string[] = []
  for (let day = mondayOf(first); day <= addDays(mondayOf(last), 6); day = addDays(day, 1)) days.push(day)
  return days
}

const weekDays = (date: string) => Array.from({ length: 7 }, (_, i) => addDays(mondayOf(date), i))

const dayButton = (page: Page, date: string) => page.getByRole('button', { name: dayName(date) })

// Every day of the calendar, in order: their names start with "<weekday> <day> <month> <year>:"
const calendarDays = (page: Page) => page.getByRole('button', { name: /^\w+,? \d{1,2} \w+ \d{4}:/ })

async function expectCalendarDays(page: Page, dates: string[]) {
  await expect(calendarDays(page)).toHaveCount(dates.length)
  for (const [i, date] of dates.entries()) {
    await expect(calendarDays(page).nth(i)).toHaveAccessibleName(dayName(date))
  }
}
const dayDetails = (page: Page) => page.getByRole('region', { name: 'Selected day' })
const slotCard = (page: Page, time: string) =>
  dayDetails(page).getByRole('list', { name: 'Slots of the day' }).getByRole('listitem').filter({ hasText: time })

// Opens the dashboard on the month of `day` and selects the day
async function openDay(page: Page, day: TestDay) {
  await page.goto('/employee')
  for (let i = 0; i < day.monthsAhead; i++) {
    await page.getByRole('button', { name: 'Next month' }).click()
  }
  await expect(page.getByRole('heading', { name: monthTitle(day.date), exact: true })).toBeVisible()
  await dayButton(page, day.date).click()
  await expect(dayButton(page, day.date)).toHaveAttribute('aria-pressed', 'true')
  await expect(dayDetails(page).getByText('Loading…')).toHaveCount(0)
}

// "This month: 12 of 40 seats booked" above the calendar
async function periodSeats(page: Page, unit: 'month' | 'week'): Promise<{ booked: number; total: number }> {
  const summary = page.getByText(new RegExp(`^This ${unit}: \\d+ of \\d+ seats booked$`))
  await expect(summary).toBeVisible()
  const [, booked, total] = (await summary.textContent())!.match(/(\d+) of (\d+)/)!
  return { booked: Number(booked), total: Number(total) }
}

test.describe('Staff dashboard: occupancy calendar', () => {
  const hikers: APIRequestContext[] = []

  test.beforeEach(async ({ page }) => {
    await logInAsEmployee(page)
  })

  test.afterEach(async () => {
    await Promise.all(hikers.splice(0).map((hiker) => hiker.dispose()))
  })

  test('staff land on the dashboard and the shortcuts open the staff pages', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()

    const shortcuts = page.getByRole('navigation', { name: 'Shortcuts' })
    await shortcuts.getByRole('link', { name: /Manage slots/ }).click()
    await expect(page).toHaveURL(/\/employee\/slots$/)

    await page.goto('/employee')
    await shortcuts.getByRole('link', { name: /Manage menus/ }).click()
    await expect(page).toHaveURL(/\/employee\/menus$/)

    await page.goto('/employee')
    await shortcuts.getByRole('link', { name: /Manage reservations/ }).click()
    // MH-249: on the day picked in the calendar, today at first
    await expect(page).toHaveURL(/\/employee\/reservations\?date=\d{4}-\d{2}-\d{2}$/)
  })

  test('a day without slots says so and links to Manage slots on that day', async ({ page }) => {
    const day = await freeDay(page.request)

    await openDay(page, day)

    await expect(dayButton(page, day.date)).toHaveAccessibleName(/: No slots$/)
    await expect(dayDetails(page).getByText('No slots on this day')).toBeVisible()
    await dayDetails(page).getByRole('link', { name: 'Create a new slot for this day' }).click()
    await expect(page).toHaveURL(new RegExp(`/employee/slots\\?date=${day.date}$`))
    await expect(page.getByLabel('Day', { exact: true })).toHaveValue(day.date)
  })

  // MH-274
  test('a day with slots also links to Manage slots on that day', async ({ page }) => {
    const day = await freeDay(page.request)
    const tables = await seedTables(page.request, ['T3'])
    await createSlot(page.request, day.date, '12:00', '14:00', tables.map((t) => t.id))

    await openDay(page, day)

    await dayDetails(page).getByRole('link', { name: 'Create a new slot for this day' }).click()
    await expect(page).toHaveURL(new RegExp(`/employee/slots\\?date=${day.date}$`))
    await expect(page.getByLabel('Day', { exact: true })).toHaveValue(day.date)
  })

  test('a slot without bookings shows all seats free', async ({ page }) => {
    const day = await freeDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const total = seatsOf(tables)
    await createSlot(page.request, day.date, '12:00', '14:00', tables.map((t) => t.id))

    await openDay(page, day)

    await expect(dayButton(page, day.date)).toHaveAccessibleName(
      new RegExp(`: No bookings yet, 1 slot, 0 of ${total} seats booked$`),
    )
    const card = slotCard(page, '12:00–14:00')
    await expect(card.getByText(`${total} seats`, { exact: true })).toBeVisible()
    await expect(card.getByText('0 booked', { exact: true })).toBeVisible()
    await expect(card.getByText(`${total} available`, { exact: true })).toBeVisible()
    for (const table of tables) {
      await expect(card.getByText(`${table.code} · 0/${table.seats} booked`)).toBeVisible()
    }
  })

  test('bookings show up per slot, per table and per day', async ({ page, playwright, baseURL }) => {
    const day = await freeDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const total = seatsOf(tables)
    const lunchId = await createSlot(page.request, day.date, '12:00', '14:00', tables.map((t) => t.id))
    await createSlot(page.request, day.date, '19:00', '21:00', tables.map((t) => t.id))

    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    const booking = await book(hiker, lunchId, 3)

    await openDay(page, day)

    // The day: both slots together
    await expect(dayButton(page, day.date)).toHaveAccessibleName(
      new RegExp(`: Partly booked, 2 slots, 3 of ${2 * total} seats booked$`),
    )
    // What the cell shows on screen
    await expect(dayButton(page, day.date).getByText(`2 slots · 3/${2 * total}`)).toBeVisible()
    await expect(dayButton(page, day.date).getByRole('meter', { name: `3 of ${2 * total} seats booked` })).toBeVisible()
    await expect(dayDetails(page).getByText('Partly booked', { exact: true })).toBeVisible()
    await expect(dayDetails(page).getByText(`3 of ${2 * total} seats booked in 2 slots`)).toBeVisible()

    // The booked slot, and the table the party got
    const lunch = slotCard(page, '12:00–14:00')
    await expect(lunch.getByRole('meter', { name: `3 of ${total} seats booked` })).toBeVisible()
    await expect(lunch.getByText('3 booked', { exact: true })).toBeVisible()
    await expect(lunch.getByText(`${total - 3} available`, { exact: true })).toBeVisible()
    const bookedTable = tables.find((t) => t.id === booking.reservations[0].tableId)!
    await expect(lunch.getByText(`${bookedTable.code} · 3/${bookedTable.seats} booked`)).toBeVisible()

    // The other slot of the day is still empty
    const dinner = slotCard(page, '19:00–21:00')
    await expect(dinner.getByRole('meter', { name: `0 of ${total} seats booked` })).toBeVisible()
  })

  test('a full slot makes the day full', async ({ page, playwright, baseURL }) => {
    const day = await freeDay(page.request)
    const [table] = await seedTables(page.request, ['T3'])
    const slotId = await createSlot(page.request, day.date, '12:00', '14:00', [table.id])

    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    await book(hiker, slotId, table.seats)

    await openDay(page, day)

    await expect(dayButton(page, day.date)).toHaveAccessibleName(
      new RegExp(`: Full, 1 slot, ${table.seats} of ${table.seats} seats booked$`),
    )
    await expect(dayButton(page, day.date).getByText(`1 slot · ${table.seats}/${table.seats}`)).toBeVisible()
    const card = slotCard(page, '12:00–14:00')
    await expect(card.getByText('0 available', { exact: true })).toBeVisible()
    await expect(card.getByText(`${table.code} · ${table.seats}/${table.seats} booked`)).toBeVisible()
  })

  test('a canceled booking is no longer counted', async ({ page, playwright, baseURL }) => {
    const day = await freeDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const total = seatsOf(tables)
    const slotId = await createSlot(page.request, day.date, '12:00', '14:00', tables.map((t) => t.id))

    const first = await newHiker(playwright, baseURL)
    const second = await newHiker(playwright, baseURL)
    hikers.push(first, second)
    const canceled = await book(first, slotId, 3)
    await book(second, slotId, 2)

    await openDay(page, day)
    await expect(slotCard(page, '12:00–14:00').getByRole('meter', { name: `5 of ${total} seats booked` })).toBeVisible()

    const res = await first.delete(`/api/v1/bookings/${canceled.reservations[0].reservationId}`)
    expect(res.status()).toBe(200)

    await openDay(page, day)
    await expect(slotCard(page, '12:00–14:00').getByRole('meter', { name: `2 of ${total} seats booked` })).toBeVisible()
  })

  test('the month total grows by the party size of a new booking', async ({ page, playwright, baseURL }) => {
    const day = await freeDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const slotId = await createSlot(page.request, day.date, '12:00', '14:00', tables.map((t) => t.id))

    await openDay(page, day)
    const before = await periodSeats(page, 'month')

    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    await book(hiker, slotId, 3)

    await openDay(page, day)
    const after = await periodSeats(page, 'month')
    expect(after).toEqual({ booked: before.booked + 3, total: before.total })
  })

  test('the week view shows every slot of the day with its booked seats', async ({ page, playwright, baseURL }) => {
    const day = await freeDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const total = seatsOf(tables)
    const lunchId = await createSlot(page.request, day.date, '12:00', '14:00', tables.map((t) => t.id))
    await createSlot(page.request, day.date, '19:00', '21:00', tables.map((t) => t.id))

    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    await book(hiker, lunchId, 2)

    await openDay(page, day)
    await page.getByRole('button', { name: 'Week', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute('aria-pressed', 'true')

    // The week of the selected day, Monday to Sunday, with the selected day still selected
    await expectCalendarDays(page, weekDays(day.date))
    const cell = dayButton(page, day.date)
    await expect(cell).toHaveAttribute('aria-pressed', 'true')
    await expect(cell.getByText('12:00–14:00')).toBeVisible()
    await expect(cell.getByText(`2/${total} booked`)).toBeVisible()
    await expect(cell.getByText('19:00–21:00')).toBeVisible()
    await expect(cell.getByText(`0/${total} booked`)).toBeVisible()
    await periodSeats(page, 'week')

    // Next week: the following Monday to Sunday, without the day; back again: the same week
    await page.getByRole('button', { name: 'Next week' }).click()
    await expectCalendarDays(page, weekDays(addDays(day.date, 7)))
    await expect(cell).toHaveCount(0)
    await page.getByRole('button', { name: 'Previous week' }).click()
    await expectCalendarDays(page, weekDays(day.date))
    await expect(cell).toHaveAttribute('aria-pressed', 'true')

    // Back to the month view: the whole month of the day
    await page.getByRole('button', { name: 'Month', exact: true }).click()
    await expectCalendarDays(page, monthGridDays(day.date))
  })

  test('the month arrows and Today show the right days', async ({ page }) => {
    const today = toDateString(new Date())
    const now = new Date()
    const next = toDateString(new Date(now.getFullYear(), now.getMonth() + 1, 1))
    const previous = toDateString(new Date(now.getFullYear(), now.getMonth() - 1, 1))

    await expect(page.getByRole('heading', { name: monthTitle(today), exact: true })).toBeVisible()
    await expectCalendarDays(page, monthGridDays(today))
    await expect(dayButton(page, today)).toHaveAttribute('aria-pressed', 'true')

    await page.getByRole('button', { name: 'Next month' }).click()
    await expect(page.getByRole('heading', { name: monthTitle(next), exact: true })).toBeVisible()
    await expectCalendarDays(page, monthGridDays(next))
    // A new month selects its 1st
    await expect(dayButton(page, next)).toHaveAttribute('aria-pressed', 'true')

    await page.getByRole('button', { name: 'Previous month' }).click()
    await page.getByRole('button', { name: 'Previous month' }).click()
    await expect(page.getByRole('heading', { name: monthTitle(previous), exact: true })).toBeVisible()
    await expectCalendarDays(page, monthGridDays(previous))

    await page.getByRole('button', { name: 'Today' }).click()
    await expect(page.getByRole('heading', { name: monthTitle(today), exact: true })).toBeVisible()
    await expectCalendarDays(page, monthGridDays(today))
    await expect(dayButton(page, today)).toHaveAttribute('aria-pressed', 'true')
  })

  test('Refresh shows a new booking without reloading the page', async ({ page, playwright, baseURL }) => {
    const day = await freeDay(page.request)
    const tables = await seedTables(page.request, ['T3', 'T4'])
    const total = seatsOf(tables)
    const slotId = await createSlot(page.request, day.date, '12:00', '14:00', tables.map((t) => t.id))

    await openDay(page, day)
    await expect(slotCard(page, '12:00–14:00').getByRole('meter', { name: `0 of ${total} seats booked` })).toBeVisible()
    const before = await periodSeats(page, 'month')

    // Survives only if the page is not reloaded
    await page.evaluate(() => ((globalThis as unknown as { e2eMarker: string }).e2eMarker = 'still here'))

    // A hiker books while the dashboard is open
    const hiker = await newHiker(playwright, baseURL)
    hikers.push(hiker)
    const booking = await book(hiker, slotId, 3)

    // Nothing changes until Refresh
    await expect(slotCard(page, '12:00–14:00').getByRole('meter', { name: `0 of ${total} seats booked` })).toBeVisible()

    const refresh = page.getByRole('button', { name: 'Refresh occupancy' })
    await refresh.click()

    // The new booking everywhere: the day, the slot, the table and the month
    await expect(dayButton(page, day.date)).toHaveAccessibleName(
      new RegExp(`: Partly booked, 1 slot, 3 of ${total} seats booked$`),
    )
    await expect(dayButton(page, day.date).getByText(`1 slot · 3/${total}`)).toBeVisible()
    const card = slotCard(page, '12:00–14:00')
    await expect(card.getByRole('meter', { name: `3 of ${total} seats booked` })).toBeVisible()
    const bookedTable = tables.find((t) => t.id === booking.reservations[0].tableId)!
    await expect(card.getByText(`${bookedTable.code} · 3/${bookedTable.seats} booked`)).toBeVisible()
    expect(await periodSeats(page, 'month')).toEqual({ booked: before.booked + 3, total: before.total })

    // Same page, same month, same selected day
    await expect(refresh).toBeEnabled()
    expect(await page.evaluate(() => (globalThis as unknown as { e2eMarker?: string }).e2eMarker)).toBe('still here')
    await expect(page.getByRole('heading', { name: monthTitle(day.date), exact: true })).toBeVisible()
    await expect(dayButton(page, day.date)).toHaveAttribute('aria-pressed', 'true')
  })

  test('when the slots cannot be loaded, no occupancy is shown and Try again recovers', async ({ page }) => {
    const day = await freeDay(page.request)
    const tables = await seedTables(page.request, ['T3'])
    await createSlot(page.request, day.date, '12:00', '14:00', tables.map((t) => t.id))

    await openDay(page, day)

    // The next loads of the slots fail
    await page.route('**/api/v1/slots?*', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Server down' }) }),
    )
    await page.getByRole('button', { name: 'Refresh occupancy' }).click()

    await expect(page.getByRole('alert')).toContainText('Could not load the slots')
    // Never "No slots": the dashboard does not know which slots the day has
    await expect(dayButton(page, day.date)).toHaveAccessibleName(/: occupancy not available$/)
    await expect(dayDetails(page).getByText('Occupancy not available')).toBeVisible()
    await expect(dayDetails(page).getByText('No slots on this day')).toHaveCount(0)
    await expect(page.getByText(/^This month:/)).toHaveCount(0)

    // The server is back
    await page.unroute('**/api/v1/slots?*')
    await page.getByRole('button', { name: 'Try again' }).click()

    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(slotCard(page, '12:00–14:00').getByRole('meter', { name: `0 of ${tables[0].seats} seats booked` })).toBeVisible()
  })
})

test.describe('Staff dashboard: only staff can open it', () => {
  test('a guest is sent to the login', async ({ page }) => {
    await page.goto('/employee')

    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toHaveCount(0)
  })

  test('a hiker cannot open the dashboard', async ({ page }) => {
    const email = `e2e.dashboard.${randomUUID()}@example.com`
    const res = await page.request.post('/api/v1/auth/register', {
      data: { email, password: PASSWORD, name: 'E2E', surname: 'Hiker', phoneNumber: uniquePhone() },
    })
    expect(res.status()).toBe(201)

    await page.goto('/login')
    await logIn(page, email, PASSWORD)
    await expect(page).toHaveURL(/\/booking/)

    await page.goto('/employee')

    await expect(page).not.toHaveURL(/\/employee$/)
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toHaveCount(0)
  })
})
