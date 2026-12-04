import { expect, test, type Locator, type Page } from '@playwright/test'
import { openApp, runCommand, settle, statusBar, tabs } from './helpers'

const ITEMS = '[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option]'

/** Notes, made in one go (typing each takes long): files picked in Settings → Import. */
async function addNotes(page: Page, texts: string[]) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const chooser = page.waitForEvent('filechooser')
  await settings.getByRole('button', { name: 'Import…' }).click()
  await (
    await chooser
  ).setFiles(
    texts.map((t, i) => ({
      name: `Note ${i}.md`,
      mimeType: 'text/markdown',
      buffer: Buffer.from(t),
    })),
  )
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await expect(tabs(page)).toHaveCount(texts.length + 1)
}

/** The popup just opened: the menu, list or panel that floats beside what opened it. */
const popup = (page: Page) =>
  page.locator('[data-radix-popper-content-wrapper] > *, [role=listbox]').last()

/** It's on screen, and its last item can be scrolled to with the mouse wheel. */
async function everyItemReachable(page: Page, menu: Locator) {
  const SIZE = page.viewportSize()!
  await expect(menu).toBeVisible()
  // Measured once it has finished opening (it grows in).
  await settle(page)
  const box = (await menu.boundingBox())!
  expect(box.y, 'menu starts on screen').toBeGreaterThanOrEqual(-1)
  expect(box.y + box.height, 'menu ends on screen').toBeLessThanOrEqual(SIZE.height + 1)
  const last = menu.locator(ITEMS).last()
  // The wheel, as a person would, until the last item shows (Linux WebKit can drop a wheel
  // that comes the moment a menu appears).
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40))
  await expect
    .poll(
      async () => {
        const b = await last.boundingBox()
        if (b && b.y >= box.y - 1 && b.y + b.height <= box.y + box.height + 1) return true
        await page.mouse.wheel(0, 600)
        return false
      },
      { message: 'last item scrolled into view', timeout: 10_000 },
    )
    .toBe(true)
}

// A laptop screen zoomed in: WCAG 1.4.10 asks content to work 256 CSS pixels tall, and further
// zoom leaves less.
for (const height of [256, 180]) {
  const SIZE = { width: 800, height }
  test.describe(`menus at ${height}px tall`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(SIZE)
      await openApp(page)
    })

    test('a tab’s menu', async ({ page }) => {
      await tabs(page).first().click({ button: 'right' })
      await everyItemReachable(page, page.getByRole('menu'))
    })

    test('a note’s menu in the list', async ({ page }) => {
      await page
        .getByRole('navigation', { name: 'Sidebar' })
        .getByRole('button', { name: 'Notes' })
        .click()
      await page
        .getByRole('list', { name: 'Notes' })
        .getByRole('button')
        .first()
        .click({ button: 'right' })
      await everyItemReachable(page, page.getByRole('menu'))
    })

    test('the status bar’s More note settings', async ({ page }) => {
      await statusBar(page).getByRole('button', { name: 'More note settings' }).click()
      await everyItemReachable(page, page.getByRole('menu'))
    })

    test('the format picker', async ({ page }) => {
      await statusBar(page)
        .getByRole('button', { name: /^Format:/ })
        .click()
      await everyItemReachable(page, page.getByRole('menu'))
    })

    test('More tools', async ({ page }) => {
      await page.getByRole('button', { name: 'More tools' }).click()
      await everyItemReachable(page, page.getByRole('menu'))
    })

    test('Sort notes and New from template', async ({ page }) => {
      await page
        .getByRole('navigation', { name: 'Sidebar' })
        .getByRole('button', { name: 'Notes' })
        .click()
      await page.getByRole('button', { name: 'Sort notes' }).click()
      await everyItemReachable(page, page.getByRole('menu'))
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'New from template' }).click()
      await everyItemReachable(page, page.getByRole('menu'))
    })

    test('All open tabs, with many', async ({ page }) => {
      await addNotes(
        page,
        Array.from({ length: 20 }, (_, i) => `Note ${i}`),
      )
      await page.getByRole('button', { name: 'All open tabs' }).click()
      await everyItemReachable(page, page.getByRole('menu'))
    })

    test('Linked from, with many', async ({ page }) => {
      await addNotes(page, [
        'Target',
        ...Array.from({ length: 15 }, (_, i) => `Link ${i} [[Note 0]]`),
      ])
      await tabs(page).filter({ hasText: 'Note 0' }).click()
      await statusBar(page)
        .getByRole('button', { name: /^Linked from/ })
        .click()
      await everyItemReachable(page, popup(page))
    })

    test('the outline of a long note', async ({ page }) => {
      await addNotes(page, [
        Array.from({ length: 30 }, (_, i) => `# Heading ${i}\n\ntext`).join('\n\n'),
      ])
      await tabs(page).filter({ hasText: 'Note 0' }).click()
      await page.getByRole('button', { name: 'Outline' }).click()
      await everyItemReachable(page, page.getByRole('menu'))
    })

    test('a choice in Settings', async ({ page }) => {
      await runCommand(page, 'Settings')
      const box = page.getByRole('dialog', { name: 'Settings' }).getByRole('combobox')
      await box.last().scrollIntoViewIfNeeded()
      await box.last().click()
      await everyItemReachable(page, page.getByRole('listbox'))
    })
  })
}
