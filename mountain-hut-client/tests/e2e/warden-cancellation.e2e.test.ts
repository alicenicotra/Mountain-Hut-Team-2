import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { uniquePhone } from './test-data.ts'

const api = '/api/v1'
const warden = { email: 'warden@example.com', password: 'warden' }
const employee = { email: 'test.employee@example.com', password: 'Password123!' }

async function login(session: APIRequestContext, data: typeof warden) {
  const response = await session.post(api + '/auth/login', { data })
  expect(response.status()).toBe(200)
}

async function freeDay(staff: APIRequestContext) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const days = 400 + Math.floor(Math.random() * 2500)
    const day = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
    const slots = await staff.get(api + '/slots?from=' + day + '&to=' + day)
    expect(slots.status()).toBe(200)
    if ((await slots.json()).length === 0) return day
  }
  throw new Error('No unused day for MH-247')
}

async function registerHiker(hiker: APIRequestContext) {
  const account = { email: 'mh247.' + randomUUID() + '@example.com', password: 'Password123!' }
  const registered = await hiker.post(api + '/auth/register', {
    data: { ...account, name: 'Test', surname: 'Walker', phoneNumber: uniquePhone() },
  })
  expect(registered.status()).toBe(201)
  await login(hiker, account)
}

// page.request shares the staff browser cookies. The request fixture is an independent hiker.
async function setup(page: Page, hiker: APIRequestContext, staff = warden, partySize = 2) {
  await login(page.request, staff)
  const date = await freeDay(page.request)
  const tables = await page.request.get(api + '/tables')
  expect(tables.status()).toBe(200)
  const all: { id: number; code: string }[] = await tables.json()
  const tableIds = all.filter(t => ['T3', 'T4'].includes(t.code)).map(t => t.id)
  expect(tableIds).toHaveLength(2)
  const slot = await page.request.post(api + '/slots', {
    data: { date, from: '12:00', to: '13:00', tableIds },
  })
  expect(slot.status()).toBe(201)
  const slotId: number = (await slot.json()).id
  await registerHiker(hiker)
  const booking = await hiker.post(api + '/bookings', { data: { slotId, partySize } })
  expect(booking.status()).toBe(201)
  const { reservations } = await booking.json()
  expect(reservations).toHaveLength(partySize > 4 ? 2 : 1)
  const id: number = Math.min(...reservations.map((r: { reservationId: number }) => r.reservationId))
  await page.goto('/employee/reservations?date=' + date)
  const row = page.getByRole('listitem', { name: 'Reservation #' + id, exact: true })
  await expect(row.getByText('Booked', { exact: true })).toBeVisible()
  const cancel = row.getByRole('button', { name: 'Cancel reservation #' + id, exact: true })
  const dialog = page.getByRole('alertdialog', { name: 'Cancel reservation #' + id + '?' })
  const url = api + '/bookings/' + id
  return { id, row, cancel, dialog, url, slotId, date }
}

async function notices(hiker: APIRequestContext) {
  const response = await hiker.get(api + '/reservation-notifications')
  expect(response.status()).toBe(200)
  return response.json()
}

