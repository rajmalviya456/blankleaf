import { expect, test } from '@playwright/test'
import { openApp, seriousViolations } from './helpers'

for (const scheme of ['light', 'dark'] as const) {
  test(`no serious axe violations on main screen (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await openApp(page)
    await page
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('button', { name: 'Notes' })
      .click()
    expect(await seriousViolations(page)).toEqual([])
  })
}
