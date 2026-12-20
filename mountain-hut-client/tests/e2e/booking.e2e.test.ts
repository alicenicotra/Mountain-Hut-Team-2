import { test, expect } from '@playwright/test'

import { bookTable, registerAndLoginHiker } from '../utils.ts'

test('hiker logs in and books a table', async ({ page }) => {
  await registerAndLoginHiker(page)
  await expect(page.getByRole('heading', { name: 'Book a table' })).toBeVisible()

  // pick tomorrow (the seed always creates slots for tomorrow)
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  await bookTable(page, { date: tomorrow, slot: /19:00/, partySize: 2 })

  await expect(page.getByText('2 people')).toBeVisible()
})
