import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { formatEmergencyTime } from '../../src/hikes/utils/emergency-text.ts'
import { uniquePhone } from './test-data.ts'

// MH-263: E2E tests of story MH-25 (access emergency details)

// From the backend seed, see the server README
const EMPLOYEE = { email: 'test.employee@example.com', password: 'Password123!' }
const PASSWORD = 'Password123!'

// The overdue hikes of the seed. The API cannot create them: a departure must be
// in the future, and a hike is overdue 2 hours after the expected return.
const SEEDED = {
  'Mario Rossi': {
    phone: '+393331234567',
    contact: '+393331112233',
    destination: 'Rifugio del Monviso',
    route: 'Sentiero del Pian del Re',
    points: 'Pian del Re → Lago Fiorenza',
  },
  'Giulia Verdi': {
    phone: '+393339876543',
    contact: '+393339998877',
    destination: 'Rifugio Quintino Sella',
    route: 'Sentiero del Lago Verde',
    points: 'Pian del Re → Lago Verde',
  },
} as const

const SECOND = 1000
const HOUR = 60 * 60 * SECOND

// Different for each test, so that runs don't clash with each other
const unique = (name: string) => `${name} ${randomUUID().slice(0, 8)}`

async function apiLogIn(request: APIRequestContext, user: { email: string; password: string }) {
  const res = await request.post('/api/v1/auth/login', { data: user })
  expect(res.status()).toBe(200)
}

async function logIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(user.email)
  await page.getByLabel('Password').fill(user.password)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

// A new hiker who registers one hike with two companions, through the API.
// It logs `request` in as the new hiker.
async function hikerWithHike(request: APIRequestContext, departInMs: number) {
  const user = { email: `e2e.hiker.${randomUUID()}@example.com`, password: PASSWORD }
  const surname = unique('Hiker')
  const phone = uniquePhone()
  const registered = await request.post('/api/v1/auth/register', {
    data: { ...user, name: 'E2E', surname, phoneNumber: phone },
  })
  expect(registered.status()).toBe(201)
  await apiLogIn(request, user)

  const departAt = Date.now() + departInMs
  const hike = {
    departureAt: new Date(departAt).toISOString(),
    expectedReturnAt: new Date(departAt + 5 * HOUR).toISOString(),
    destination: unique('Summit'),
    routeDescription: 'North ridge, then down the east couloir',
    intermediatePoints: ['Old mill', 'Bridge'],
    emergencyContactPhone: '+393330001111',
    party: {
      partySize: 3,
      members: [{ name: 'Anna', surname: 'Bianchi', phoneNumber: '+393332223344' }, { name: 'Marco' }],
    },
  }
  const created = await request.post('/api/v1/hikes', { data: hike })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: number }

  return { user, fullName: `E2E ${surname}`, phone, hike: { ...hike, id }, departAt }
}

const emergencyUrl = (hikeId: number) => `/employee/hikes/${hikeId}/emergency`
const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
// The value next to a label, e.g. "Destination"
const fact = (page: Page, sectionName: string, label: string) =>
  section(page, sectionName)
    .locator('dl > div')
    .filter({ has: page.getByText(label, { exact: true }) })
    .getByRole('definition')

