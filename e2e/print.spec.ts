import { expect, test, type Page } from '@playwright/test'
import { editor, openApp, statusBar, tabs } from './helpers'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    window.print = () => {
      ;(window as unknown as { printed: number }).printed =
        ((window as unknown as { printed?: number }).printed ?? 0) + 1
    }
  })
})

const LINES = Array.from({ length: 150 }, (_, i) => `line ${i + 1}`).join('\n')
const printedCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { printed?: number }).printed)

async function noteWith(page: Page, text: string) {
  await page.getByRole('button', { name: 'New note' }).first().click()
  await editor(page).click()
  await page.keyboard.insertText(text)
  await expect(editor(page)).toContainText(text.split('\n')[0])
}

/** As the browser's own Print does: the page right after "beforeprint" is what goes on paper. */
const browserPrints = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'))
    return document.getElementById('print-root')?.textContent ?? null
  })

test('the browser’s own Print prints the whole note, not one screenful of the app', async ({
  page,
}) => {
  await openApp(page)
  await noteWith(page, LINES)
  expect(await browserPrints(page)).toBe(LINES)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('#root')).toBeHidden()
  await expect(page.locator('#print-root')).toBeVisible()
  await page.emulateMedia({ media: 'screen' })
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect(page.locator('#print-root')).toHaveCount(0)
  // The browser is printing already: no second print dialog.
  expect(await printedCount(page)).toBeUndefined()
})

test('with no print view, the app’s bars stay off paper and the page grows', async ({ page }) => {
  await openApp(page)
  await noteWith(page, 'some words')
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('toolbar', { name: 'Editor toolbar' })).toBeHidden()
  await expect(page.getByRole('tablist', { name: 'Open notes' })).toBeHidden()
  await expect(statusBar(page)).toBeHidden()
  const overflow = await page.evaluate(() => [
    getComputedStyle(document.documentElement).overflow,
    getComputedStyle(document.body).overflow,
    getComputedStyle(document.getElementById('root')!).overflow,
  ])
  expect(overflow).toEqual(['visible', 'visible', 'visible'])
})

test('a locked note prints nothing of its text, by any Print', async ({ page }) => {
  const password = 'correct horse battery'
  await openApp(page)
  await noteWith(page, 'launch code 7741')
  await tabs(page).last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Lock with password…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Lock with password' })
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await dialog.getByLabel('Repeat password').fill(password)
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Lock note' }).click()
  await expect(dialog).toBeHidden()
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.keyboard.press('Enter')
  await expect(editor(page)).toContainText('launch code 7741')

  expect(await browserPrints(page)).toBeNull()
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('#root')).toBeHidden()
  await expect(editor(page)).toBeHidden()
})

test('Markdown prints at 11pt, long links wrap and a wide formula fits the page', async ({
  page,
}) => {
  await openApp(page)
  const url = `https://example.com/${'a-very-long-path-segment/'.repeat(12)}end`
  await noteWith(page, `# Trip\n\nSee ${url} first.\n\n$$\n${'x + '.repeat(80)}y\n$$`)
  await statusBar(page)
    .getByRole('button', { name: /^Format:/ })
    .click()
  await page.getByRole('menuitemradio', { name: 'Markdown' }).click()
  await page.getByRole('button', { name: 'Print or save as PDF…' }).click()
  await expect.poll(() => printedCount(page)).toBe(1)
  await page.emulateMedia({ media: 'print' })
  const preview = page.locator('#print-root .md-preview')
  // 11pt is 14.67px, whatever the text size on screen.
  await expect(preview).toHaveCSS('font-size', /^14\.6\d*px$/)
  await expect(page.locator('#print-root .katex-display')).toHaveCSS('overflow', 'visible')
  // The link wraps inside the page, and the formula, which browsers can't break across lines,
  // is drawn smaller to fit it.
  const link = page.locator('#print-root .md-preview p', { hasText: 'See' })
  expect(await link.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  const fit = await page.locator('#print-root .katex-display').evaluate((box) => {
    const math = box.querySelector('math')!
    const parts = [...math.querySelectorAll('*')].map((e) => e.getBoundingClientRect())
    const page = box.getBoundingClientRect()
    return {
      left: Math.min(...parts.map((r) => r.left)) - page.left,
      right: page.right - Math.max(...parts.map((r) => r.right)),
      shrunk: parseFloat(getComputedStyle(math).fontSize) < 14.6,
    }
  })
  expect(fit.shrunk).toBe(true)
  expect(fit.left).toBeGreaterThanOrEqual(-0.5)
  expect(fit.right).toBeGreaterThanOrEqual(-0.5)
})

test('a share link’s page prints the note’s whole text', async ({ page, context }) => {
  // Sharing inside the browser (two tabs over BroadcastChannel), as in share.spec.
  await context.addInitScript(() => localStorage.setItem('blankleaf:share-transport', 'channel'))
  await openApp(page)
  await noteWith(page, LINES)
  await page.getByRole('button', { name: 'Share note' }).click()
  const dialog = page.getByRole('dialog', { name: /share/i })
  await dialog.getByRole('switch', { name: /protect with password/i }).click()
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const link = await dialog.getByRole('textbox', { name: 'Link' }).inputValue()
  const other = await context.newPage()
  await other.goto(link)
  await expect(other.getByRole('textbox', { name: 'Shared note' })).toContainText('line 1')
  await other.emulateMedia({ media: 'print' })
  await expect(other.getByRole('banner')).toBeHidden()
  await expect(other.locator('.cm-editor')).toBeHidden()
  await expect(other.locator('pre').filter({ hasText: 'line 150' })).toBeVisible()
})
