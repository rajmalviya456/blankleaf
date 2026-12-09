import { expect, test } from '@playwright/test'
import { openNoteMenu, openPhoneApp } from './helpers'

test('exports a Word document from the phone menu', async ({ page }) => {
  await openPhoneApp(page)
  const menu = await openNoteMenu(page)
  const wait = page.waitForEvent('download')
  await menu.getByRole('button', { name: 'Download as Word (.docx)' }).tap()
  expect((await wait).suggestedFilename()).toMatch(/\.docx$/)
})
