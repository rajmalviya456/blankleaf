import { expect, test } from '@playwright/test'
import {
  clearAllData,
  fillBackupPassword,
  importFiles,
  newNote,
  openApp,
  openSettings,
  tabs,
} from './helpers'

test('encrypted export, clear all data, import with the password: every note comes back', async ({
  page,
}) => {
  await openApp(page)
  await newNote(page, 'note one')
  await newNote(page, 'note two')

  const settings = await openSettings(page)
  const downloadPromise = page.waitForEvent('download')
  await settings.getByRole('button', { name: 'Back up…' }).click()
  await fillBackupPassword(page, 'tulip river 42', 'Back up with password')
  const download = await downloadPromise
  const { readFileSync } = await import('node:fs')
  const saved = readFileSync(await download.path(), 'utf8')
  expect(saved).toContain('"encrypted"')
  expect(saved).not.toContain('note one')
  expect(download.suggestedFilename()).toMatch(/^blankleaf-backup-\d{4}-\d{2}-\d{2}\.json$/)
  const file = await download.path()

  await clearAllData(settings)
  await expect(tabs(page)).toHaveText(['Welcome'])

  await importFiles(page, file)
  const dialog = page.getByRole('dialog', { name: 'Import backup' })
  await dialog.getByLabel('Backup password').fill('wrong')
  await dialog.getByRole('button', { name: 'Open backup' }).click()
  await expect(dialog).toContainText('That password isn’t right. Try again.')
  await dialog.getByLabel('Backup password').fill('tulip river 42')
  await dialog.getByRole('button', { name: 'Open backup' }).click()
  await expect(dialog).toContainText('new')
  await dialog.getByRole('button', { name: 'Import' }).click()
  await expect(dialog).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  await page
    .getByRole('navigation', { name: 'Sidebar' })
    .getByRole('button', { name: 'Notes' })
    .click()
  const list = page.getByRole('list', { name: 'Notes' })
  await expect(list.getByText('note one')).toBeVisible()
  await expect(list.getByText('note two')).toBeVisible()
})
