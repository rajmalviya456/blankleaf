import AxeBuilder from '@axe-core/playwright'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { newNote, openApp } from './helpers'

// Keep sharing inside the browser (two tabs over BroadcastChannel) — no public PeerJS in CI.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem('blankleaf:share-transport', 'channel'))
})

const serious = async (p: Page) =>
  (
    await new AxeBuilder({ page: p }).disableRules(['scrollable-region-focusable']).analyze()
  ).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)

/** Every axe problem, whatever its impact, the note's scroller included. */
const all = async (p: Page) =>
  (await new AxeBuilder({ page: p }).analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
  )

async function share(page: Page, context: BrowserContext, text: string, password: boolean) {
  await openApp(page)
  await newNote(page, text)
  await page.getByRole('button', { name: 'Share note' }).click()
  const dialog = page.getByRole('dialog', { name: /share/i })
  if (!password) await dialog.getByRole('switch', { name: /protect with password/i }).click()
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const link = await dialog.getByRole('textbox', { name: 'Link' }).inputValue()
  const other = await context.newPage()
  await other.goto(link)
  return other
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the opened note takes focus to its heading and passes axe (${scheme})`, async ({
    page,
    context,
  }) => {
    const other = await share(page, context, 'focus lands here', false)
    await other.emulateMedia({ colorScheme: scheme })
    await expect(other.getByRole('textbox', { name: 'Shared note' })).toContainText(
      'focus lands here',
    )
    await expect(other.getByRole('heading', { level: 1 })).toBeFocused()
    await expect(other.getByRole('status')).toHaveText('Shared note opened')
    expect(await serious(other)).toEqual([])
  })
}

test('a wrong password is read out with the password field, which keeps focus', async ({
  page,
  context,
}) => {
  const other = await share(page, context, 'secret', true)
  const field = other.getByPlaceholder('Password')
  await field.fill('not-the-password')
  await other.getByRole('button', { name: 'Open note' }).click()
  await expect(other.getByRole('alert')).toHaveText('That password isn’t right. Try again.')
  await expect(field).toHaveAccessibleDescription('That password isn’t right. Try again.')
  await expect(field).toBeFocused()
})

test('the cut-off link card passes axe', async ({ page }) => {
  await page.goto('./#/s/AAAA')
  const heading = page.getByRole('heading', { name: /incomplete/i })
  await expect(heading).toBeFocused()
  // A place to read from, not a control: no focus ring around the title.
  await expect(heading).toHaveCSS('outline-style', 'none')
  expect(await serious(page)).toEqual([])
})

test('the shared sample note: tasks are named, and the note can be reached and read by keyboard', async ({
  page,
  context,
}) => {
  // The sample note: Markdown with a checklist, shown as a preview.
  await openApp(page)
  await page.getByRole('button', { name: 'Share note' }).click()
  const dialog = page.getByRole('dialog', { name: /share/i })
  await dialog.getByRole('switch', { name: /protect with password/i }).click()
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const other = await context.newPage()
  // Short enough that the note has to scroll.
  await other.setViewportSize({ width: 1000, height: 400 })
  await other.goto(await dialog.getByRole('textbox', { name: 'Link' }).inputValue())
  await expect(other.getByRole('checkbox', { name: 'Open Blankleaf' })).toBeDisabled()
  const scroller = other.getByRole('main', { name: 'Shared note' })
  await expect(scroller).toHaveAttribute('tabindex', '0')
  expect(await all(other)).toEqual([])

  // The source: its text takes focus, and Tab moves on again (no trap, nothing typed).
  await other.getByRole('button', { name: 'Show source' }).click()
  const text = other.getByRole('textbox', { name: 'Shared note' })
  await expect(text).toContainText('Welcome to Blankleaf')
  await scroller.focus()
  await other.keyboard.press('Tab')
  await expect(text).toBeFocused()
  await expect(text.locator('xpath=ancestor::*[contains(@class,"cm-editor")]')).toHaveCSS(
    'outline-style',
    'solid',
  )
  const scrolled = () =>
    other.evaluate(
      () =>
        (document.querySelector('main')?.scrollTop ?? 0) +
        (document.querySelector('.cm-scroller')?.scrollTop ?? 0),
    )
  expect(await scrolled()).toBe(0)
  await other.keyboard.press('PageDown')
  await expect.poll(scrolled).toBeGreaterThan(0)
  await other.keyboard.press('Tab')
  await expect(text).not.toBeFocused()
  await expect(text).toContainText('# Welcome to Blankleaf')
  expect(await all(other)).toEqual([])
})

for (const [name, hash] of [
  ['the cut-off link card', '#/s/AAAA'],
  [
    'the password card',
    `#/s/${'A'.repeat(43)}.${(Math.ceil(Date.now() / 1000) + 3600).toString(36)}.p`,
  ],
] as const)
  test(`${name} is the page’s main landmark: nothing left outside one`, async ({ page }) => {
    await page.goto(`./${hash}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('main')).toContainText(/link|password/i)
    expect(await all(page)).toEqual([])
  })
