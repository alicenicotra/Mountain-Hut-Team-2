import { randomUUID } from 'node:crypto'
import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test'
import { uniquePhone } from './test-data.ts'

// MH-272: E2E tests of story MH-16 (join a waiting list)
// Every test has its own hikers and its own slot, on a day that no other test uses.

const API = '/api/v1'
const WARDEN = { email: 'warden@example.com', password: 'warden' } // from the backend seed
const DAY = 24 * 60 * 60 * 1000

type Entry = {
  id: number
  slotId: number
  status: 'WAITING' | 'OFFERED'
  partySize: number
  offerExpiresAt: string | null
}

const test = base.extend<{ newSession: () => Promise<APIRequestContext> }>({
  // Other users, each with their own cookies. The browser page is the hiker under test.
  newSession: async ({ playwright, baseURL }, provide) => {
    const sessions: APIRequestContext[] = []
    await provide(async () => {
      const session = await playwright.request.newContext({ baseURL })
      sessions.push(session)
      return session
    })
    await Promise.all(sessions.map((session) => session.dispose()))
  },
})

async function logIn(session: APIRequestContext, user: { email: string; password: string }) {
  const res = await session.post(`${API}/auth/login`, { data: user })
  expect(res.status()).toBe(200)
}

async function registerHiker(session: APIRequestContext, name: string) {
  const user = { email: `e2e.waiting.${randomUUID()}@example.com`, password: 'Password123!' }
  const res = await session.post(`${API}/auth/register`, {
    data: { ...user, name, surname: 'E2E', phoneNumber: uniquePhone() },
  })
  expect(res.status()).toBe(201)
  await logIn(session, user)
}

async function freeDay(staff: APIRequestContext): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const date = new Date(Date.now() + (400 + Math.floor(Math.random() * 2500)) * DAY).toISOString().slice(0, 10)
    const res = await staff.get(`${API}/slots?from=${date}&to=${date}`)
    expect(res.status()).toBe(200)
    if ((await res.json()).length === 0) return date
  }
  throw new Error('No unused day for the waiting list tests')
}

// A slot with only table T3 (4 seats), all taken by one booking
async function fullSlot(newSession: () => Promise<APIRequestContext>) {
  const staff = await newSession()
  await logIn(staff, WARDEN)
  const tables: { id: number; code: string; seats: number }[] = await (await staff.get(`${API}/tables`)).json()
  const table = tables.find((t) => t.code === 'T3')
  expect(table?.seats).toBe(4)

  const date = await freeDay(staff)
  const slot = await staff.post(`${API}/slots`, {
    data: { date, from: '12:00', to: '13:00', tableIds: [table!.id] },
  })
  expect(slot.status()).toBe(201)
  const slotId: number = (await slot.json()).id

  const owner = await newSession()
  await registerHiker(owner, 'Owner')
  const booking = await owner.post(`${API}/bookings`, { data: { slotId, partySize: 4 } })
  expect(booking.status()).toBe(201)
  const bookingId: number = (await booking.json()).reservations[0].reservationId

  return {
    date,
    slotId,
    // the booking is canceled: 4 seats are free again
    async freeSeats() {
      expect((await owner.delete(`${API}/bookings/${bookingId}`)).status()).toBe(200)
    },
  }
}

async function joinByApi(session: APIRequestContext, slotId: number, partySize: number) {
  const res = await session.post(`${API}/waiting-list`, { data: { slotId, partySize } })
  expect(res.status()).toBe(201)
}

async function waitingList(session: APIRequestContext): Promise<Entry[]> {
  const res = await session.get(`${API}/waiting-list/mine`)
  expect(res.status()).toBe(200)
  return res.json()
}

const waitingEntry = (page: Page) => page.getByRole('listitem', { name: /^Waiting list, .*12:00–13:00$/ })
const acceptButton = (page: Page) => page.getByRole('button', { name: 'Accept', exact: true })