test.describe('emergency details for staff (MH-25)', () => {
  test('staff open them from Active hikes and see all the sections', async ({ page, request }) => {
    await logIn(page, EMPLOYEE)
    const { fullName, phone, hike, departAt } = await hikerWithHike(request, 3 * SECOND)
    // The hike must have departed to be "on a hike now"
    await page.waitForTimeout(Math.max(0, departAt - Date.now()) + 500)

    await page.getByRole('link', { name: 'Active hikes' }).click()
    await page
      .getByRole('region', { name: 'On a hike now' })
      .getByRole('link', { name: `Emergency details for ${fullName}` })
      .click()

    await expect(page).toHaveURL(new RegExp(`${emergencyUrl(hike.id)}$`))
    await expect(page.getByRole('heading', { name: `Emergency details · ${fullName}` })).toBeVisible()
    await expect(page.getByText('On the mountain', { exact: true })).toBeVisible()

    await expect(fact(page, 'Hiker', 'Name')).toHaveText(fullName)
    await expect(section(page, 'Hiker').getByRole('link', { name: phone })).toHaveAttribute('href', `tel:${phone}`)
    await expect(
      section(page, 'Emergency contact').getByRole('link', { name: hike.emergencyContactPhone }),
    ).toHaveAttribute('href', `tel:${hike.emergencyContactPhone}`)

    await expect(fact(page, 'Party', 'Party size')).toHaveText('3 (hiker included)')
    const members = page.getByRole('list', { name: 'Party members' }).getByRole('listitem')
    await expect(members).toHaveCount(2)
    await expect(members.nth(0)).toContainText('Anna Bianchi')
    await expect(members.nth(0)).toContainText('+393332223344')
    await expect(members.nth(1)).toContainText('Marco')
    await expect(members.nth(1)).toContainText('Not provided')

    await expect(fact(page, 'Hike', 'Destination')).toHaveText(hike.destination)
    await expect(fact(page, 'Hike', 'Route')).toHaveText(hike.routeDescription)
    await expect(fact(page, 'Hike', 'Passage points')).toHaveText('Old mill → Bridge')

    await expect(fact(page, 'Times', 'Departure')).toHaveText(formatEmergencyTime(hike.departureAt))
    await expect(fact(page, 'Times', 'Expected return')).toHaveText(formatEmergencyTime(hike.expectedReturnAt))
    await expect(fact(page, 'Times', 'Returned')).toHaveText('Not yet')
    await expect(fact(page, 'Times', 'Overdue by')).toHaveCount(0)
  })

  // Only reads the seeded alerts: overdue-hikers.e2e.test.ts needs them unread,
  // and uses them up. This file runs before it (alphabetical order, one worker).
  test('staff open them from the overdue popup', async ({ page }) => {
    // The isolated seed is due at startup, the normal one after about a minute
    const isolated = !!process.env.E2E_SHARD_ID
    test.setTimeout(isolated ? 60_000 : 4 * 60 * SECOND)
    await apiLogIn(page.request, EMPLOYEE)

    // On a database used by an earlier run the seeded hikes are already handled
    const hikes: { destination: string; completedAt: string | null }[] = await (
      await page.request.get('/api/v1/hikes')
    ).json()
    const fresh = Object.values(SEEDED).every((seeded) =>
      hikes.some((hike) => hike.destination === seeded.destination && hike.completedAt === null),
    )
    if (!process.env.CI && !isolated) {
      test.skip(!fresh, 'Needs a freshly seeded database: npm run db:init && npm run db:seed')
    }
    expect(fresh, 'the seeded overdue hikes must still be on the mountain').toBe(true)

    const unreadAlerts = async (): Promise<{ id: number; hikeId: number; hike: { destination: string } }[]> => {
      const res = await page.request.get('/api/v1/hikes/overdue-notifications')
      expect(res.status()).toBe(200)
      return res.json()
    }
    await expect
      .poll(async () => (await unreadAlerts()).length, { timeout: isolated ? 30_000 : 3 * 60 * SECOND })
      .toBeGreaterThanOrEqual(2)

    await page.goto('/employee')
    const popup = page.getByRole('region', { name: /is overdue$/ })
    await expect(popup).toBeVisible()
    // Either seeded hiker can come first
    const name = (await popup.getByRole('heading').innerText()).replace(/ is overdue$/, '')
    expect(Object.keys(SEEDED)).toContain(name)
    const seeded = SEEDED[name as keyof typeof SEEDED]
    const alert = (await unreadAlerts()).find((a) => a.hike.destination === seeded.destination)!

    await popup.getByRole('link', { name: `Emergency details for ${name}` }).click()

    await expect(page).toHaveURL(new RegExp(`${emergencyUrl(alert.hikeId)}$`))
    await expect(page.getByRole('heading', { name: `Emergency details · ${name}` })).toBeVisible()
    await expect(page.getByText(/^OVERDUE by \d+ hours$/)).toBeVisible()
    await expect(fact(page, 'Hiker', 'Name')).toHaveText(name)
    await expect(fact(page, 'Hiker', 'Phone')).toHaveText(seeded.phone)
    await expect(fact(page, 'Emergency contact', 'Phone')).toHaveText(seeded.contact)
    await expect(fact(page, 'Hike', 'Destination')).toHaveText(seeded.destination)
    await expect(fact(page, 'Hike', 'Route')).toHaveText(seeded.route)
    await expect(fact(page, 'Hike', 'Passage points')).toHaveText(seeded.points)
    await expect(fact(page, 'Times', 'Overdue by')).toHaveText(/^\d+ hours$/)

    // Opening the details does not mark the alert as read
    expect((await unreadAlerts()).map((a) => a.id)).toContain(alert.id)
  })

  test("'Copy details' puts a readable text in the clipboard", async ({ page, request, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { fullName, phone, hike } = await hikerWithHike(request, 24 * HOUR)
    await logIn(page, EMPLOYEE)
    await page.goto(emergencyUrl(hike.id))
    // The hike leaves tomorrow
    await expect(page.getByText('Not departed yet', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Copy details' }).click()
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()

    // A string, because the types of the E2E tests do not include the browser ones
    const text = await page.evaluate<string>('navigator.clipboard.readText()')
    // One fact per line; the Windows clipboard can use \r\n
    const lines = text.split(/\r?\n/)
    expect(lines).toEqual(
      expect.arrayContaining([
        'Status: Not departed yet',
        `Hiker: ${fullName}`,
        `Hiker phone: ${phone}`,
        `Emergency contact phone: ${hike.emergencyContactPhone}`,
        `Destination: ${hike.destination}`,
      ]),
    )
  })
})

test.describe('who can see the emergency details (MH-25)', () => {
  test('a hiker cannot open them, not even for their own hike', async ({ page, request }) => {
    const { user, hike } = await hikerWithHike(request, 24 * HOUR)
    await logIn(page, user)

    await page.goto(emergencyUrl(hike.id))

    await expect(page).toHaveURL((url) => url.pathname === '/')
    await expect(page.getByRole('heading', { name: /Emergency details/ })).toHaveCount(0)
    await expect(page.getByText(hike.destination)).toHaveCount(0)

    // The API refuses too
    expect((await page.request.get(`/api/v1/hikes/${hike.id}/emergency-details`)).status()).toBe(403)
  })

  test('a guest is sent to the login', async ({ page, request }) => {
    const { hike } = await hikerWithHike(request, 24 * HOUR)

    await page.goto(emergencyUrl(hike.id))

    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { name: /Emergency details/ })).toHaveCount(0)
    await expect(page.getByText(hike.destination)).toHaveCount(0)

    expect((await page.request.get(`/api/v1/hikes/${hike.id}/emergency-details`)).status()).toBe(401)
  })
})
