import { expect, test } from '@playwright/test'
import { fillBackupPassword, newNote, openApp, openSettings } from './helpers'

// Only Chromium browsers have folder access (showDirectoryPicker). Safari and Firefox never offer
// a folder, so there is nothing to test there.
test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium has showDirectoryPicker')

test.beforeEach(async ({ context }) => {
  // A real folder handle, from the browser's private file system.
  await context.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle('Backups', { create: true }),
    })
  })
})

test('keeps an encrypted backup in the chosen folder, and remembers it', async ({ page }) => {
  await openApp(page)
  await newNote(page, 'safe in the folder')
  const settings = await openSettings(page)
  await settings.getByRole('button', { name: 'Choose folder…' }).click()
  await fillBackupPassword(page, 'tulip river 42', 'Turn on encrypted backup')
  await expect(settings).toContainText('Saving to “Backups”, encrypted')

  const read = () =>
    page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('Backups')
      // Each browser saves under its own id: blankleaf-backup-latest-<id>.json.
      for await (const name of dir.keys())
        if (/^blankleaf-backup-latest-[a-z0-9]+\.json$/.test(name))
          return (await (await dir.getFileHandle(name)).getFile()).text()
      return ''
    })
  await expect.poll(read).toContain('"encrypted"')
  expect(await read()).not.toContain('safe in the folder')

  await page.reload()
  await expect(await openSettings(page)).toContainText('Saving to “Backups”')
})
