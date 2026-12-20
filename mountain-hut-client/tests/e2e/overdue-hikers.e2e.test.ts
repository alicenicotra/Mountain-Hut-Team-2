import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test'

import { clickNavMenuItem } from './navbar.ts'
import { apiLogIn, EMPLOYEE, logIn, WARDEN } from '../utils.ts'

// MH-122: E2E tests of story MH-24 (identify overdue hikers).
//
// They use the two overdue hikes of the backend seed (see the server README).
// The isolated E2E seed makes the first alerts due at startup (MH-202).
// The normal seed used by the legacy workflow still has a one-minute delay.
// The API cannot create such hikes: a departure must be in the future.
//
// The tests change that shared state (alerts read, a safe arrival), so they run
// in order and are not retried: a retry would start from the changed state.
test.describe.configure({ mode: 'serial', retries: 0 })

const SEEDED = {
  'Mario Rossi': { email: 'mario.rossi@example.com', password: 'mariorossi', destination: 'Rifugio del Monviso' },
  'Giulia Verdi': { email: 'giulia.verdi@example.com', password: 'giuliaverdi', destination: 'Rifugio Quintino Sella' },
} as const
type SeededHiker = keyof typeof SEEDED

const ALERTS = '/api/v1/hikes/overdue-notifications'

interface Alert {
  id: number
  hikeId: number
  sequenceNumber: number
  hike: {
    destination: string
    expectedReturnAt: string
    emergencyContactPhone: string | null
    hiker: { name: string; surname: string | null; phoneNumber: string | null }
  }
}

const fullName = (alert: Alert) => `${alert.hike.hiker.name} ${alert.hike.hiker.surname}`

async function unreadAlerts(request: APIRequestContext): Promise<Alert[]> {
  const res = await request.get(ALERTS)
  expect(res.status()).toBe(200)
  return res.json()
}

const seededAlerts = (alerts: Alert[]) =>
  alerts.filter((alert) => fullName(alert) in SEEDED)

const banner = (page: Page) => page.getByRole('region', { name: /is overdue$/ })
const badge = (page: Page) => page.getByRole('button', { name: /^\d+ overdue hikers?$/ })

async function newStaffPage(browser: Browser, user: { email: string; password: string }) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await logIn(page, user.email, user.password)
  return page
}

