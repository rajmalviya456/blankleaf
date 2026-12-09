import { expect, test } from '@playwright/test'
import { openLibrary, openNoteMenu, openPhoneApp } from './helpers'

test('tags on a phone: add from the note menu, filter in the Library', async ({ page }) => {
  await openPhoneApp(page)
  const menu = await openNoteMenu(page)
  await menu.getByRole('button', { name: 'Tags…' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Tags' })
  await expect(sheet).toHaveAttribute('data-surface', 'sheet')
  await sheet.getByRole('textbox', { name: 'Add a tag' }).fill('ideas')
  await sheet.getByRole('button', { name: 'Done' }).tap()
  await expect(sheet).toBeHidden()
  await openLibrary(page)
  const chip = page.getByRole('button', { name: 'ideas, 1 note' })
  await chip.tap()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  const wide = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(wide).toBeLessThanOrEqual(390)
})