test('a hiker joins the waiting list of a full slot and finds the request in My bookings', async ({
  page,
  newSession,
}) => {
  const { date, slotId } = await fullSlot(newSession)
  await registerHiker(page.request, 'Waiting')

  await page.goto(`/booking?date=${date}`)
  const partySize = page.getByRole('spinbutton', { name: 'Party size' })
  const joinSlot = page.getByRole('button', { name: '12:00–13:00, full: join the waiting list' })

  // 5 people never fit in 4 seats, so waiting would be useless
  await partySize.fill('5')
  await expect(page.getByText('No available slots for this date and party size.')).toBeVisible()
  await expect(joinSlot).toHaveCount(0)

  await partySize.fill('3')
  await joinSlot.click()
  await page.getByRole('checkbox', { name: /allergies, intolerances or special requests/i }).check()
  await page.getByLabel(/specify allergies, intolerances or notes/i).fill('Vegetarian menu')
  await page.getByRole('button', { name: 'Join waiting list' }).click()

  await expect(page.getByRole('heading', { name: "You're on the waiting list" })).toBeVisible()
  await expect(page.getByText('3 people')).toBeVisible()
  await expect(page.getByText('Vegetarian menu')).toBeVisible()

  await page.getByRole('link', { name: 'My bookings' }).last().click()
  const entry = waitingEntry(page)
  await expect(entry).toBeVisible()
  await expect(entry.getByText('Waiting list', { exact: true })).toBeVisible()
  await expect(entry).toContainText('3 people')
  await expect(entry).toContainText('Vegetarian menu')
  await expect(entry).toContainText('Not booked yet')
  await expect(acceptButton(page)).toHaveCount(0)

  // the request is on hold: it is not a booking
  await page.getByRole('tab', { name: /^Upcoming/ }).click()
  await expect(page.getByText('No upcoming bookings.')).toBeVisible()
  expect(await waitingList(page.request)).toMatchObject([{ slotId, partySize: 3, status: 'WAITING' }])
})

test('the freed seats are offered to the largest party that fits, held for it and booked when it accepts', async ({
  page,
  newSession,
}) => {
  const { slotId, freeSeats } = await fullSlot(newSession)

  // The example in the story: with 4 free seats the system selects Mary,
  // before John and Jenny (smaller parties) and before Piter (same size, joined later)
  const [john, jenny, piter] = [await newSession(), await newSession(), await newSession()]
  await registerHiker(john, 'John')
  await registerHiker(jenny, 'Jenny')
  await registerHiker(page.request, 'Mary')
  await registerHiker(piter, 'Piter')
  await joinByApi(john, slotId, 2)
  await joinByApi(jenny, slotId, 3)
  await joinByApi(page.request, slotId, 4)
  await joinByApi(piter, slotId, 4)

  await freeSeats()
  for (const other of [john, jenny, piter]) {
    expect(await waitingList(other)).toMatchObject([{ status: 'WAITING' }])
  }

  // the offer is announced in the other tabs too
  await page.goto('/my-bookings')
  await page.getByRole('tab', { name: /^Upcoming/ }).click()
  await expect(page.getByText(/^Seats are free for you on/)).toBeVisible()

  // nobody else can take the seats while Mary decides
  const stranger = await newSession()
  await registerHiker(stranger, 'Stranger')
  const refused = await stranger.post(`${API}/bookings`, { data: { slotId, partySize: 1 } })
  expect(refused.status()).toBe(409)

  await page.getByRole('button', { name: 'See the offer' }).click()
  await expect(waitingEntry(page).getByText('Seats offered')).toBeVisible()
  await acceptButton(page).click()

  // the page moves to Upcoming, where the offer is now a booking
  await expect(page.getByText('Offer accepted: your booking is confirmed.')).toBeVisible()
  const upcoming = page.getByRole('tabpanel', { name: 'Upcoming' }).getByRole('listitem')
  await expect(upcoming).toHaveCount(1)
  await expect(upcoming).toContainText('12:00–13:00 · 4 people')
  await expect(upcoming).toContainText('Confirmed')
  await expect(page.getByRole('tab', { name: /^Waiting list/ })).toContainText('0')

  // the seats are taken again: the others keep waiting
  for (const other of [john, jenny, piter]) {
    expect(await waitingList(other)).toMatchObject([{ status: 'WAITING' }])
  }
})

