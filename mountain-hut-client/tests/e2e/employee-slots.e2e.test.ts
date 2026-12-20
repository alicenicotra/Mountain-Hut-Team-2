import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'

import {
  addDays,
  chooseSlotsDay,
  dayFromToday,
  EMPLOYEE,
  farFutureDay,
  fillSlotTimes,
  logIn,
  logInAsEmployee,
  registerAndLoginHiker,
  slotsOfTheDay,
  tableTile,
} from '../utils.ts'

async function openAsEmployee(page: Page) {
  await logInAsEmployee(page)
  await page.goto('/employee/slots')
}

const createButton = (page: Page) => page.getByRole('button', { name: /^Create slot/ })
const seatsSummary = (page: Page) => page.getByText(/· \d+ tables/).locator('..')

test.describe('who can open the page', () => {
  test('a guest is sent to the login and comes back after logging in', async ({ page }) => {
    await page.goto('/employee/slots')
    await expect(page).toHaveURL(/\/login/)

    await logIn(page, EMPLOYEE.email, EMPLOYEE.password, { navigate: false })

    await expect(page).toHaveURL(/\/employee\/slots/)
    await expect(page.getByRole('heading', { name: 'Slots and tables' })).toBeVisible()
  })

  test('a hiker cannot open the page and does not see the link', async ({ page }) => {
    await registerAndLoginHiker(page)
    await expect(page).toHaveURL(/\/booking/)
    await expect(page.getByRole('link', { name: 'Manage slots' })).toHaveCount(0)

    await page.goto('/employee/slots')

    await expect(page).not.toHaveURL(/\/employee\/slots/)
    await expect(page.getByRole('heading', { name: 'Slots and tables' })).toHaveCount(0)
  })
})