test.describe('MH-247 / MH-15 staff cancellation', () => {
  test('an employee can see the booking but cannot cancel it', async ({ page, request }) => {
    const { row, cancel, url } = await setup(page, request, employee)
    await expect(cancel).toHaveCount(0)
    expect((await page.request.delete(url)).status()).toBe(403)
    await page.reload()
    await expect(row.getByText('Booked', { exact: true })).toBeVisible()
    expect(await notices(request)).toEqual([])
  })

  test('Keep reservation discards the reason and leaves the booking intact', async ({ page, request }) => {
    const { row, cancel, dialog } = await setup(page, request)
    await cancel.click()
    const reason = dialog.getByLabel(/Reason for the hiker/)
    await reason.fill('Do not send')
    await dialog.getByRole('button', { name: 'Keep reservation' }).click()
    await expect(dialog).toHaveCount(0)
    await cancel.click()
    await expect(reason).toHaveValue('')
    await page.reload()
    await expect(row.getByText('Booked', { exact: true })).toBeVisible()
    expect(await notices(request)).toEqual([])
  })

  test('a hiker cancelling first causes a conflict without duplicate notices', async ({ page, request }) => {
    const { row, cancel, dialog, url } = await setup(page, request)
    await cancel.click()
    await expect(dialog).toBeVisible()
    expect((await request.delete(url)).status()).toBe(200)
    const pending = page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'DELETE')
    await dialog.getByRole('button', { name: 'Yes, cancel reservation' }).click()
    expect((await pending).status()).toBe(409)
    await expect(page.getByRole('alert')).toContainText('Could not cancel reservation')
    await page.reload()
    await expect(row.getByText('Canceled', { exact: true })).toBeVisible()
    expect(await notices(request)).toEqual([])
  })

  test.describe('hut local clock', () => {
    test.use({ timezoneId: 'Europe/Rome' })

    test('the cancel action disappears at the start of the slot', async ({ page, request }) => {
      const { date, row, cancel } = await setup(page, request)
      await expect(cancel).toBeVisible()
      // Only advance the browser clock. The real backend still has a PLACED booking.
      const start = await page.evaluate(day => new Date(day + 'T12:00:00').getTime(), date)
      await page.clock.setFixedTime(new Date(start))
      await page.reload()
      await expect(row.getByText('Booked', { exact: true })).toBeVisible()
      await expect(cancel).toHaveCount(0)
    })
  })

  test('warden cancellation offers the released seats to the waiting hiker', async ({
    page, request, playwright, baseURL,
  }) => {
    const { slotId, row, cancel, dialog } = await setup(page, request, warden, 8)
    const waiting = await playwright.request.newContext({ baseURL })
    try {
      await registerHiker(waiting)
      const join = await waiting.post(api + '/waiting-list', { data: { slotId, partySize: 6 } })
      expect(join.status()).toBe(201)
      const entry = await join.json()
      expect(entry).toMatchObject({ status: 'WAITING', slotId, partySize: 6 })

      await cancel.click()
      await dialog.getByRole('button', { name: 'Yes, cancel reservation' }).click()
      await expect(row.getByText('Canceled', { exact: true })).toBeVisible()

      const offers = await waiting.get(api + '/waiting-list/mine')
      expect(offers.status()).toBe(200)
      expect(await offers.json()).toMatchObject([{
        id: entry.id, slotId, partySize: 6, status: 'OFFERED', offerExpiresAt: expect.any(String),
      }])
      // Only two seats should be available to the original hiker during the hold.
      const rebook = await request.post(api + '/bookings', { data: { slotId, partySize: 3 } })
      expect(rebook.status()).toBe(409)
      const accept = await waiting.post(api + '/waiting-list/' + entry.id + '/accept')
      expect(accept.status()).toBe(200)
      expect(await accept.json()).toMatchObject({ status: 'PLACED', slotId, partySize: 6 })
    } finally {
      await waiting.dispose()
    }
  })

  for (const reason of ['Storm warning', '']) {
    test('warden cancels ' + (reason ? 'a split booking with a reason' : 'without a reason'), async ({ page, request }) => {
      const { id, row, cancel, dialog, url, slotId } = await setup(page, request, warden, reason ? 6 : 2)
      await cancel.click()
      await expect(dialog).toContainText('Test Walker')
      if (reason) await dialog.getByLabel(/Reason for the hiker/).fill('  ' + reason + '  ')
      const pending = page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'DELETE')
      await dialog.getByRole('button', { name: 'Yes, cancel reservation' }).click()
      const response = await pending
      expect(response.status()).toBe(200)
      expect(response.request().postDataJSON()).toEqual(reason ? { reason } : null)
      await expect(row.getByText('Canceled', { exact: true })).toBeVisible()
      await expect(cancel).toHaveCount(0)
      await page.reload()
      await expect(row.getByText('Canceled', { exact: true })).toBeVisible()
      expect((await page.request.delete(url)).status()).toBe(409)
      expect(await notices(request)).toEqual([expect.objectContaining({
        reservationId: id, type: 'CANCELLED', reason: reason || null,
      })])
      // A new reservation using all eight seats must now fit across both tables.
      const rebook = await request.post(api + '/bookings', { data: { slotId, partySize: 8 } })
      expect(rebook.status()).toBe(201)
    })
  }
})
