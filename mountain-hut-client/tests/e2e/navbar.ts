import type { Page } from '@playwright/test'

export async function clickNavMenuItem(page: Page, menu: 'Manage' | 'User menu', item: string) {
  await page.getByRole('button', { name: menu, exact: true }).click()
  await page.getByRole('menu', { name: menu }).getByRole('menuitem', { name: item, exact: true }).click()
}