test.describe('as an employee', () => {
  test.beforeEach(async ({ page }) => {
    await openAsEmployee(page)
  })

  test('creates a slot: seats add up and hikers can then book them', async ({ page }) => {
    const day = farFutureDay()
    await chooseSlotsDay(page, day)
    await expect(slotsOfTheDay(page).getByText('No slots yet')).toBeVisible()
    await expect(seatsSummary(page)).toContainText('0 seats')

    // Typed times are tidied up when leaving the field
    await fillSlotTimes(page, '930', '11.30')
    await expect(page.getByLabel('Start')).toHaveValue('09:30')
    await expect(page.getByLabel('End')).toHaveValue('11:30')

    await tableTile(page, 'T1').click()
    await expect(seatsSummary(page)).toContainText('2 seats')
    await tableTile(page, 'T3').click()
    await expect(seatsSummary(page)).toContainText('6 seats')

    await page.getByRole('button', { name: 'Create slot 09:30–11:30' }).click()

    await expect(page.getByText('Slot 09:30–11:30 created')).toBeVisible()
    await expect(slotsOfTheDay(page).getByText('09:30–11:30')).toBeVisible()
    await expect(slotsOfTheDay(page).getByText('6 seats')).toBeVisible()
    await expect(page.getByLabel('Start')).toHaveValue('')
    await expect(tableTile(page, 'T1')).toHaveAttribute('aria-pressed', 'false')

    // Saved for real: it is still there after reloading the page
    await page.reload()
    await chooseSlotsDay(page, day)
    await expect(slotsOfTheDay(page).getByText('09:30–11:30')).toBeVisible()

    // And it is what hikers can book: 6 seats fit, 7 do not
    const fits = await page.request.get(`/api/v1/availability?date=${day}&partySize=6`)
    expect((await fits.json()).slots[0]).toMatchObject({ availableSeats: 6, available: true })
    const tooMany = await page.request.get(`/api/v1/availability?date=${day}&partySize=7`)
    expect((await tooMany.json()).slots[0]).toMatchObject({ available: false })
  })

  test('uses a preset and selects all the tables', async ({ page }) => {
    await chooseSlotsDay(page, farFutureDay())

    await page.getByRole('button', { name: /^Dinner/ }).click()
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Create slot 19:00–21:00' })).toBeVisible()
    await expect(tableTile(page, 'T6')).toHaveAttribute('aria-pressed', 'true')

    await page.getByRole('button', { name: 'None', exact: true }).click()

    await expect(seatsSummary(page)).toContainText('0 seats')
    await expect(tableTile(page, 'T6')).toHaveAttribute('aria-pressed', 'false')
  })

  test('warns about a slot without tables, which then has 0 seats', async ({ page }) => {
    await chooseSlotsDay(page, farFutureDay())
    await expect(page.getByText('0 seats: nobody can book this slot')).toHaveCount(0)

    await fillSlotTimes(page, '12:00', '13:00')
    await expect(page.getByText('0 seats: nobody can book this slot')).toBeVisible()

    await createButton(page).click()

    await expect(page.getByText('Slot 12:00–13:00 created')).toBeVisible()
    await expect(slotsOfTheDay(page).getByText('0 seats')).toBeVisible()
  })

  test('shows the errors of the backend and keeps what was entered', async ({ page }) => {
    await chooseSlotsDay(page, farFutureDay())
    await fillSlotTimes(page, '12:00', '14:00')
    await tableTile(page, 'T1').click()
    await createButton(page).click()
    await expect(page.getByText('Slot 12:00–14:00 created')).toBeVisible()

    // Overlaps the slot just created
    await fillSlotTimes(page, '13:00', '15:00')
    await tableTile(page, 'T2').click()
    await createButton(page).click()
    await expect(page.getByText('Slot overlaps with existing slot 12:00-14:00')).toBeVisible()
    await expect(page.getByLabel('Start')).toHaveValue('13:00')
    await expect(tableTile(page, 'T2')).toHaveAttribute('aria-pressed', 'true')

    // Ends before it starts
    await fillSlotTimes(page, '18:00', '17:00')
    await createButton(page).click()
    await expect(page.getByText(/'from' must be before 'to'/)).toBeVisible()

    await expect(slotsOfTheDay(page).getByText('12:00–14:00')).toBeVisible()
    await expect(slotsOfTheDay(page).getByText('13:00–15:00')).toHaveCount(0)
  })

  test('marks an impossible time and does not create the slot', async ({ page }) => {
    await chooseSlotsDay(page, farFutureDay())

    await fillSlotTimes(page, '25', '26')
    await expect(page.getByLabel('Start')).toHaveAttribute('aria-invalid', 'true')

    await createButton(page).click()

    await expect(page.getByText('Check the times')).toBeVisible()
    await expect(slotsOfTheDay(page).getByText('No slots yet')).toBeVisible()
  })

  test('cannot create a slot on a past day', async ({ page }) => {
    await chooseSlotsDay(page, dayFromToday(-1))

    await expect(page.getByText('This day is in the past')).toBeVisible()
    await expect(createButton(page)).toBeDisabled()
  })

  test('copies the tables of a slot of the previous day', async ({ page }) => {
    const day = farFutureDay()
    await chooseSlotsDay(page, day)
    await fillSlotTimes(page, '12:00', '13:00')
    await tableTile(page, 'T2').click()
    await tableTile(page, 'T4').click()
    await createButton(page).click()
    await expect(page.getByText('Slot 12:00–13:00 created')).toBeVisible()

    await chooseSlotsDay(page, addDays(day, 1))
    await expect(slotsOfTheDay(page).getByText('No slots yet')).toBeVisible()
    await expect(tableTile(page, 'T2')).toHaveAttribute('aria-pressed', 'false')

    await page.getByRole('button', { name: /Copy from another slot/ }).click()
    const source = page.getByRole('button', { name: /12:00–13:00 · 6 seats/ })
    await expect(source).toContainText('T2, T4')
    await source.click()

    await expect(tableTile(page, 'T2')).toHaveAttribute('aria-pressed', 'true')
    await expect(tableTile(page, 'T4')).toHaveAttribute('aria-pressed', 'true')
    await expect(tableTile(page, 'T1')).toHaveAttribute('aria-pressed', 'false')
    await expect(seatsSummary(page)).toContainText('6 seats')
    await expect(page.getByText(/Copied from .*12:00–13:00/)).toBeVisible()

    await fillSlotTimes(page, '19:00', '20:00')
    await createButton(page).click()

    await expect(slotsOfTheDay(page).getByText('19:00–20:00')).toBeVisible()
    await expect(slotsOfTheDay(page).getByText('6 seats')).toBeVisible()
  })

  test('adds a table, which can then be selected, and refuses a duplicate code', async ({ page }) => {
    const code = `E${randomUUID().slice(0, 8)}`

    await page.getByLabel('Table code').fill(code)
    await page.getByLabel('Seats', { exact: true }).fill('5')
    await page.getByRole('button', { name: 'Add table' }).click()

    await expect(tableTile(page, code)).toBeVisible()
    await expect(page.getByLabel('Table code')).toHaveValue('')
    await tableTile(page, code).click()
    await expect(seatsSummary(page)).toContainText('5 seats')

    await page.getByLabel('Table code').fill(code)
    await page.getByLabel('Seats', { exact: true }).fill('3')
    await page.getByRole('button', { name: 'Add table' }).click()

    await expect(page.getByText(`Table code ${code} already exists`)).toBeVisible()
  })

  test('moves between days with the arrows', async ({ page }) => {
    const day = page.getByLabel('Day', { exact: true })
    await expect(day).toHaveValue(dayFromToday(0))

    await page.getByRole('button', { name: 'Next day' }).click()
    await expect(day).toHaveValue(dayFromToday(1))

    // The seed always creates slots for tomorrow
    await expect(slotsOfTheDay(page).getByText('12:00–13:00')).toBeVisible()

    await page.getByRole('button', { name: 'Previous day' }).click()
    await expect(day).toHaveValue(dayFromToday(0))
  })
})