test('a declined offer leaves the list and goes to the next hiker', async ({ page, newSession }) => {
  const { slotId, freeSeats } = await fullSlot(newSession)
  await registerHiker(page.request, 'First')
  const next = await newSession()
  await registerHiker(next, 'Next')
  await joinByApi(page.request, slotId, 4)
  await joinByApi(next, slotId, 2)
  await freeSeats()
  expect(await waitingList(next)).toMatchObject([{ status: 'WAITING' }])

  await page.goto('/my-bookings')
  await page.getByRole('button', { name: 'Decline', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Decline offer' }).click()

  await expect(page.getByText('You declined the offer and left the waiting list.')).toBeVisible()
  await expect(waitingEntry(page)).toHaveCount(0)
  expect(await waitingList(page.request)).toEqual([])
  expect(await waitingList(next)).toMatchObject([{ status: 'OFFERED', partySize: 2 }])
})

test('a hiker who leaves the waiting list gets no offer when seats free up', async ({ page, newSession }) => {
  const { slotId, freeSeats } = await fullSlot(newSession)
  await registerHiker(page.request, 'Leaving')
  const next = await newSession()
  await registerHiker(next, 'Next')
  await joinByApi(page.request, slotId, 4)
  await joinByApi(next, slotId, 2)

  await page.goto('/my-bookings')
  await page.getByRole('button', { name: 'Leave waiting list' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Leave waiting list' }).click()
  await expect(page.getByText('You left the waiting list.')).toBeVisible()
  await expect(waitingEntry(page)).toHaveCount(0)

  // the party of 4 would come first, but it is no longer in the list
  await freeSeats()
  expect(await waitingList(page.request)).toEqual([])
  expect(await waitingList(next)).toMatchObject([{ status: 'OFFERED' }])
  await page.reload()
  await expect(page.getByText("You don't have any bookings yet.")).toBeVisible()
})

test('an offer can no longer be accepted after its deadline, even if the page stays open', async ({
  page,
  newSession,
}) => {
  const { slotId, freeSeats } = await fullSlot(newSession)
  await registerHiker(page.request, 'Late')
  await joinByApi(page.request, slotId, 4)
  await freeSeats()
  const [offer] = await waitingList(page.request)
  const deadline = Date.parse(offer.offerExpiresAt!)

  // Only the clock of the browser moves: on the server the 6 hours are covered by the backend tests
  await page.clock.install()
  await page.goto('/my-bookings')
  await expect(acceptButton(page)).toBeVisible()
  // This long step also triggers the polling of the notifications, which refreshes the page:
  // wait for its answer, so that after the deadline only the page itself can close the offer
  const polled = page.waitForResponse((res) => res.url().endsWith('/reservation-notifications'))
  await page.clock.fastForward(deadline - Date.now() - 5000)
  await (await polled).finished()
  await expect(acceptButton(page)).toBeVisible()

  await page.clock.fastForward(10_000)
  await expect(waitingEntry(page)).toContainText('This offer has expired.')
  await expect(acceptButton(page)).toHaveCount(0)
})

test('accepting an offer already closed elsewhere shows an error that stays on the page', async ({
  page,
  newSession,
}) => {
  const { slotId, freeSeats } = await fullSlot(newSession)
  await registerHiker(page.request, 'Twice')
  await joinByApi(page.request, slotId, 4)
  await freeSeats()
  await page.goto('/my-bookings')
  await expect(acceptButton(page)).toBeVisible()

  // meanwhile the same hiker declines the offer, as from another tab
  const [offer] = await waitingList(page.request)
  expect((await page.request.post(`${API}/waiting-list/${offer.id}/decline`)).status()).toBe(200)
  await acceptButton(page).click()

  // the list is reloaded and is now empty, but the hiker must still see what happened
  await expect(page.getByText("You don't have any bookings yet.")).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Waiting list offer not found')
})