test.describe('MH-24: staff are alerted about overdue hikers', () => {
  // Filled by the first test, which waits for the scheduler
  let alerts: Alert[] = []
  // Hikers in the order the staff handle them below
  let first: SeededHiker
  let second: SeededHiker

  // The seeded hikes can be used once: on a database seeded for an earlier run
  // they are already completed. Then the whole group is skipped locally, while
  // CI, which always starts from a new database, fails.
  test.beforeAll(async ({ playwright, baseURL }) => {
    const staff = await playwright.request.newContext({ baseURL })
    try {
      await apiLogIn(staff, EMPLOYEE)
      const hikes: { destination: string; completedAt: string | null }[] = await (
        await staff.get('/api/v1/hikes')
      ).json()
      const fresh = Object.values(SEEDED).every((seeded) =>
        hikes.some((hike) => hike.destination === seeded.destination && hike.completedAt === null),
      )
      if (!process.env.CI && !process.env.E2E_SHARD_ID) test.skip(!fresh, 'Needs a freshly seeded database: npm run db:init && npm run db:seed')
      expect(fresh, 'the seeded overdue hikes must still be on the mountain').toBe(true)
    } finally {
      await staff.dispose()
    }
  })

  test('only staff can read the alerts, which arrive 2 hours after the expected return', async ({
    playwright,
    baseURL,
  }) => {
    // The isolated seed is due immediately; retain the legacy seed allowance.
    const isolated = !!process.env.E2E_SHARD_ID
    test.setTimeout(isolated ? 45_000 : 4 * 60 * 1000)
    const guest = await playwright.request.newContext({ baseURL })
    const hiker = await playwright.request.newContext({ baseURL })
    const staff = await playwright.request.newContext({ baseURL })
    try {
      expect((await guest.get(ALERTS)).status()).toBe(401)
      await apiLogIn(hiker, SEEDED['Mario Rossi'])
      expect((await hiker.get(ALERTS)).status()).toBe(403)

      await apiLogIn(staff, EMPLOYEE)
      await expect
        .poll(async () => seededAlerts(await unreadAlerts(staff)).length, {
          timeout: isolated ? 30_000 : 3 * 60 * 1000,
          intervals: isolated ? [250, 500, 1000] : [5000],
        })
        .toBe(2)
      alerts = seededAlerts(await unreadAlerts(staff))

      for (const alert of alerts) {
        const seeded = SEEDED[fullName(alert) as SeededHiker]
        expect(alert.hike.destination).toBe(seeded.destination)
        // the first alert, 2 hours late (MH-24)
        expect(alert.sequenceNumber).toBe(1)
        expect(Date.parse(alert.hike.expectedReturnAt)).toBeLessThanOrEqual(Date.now() - 2 * 60 * 60 * 1000)
      }
    } finally {
      await Promise.all([guest.dispose(), hiker.dispose(), staff.dispose()])
    }
  })

  test('a staff member sees a banner that does not block the page', async ({ page }) => {
    await logIn(page, EMPLOYEE.email, EMPLOYEE.password)

    await expect(badge(page)).toHaveAccessibleName('2 overdue hikers')
    await expect(banner(page)).toBeVisible()
    await expect(banner(page)).toContainText('2 hours late')
    await expect(banner(page)).toContainText('+1 more overdue hiker')
    first = (await banner(page).getByRole('heading').innerText()).replace(/ is overdue$/, '') as SeededHiker
    expect(Object.keys(SEEDED)).toContain(first)
    second = (Object.keys(SEEDED) as SeededHiker[]).find((name) => name !== first)!
    await expect(banner(page)).toContainText(SEEDED[first].destination)

    await clickNavMenuItem(page, 'Manage', 'Manage slots')
    await expect(page.getByRole('heading', { name: 'Slots and tables' })).toBeVisible()
    await expect(banner(page)).toBeVisible()
  })

  test('Active hikes marks both hikers as overdue', async ({ page }) => {
    await logIn(page, EMPLOYEE.email, EMPLOYEE.password)
    await page.getByRole('link', { name: 'Active hikes' }).click()

    const onHikeNow = page.getByRole('region', { name: 'On a hike now' })
    for (const seeded of Object.values(SEEDED)) {
      const card = onHikeNow.getByRole('listitem').filter({ hasText: seeded.destination })
      await expect(card).toContainText(/Overdue · \dh/)
    }
  })

  test("'Remind me later' shows the next hiker, and the badge brings it back", async ({ page }) => {
    await logIn(page, EMPLOYEE.email, EMPLOYEE.password)
    await expect(banner(page)).toHaveAccessibleName(`${first} is overdue`)

    await page.getByRole('button', { name: 'Remind me later' }).click()
    await expect(banner(page)).toHaveAccessibleName(`${second} is overdue`)
    await page.getByRole('button', { name: 'Remind me later' }).click()
    await expect(banner(page)).toHaveCount(0)
    await expect(badge(page)).toHaveAccessibleName('2 overdue hikers')

    await badge(page).click()
    await expect(banner(page)).toHaveAccessibleName(`${first} is overdue`)
  })

  test("'OK, I'm on it' hides the alert for the whole staff", async ({ page, browser }) => {
    await logIn(page, EMPLOYEE.email, EMPLOYEE.password)
    await expect(banner(page)).toHaveAccessibleName(`${first} is overdue`)

    await page.getByRole('button', { name: "OK, I'm on it" }).click()
    await expect(banner(page)).toHaveAccessibleName(`${second} is overdue`)
    await expect(badge(page)).toHaveAccessibleName('1 overdue hiker')

    // Saved on the server: gone after a reload...
    await page.reload()
    await expect(banner(page)).toHaveAccessibleName(`${second} is overdue`)
    await expect(banner(page)).not.toContainText('more overdue')

    // ...and for another staff member too
    const warden = await newStaffPage(browser, WARDEN)
    try {
      await expect(badge(warden)).toHaveAccessibleName('1 overdue hiker')
      await expect(banner(warden)).toHaveAccessibleName(`${second} is overdue`)
    } finally {
      await warden.context().close()
    }
  })

  test('the safe arrival of the hiker ends the alerts', async ({ page, browser }) => {
    // The hiker confirms the arrival from My hikes (MH-22)
    await logIn(page, SEEDED[second].email, SEEDED[second].password)
    await page.goto('/my-hikes')
    const inProgress = page.getByRole('tabpanel', { name: 'Hikes in progress' })
    await inProgress
      .getByRole('listitem')
      .filter({ hasText: SEEDED[second].destination })
      .getByRole('button', { name: 'Hike completed' })
      .click()
    await expect(page.getByRole('status')).toContainText('Safe arrival confirmed')

    const staff = await newStaffPage(browser, EMPLOYEE)
    try {
      expect(seededAlerts(await unreadAlerts(staff.request))).toEqual([])
      await expect(banner(staff)).toHaveCount(0)
      await expect(badge(staff)).toHaveCount(0)

      // Staff also get a pop-up confirming that the emergency is solved (MH-24)
      const solved = staff.getByRole('region', {
        name: `Emergency solved: ${second} returned safely`,
      })
      await expect(solved).toBeVisible()
      await expect(solved).toContainText(SEEDED[second].destination)
      const pendingSolved = await staff.request.get(`${ALERTS}/resolved`)
      expect(pendingSolved.status()).toBe(200)
      expect(await pendingSolved.json()).toEqual([
        expect.objectContaining({ hikeId: expect.any(Number) }),
      ])

      // In Active hikes the hike is over and no longer overdue
      await staff.getByRole('link', { name: 'Active hikes' }).click()
      const past = staff.getByRole('region', { name: 'Past' })
      const card = past.getByRole('listitem').filter({ hasText: SEEDED[second].destination })
      await expect(card).toBeVisible()
      await expect(card).not.toContainText('Overdue')

      // Acknowledging it hides it for the whole staff and survives a reload
      await staff.getByRole('button', { name: 'OK, got it' }).click()
      await expect(solved).toHaveCount(0)
      const solvedAfter = await staff.request.get(`${ALERTS}/resolved`)
      expect(await solvedAfter.json()).toEqual([])
      await staff.reload()
      await expect(staff.getByRole('region', { name: /^Emergency solved/ })).toHaveCount(0)
    } finally {
      await staff.context().close()
    }
  })

  test('hikers never see the staff alerts', async ({ page }) => {
    await logIn(page, SEEDED[first].email, SEEDED[first].password)
    await expect(page).toHaveURL(/\/booking/)
    await expect(banner(page)).toHaveCount(0)
    await expect(badge(page)).toHaveCount(0)
  })
})
