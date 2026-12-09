import { expect, test } from '@playwright/test'
import { noteBar, openPhoneApp, seriousViolations } from './helpers'

for (const scheme of ['light', 'dark'] as const) {
  test(`no serious axe violations on phone screens (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await openPhoneApp(page)
    expect(await seriousViolations(page)).toEqual([])
    await noteBar(page)
      .getByRole('button', { name: /^Open tabs:/ })
      .tap()
    await expect(page.getByRole('dialog', { name: 'Open tabs' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Open tabs' })).toBeHidden()
    await noteBar(page).getByRole('button', { name: 'Library' }).tap()
    await expect(page.getByRole('dialog', { name: 'Library' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
    await page.getByRole('button', { name: 'Close Library' }).tap()
    await expect(page.getByRole('dialog', { name: 'Library' })).toBeHidden()
    await noteBar(page).getByRole('button', { name: 'Note menu' }).tap()
    await expect(page.getByRole('dialog', { name: 'Note menu' })).toBeVisible()
    expect(await seriousViolations(page)).toEqual([])
  })
}
