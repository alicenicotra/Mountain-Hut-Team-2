import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { formatHikeTime } from '../../src/hikes/utils/hike-time.ts'
import { unique, uniquePhone } from '../utils.ts'

// From the backend seed, see the server README
const EMPLOYEE = { email: 'test.employee@example.com', password: 'Password123!' }
const PASSWORD = 'Password123!'

const SECOND = 1000
const HOUR = 60 * 60 * SECOND

async function logIn(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

interface HikeOptions {
  destination: string
  departInMs: number // from the moment the hike is registered
  durationMs: number
  route?: string
  points?: string[]
  contact?: string
}

// A new hiker who registers one hike, through the API. The API rejects a departure
// in the past, so hikes "on a hike now" are registered a few seconds ahead.
// Each call logs `request` in as the new hiker, replacing any earlier session.
async function hikerWithHike(request: APIRequestContext, options: HikeOptions) {
  const hiker = {
    email: `e2e.hiker.${randomUUID()}@example.com`,
    name: 'E2E',
    surname: unique('Hiker'),
    phone: uniquePhone(),
  }
  const registered = await request.post('/api/v1/auth/register', {
    data: {
      email: hiker.email,
      password: PASSWORD,
      name: hiker.name,
      surname: hiker.surname,
      phoneNumber: hiker.phone,
    },
  })
  expect(registered.status()).toBe(201)
  const login = await request.post('/api/v1/auth/login', {
    data: { email: hiker.email, password: PASSWORD },
  })
  expect(login.status()).toBe(200)

  const departAt = Date.now() + options.departInMs
  const returnAt = departAt + options.durationMs
  const created = await request.post('/api/v1/hikes', {
    data: {
      departureAt: new Date(departAt).toISOString(),
      expectedReturnAt: new Date(returnAt).toISOString(),
      destination: options.destination,
      routeDescription: options.route ?? 'E2E route',
      intermediatePoints: options.points,
      emergencyContactPhone: options.contact,
    },
  })
  expect(created.status()).toBe(201)
  const hike = await created.json()

  return { hiker, hike, departAt, returnAt }
}

// One explicit, short wait until a moment has passed (plus a small margin)
async function waitUntil(page: Page, epochMs: number) {
  await page.waitForTimeout(Math.max(0, epochMs - Date.now()) + 500)
}

async function logInAsEmployee(page: Page) {
  await logIn(page, EMPLOYEE.email, EMPLOYEE.password)
}

// Opens the staff page the way an employee would, through the navbar
async function openActiveHikes(page: Page) {
  await page.getByRole('link', { name: 'Active hikes' }).click()
  await expect(page).toHaveURL(/\/employee\/hikes$/)
}

const onHikeNow = (page: Page) => page.getByRole('region', { name: 'On a hike now' })
const upcoming = (page: Page) => page.getByRole('region', { name: 'Upcoming' })
const refreshButton = (page: Page) => page.getByRole('button', { name: 'Refresh' })

// Leftover hikes from other runs are on the page too, so always find our own card
const card = (section: ReturnType<typeof onHikeNow>, destination: string) =>
  section.getByRole('listitem').filter({ hasText: destination })

test.describe('active hikes for staff (MH-21)', () => {
  test('an employee sees a hiker on a hike now, with all the details', async ({ page, request }) => {
    await logInAsEmployee(page)
    const destination = unique('Summit')
    const { hiker, hike, departAt } = await hikerWithHike(request, {
      destination,
      departInMs: 3 * SECOND,
      durationMs: 5 * HOUR,
      route: 'North ridge, then down the east couloir',
      points: ['Old mill', 'Bridge'],
      contact: '+39 333 123 4567',
    })
    await waitUntil(page, departAt)

    await openActiveHikes(page)

    const ours = card(onHikeNow(page), destination)
    await expect(ours).toBeVisible()
    await expect(ours).toContainText(`${hiker.name} ${hiker.surname}`)
    await expect(ours).toContainText(`→ ${destination}`)
    await expect(ours).toContainText('North ridge, then down the east couloir')
    await expect(ours).toContainText('Passage points')
    await expect(ours).toContainText('Old mill → Bridge')
    await expect(ours).toContainText(`Expected back${formatHikeTime(hike.expectedReturnAt)}`)

    await expect(ours.getByRole('link', { name: `Hiker: ${hiker.phone}` })).toHaveAttribute(
      'href',
      `tel:${hiker.phone}`,
    )
    await expect(
      ours.getByRole('link', { name: 'Emergency contact: +39 333 123 4567' }),
    ).toHaveAttribute('href', 'tel:+393331234567')

    // And not in the other lists
    await expect(card(upcoming(page), destination)).toHaveCount(0)
  })

  test('a hike that has not departed yet is upcoming, not on a hike now', async ({ page, request }) => {
    const destination = unique('Lake')
    await hikerWithHike(request, { destination, departInMs: 24 * HOUR, durationMs: 5 * HOUR })

    await logInAsEmployee(page)
    await openActiveHikes(page)

    await expect(card(upcoming(page), destination)).toBeVisible()
    await expect(card(onHikeNow(page), destination)).toHaveCount(0)
  })

  test('a hiker past their expected return is still on a hike now', async ({ page, request }) => {
    await logInAsEmployee(page)
    const destination = unique('Glacier')
    // A very short hike, so that it is overdue a few seconds later
    const { returnAt } = await hikerWithHike(request, {
      destination,
      departInMs: 3 * SECOND,
      durationMs: 2 * SECOND,
    })
    await waitUntil(page, returnAt)

    await openActiveHikes(page)

    await expect(card(onHikeNow(page), destination)).toBeVisible()
    await expect(card(upcoming(page), destination)).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Past' }).getByText(destination)).toHaveCount(0)

    // The API agrees: overdue but not completed is still active
    const active = await page.request.get('/api/v1/hikes?status=active')
    expect(active.status()).toBe(200)
    const destinations = (await active.json()).map((h: { destination: string }) => h.destination)
    expect(destinations).toContain(destination)
  })

  test('hikers on a hike now are ordered by expected return, back soonest first', async ({
    page,
    request,
  }) => {
    await logInAsEmployee(page)
    const backLater = unique('Back later')
    const backSooner = unique('Back sooner')
    // Registered in the opposite order to the one expected on the page
    await hikerWithHike(request, { destination: backLater, departInMs: 3 * SECOND, durationMs: 3 * HOUR })
    const second = await hikerWithHike(request, {
      destination: backSooner,
      departInMs: 3 * SECOND,
      durationMs: 1 * HOUR,
    })
    await waitUntil(page, second.departAt)

    await openActiveHikes(page)

    const section = onHikeNow(page)
    await expect(card(section, backLater)).toBeVisible()
    await expect(card(section, backSooner)).toBeVisible()

    // Compare only the positions of our own two cards
    const texts = await section.getByRole('listitem').allInnerTexts()
    const soonerIndex = texts.findIndex((text) => text.includes(backSooner))
    const laterIndex = texts.findIndex((text) => text.includes(backLater))
    expect(soonerIndex).toBeGreaterThanOrEqual(0)
    expect(soonerIndex).toBeLessThan(laterIndex)
  })

  test('refresh picks up a hike that departed after the page was loaded', async ({ page, request }) => {
    await logInAsEmployee(page)
    const destination = unique('Pass')
    const { departAt } = await hikerWithHike(request, {
      destination,
      departInMs: 5 * SECOND,
      durationMs: 4 * HOUR,
    })

    await openActiveHikes(page)

    // Still in the future when the page loads
    await expect(card(upcoming(page), destination)).toBeVisible()
    await expect(card(onHikeNow(page), destination)).toHaveCount(0)

    await waitUntil(page, departAt)
    await refreshButton(page).click()

    // Moved over without reloading the page
    await expect(card(onHikeNow(page), destination)).toBeVisible()
    await expect(card(upcoming(page), destination)).toHaveCount(0)
  })
})

test.describe('who can see active hikes (MH-21)', () => {
  test('a hiker does not see the link and cannot open the staff page', async ({ page }) => {
    const email = `e2e.hiker.${randomUUID()}@example.com`
    const registered = await page.request.post('/api/v1/auth/register', {
      data: { email, password: PASSWORD, name: 'E2E', surname: 'Hiker', phoneNumber: uniquePhone() },
    })
    expect(registered.status()).toBe(201)
    await logIn(page, email, PASSWORD)

    await expect(page.getByRole('link', { name: 'Active hikes' })).toHaveCount(0)

    await page.goto('/employee/hikes')

    await expect(page).not.toHaveURL(/\/employee\/hikes/)
    await expect(onHikeNow(page)).toHaveCount(0)

    // The API refuses too
    expect((await page.request.get('/api/v1/hikes')).status()).toBe(403)
    expect((await page.request.get('/api/v1/hikes?status=active')).status()).toBe(403)
  })

  test('a guest does not see the link and is sent to the login', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('link', { name: 'Active hikes' })).toHaveCount(0)

    await page.goto('/employee/hikes')

    await expect(page).toHaveURL(/\/login/)
    await expect(onHikeNow(page)).toHaveCount(0)

    expect((await page.request.get('/api/v1/hikes')).status()).toBe(401)
    expect((await page.request.get('/api/v1/hikes?status=active')).status()).toBe(401)
  })
})
