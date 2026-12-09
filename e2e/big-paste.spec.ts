import { expect, test } from '@playwright/test'
import { editor, newNote, openApp, statusBar } from './helpers'

test('pasting a 10MB log keeps the editor responsive', async ({ page }) => {
  await openApp(page)
  const line = '2026-11-16 12:00:00 INFO request handled in 12ms path=/api/items\n'
  await newNote(page, line.repeat(Math.ceil((10 * 1024 * 1024) / line.length)), { by: 'paste' })
  await expect(statusBar(page)).toContainText('colours off', { timeout: 15_000 })

  const started = Date.now()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('Z')
  await expect(editor(page)).toContainText('Z')
  expect(Date.now() - started).toBeLessThan(1500)
})
