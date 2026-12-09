import { expect, test } from '@playwright/test'
import { openNoteMenu, openPhoneApp } from './helpers'

test('on a phone: set a word goal', async ({ page }) => {
  await openPhoneApp(page)
  const menu = await openNoteMenu(page)
  await menu.getByRole('button', { name: 'Set word goal…' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Word goal' })
  await expect(sheet).toHaveAttribute('data-surface', 'sheet')
  await sheet.getByLabel('Target words').fill('100')
  await sheet.getByRole('button', { name: 'Save' }).tap()
  await expect(sheet).toBeHidden()
})
