import { expect, test, type BrowserContext } from '@playwright/test'
import {
  createShareLink,
  newNote,
  openApp,
  seriousViolations,
  tabs,
  useChannelShare,
} from './helpers'

test.beforeEach(({ context }) => useChannelShare(context))

async function openLink(context: BrowserContext, link: string) {
  const page = await context.newPage()
  await page.goto(link)
  // A shared note must stay out of search results.
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'noindex, nofollow, noarchive',
  )
  return page
}

test('share with password: open in a second tab, enter password, save', async ({
  page,
  context,
}) => {
  await openApp(page)
  await newNote(page, 'meeting notes\nship the sidebar')
  const { link, password } = await createShareLink(page, { password: true })
  expect(link).toMatch(/#\/s\/[\w-]{43}\.[0-9a-z]+\.p$/)

  const other = await openLink(context, link)
  await expect(other.getByRole('heading', { name: /password-protected/i })).toBeVisible()
  await expect(other).not.toHaveURL(/#\/s\//) // key removed from the address bar
  await other.getByPlaceholder('Password').fill(password!)
  await other.getByRole('button', { name: 'Open note' }).click()
  await expect(other.getByRole('textbox', { name: 'Shared note' })).toContainText(
    'ship the sidebar',
  )
  await expect(other.locator('[data-banner]')).toContainText(/expires in \d+:\d\d/)
  await expect(other.locator('.cm-lineNumbers')).toBeVisible()

  await other.getByRole('button', { name: 'Save to my notes' }).click()
  await expect(tabs(other).filter({ hasText: 'meeting notes (shared)' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
})

test('wrong password then right password', async ({ page, context }) => {
  await openApp(page)
  await newNote(page, 'secret')
  const { link, password } = await createShareLink(page, { password: true })
  const other = await openLink(context, link)
  await expect(other.getByText('That password isn’t right. Try again.')).toHaveCount(0)
  await other.getByPlaceholder('Password').fill('not-the-password')
  await other.getByRole('button', { name: 'Open note' }).click()
  await expect(other.getByText('That password isn’t right. Try again.')).toBeVisible()
  await other.getByPlaceholder('Password').fill(password!.replace(/-/g, ''))
  await other.getByRole('button', { name: 'Open note' }).click()
  await expect(other.getByRole('textbox', { name: 'Shared note' })).toContainText('secret')
})

test('stop sharing makes the link say stopped', async ({ page, context }) => {
  await openApp(page)
  await newNote(page, 'temporary')
  const { dialog, link } = await createShareLink(page, { password: false })
  await dialog.getByRole('button', { name: 'Stop sharing' }).click()
  const other = await openLink(context, link)
  await expect(other.getByRole('heading', { name: /stopped sharing/i })).toBeVisible()
})

test('expired link shows expired without connecting', async ({ context }) => {
  const page = await openLink(context, `./#/s/${'A'.repeat(43)}.1.n`)
  await expect(page.getByRole('heading', { name: /has expired/i })).toBeVisible()
})

test('active shares indicator lists the share and its countdown ticks', async ({ page }) => {
  await openApp(page)
  await newNote(page, 'indicator test')
  const { dialog } = await createShareLink(page, { password: false })
  await dialog.getByRole('button', { name: 'Done' }).click()
  const indicator = page.getByRole('button', { name: /sharing 1 note/i })
  const first = await indicator.textContent()
  await expect(indicator).not.toHaveText(first!, { timeout: 3000 })
  await indicator.click()
  await expect(page.getByRole('dialog', { name: 'Active shares' })).toContainText('indicator test')
})

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: share dialog and share view (${scheme})`, async ({ page, context }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await openApp(page)
    await newNote(page, 'a11y check')
    await page.getByRole('button', { name: 'Share note' }).click()
    expect(await seriousViolations(page)).toEqual([])
    const { link } = await (async () => {
      const dialog = page.getByRole('dialog', { name: /share/i })
      await dialog.getByRole('button', { name: 'Create link' }).click()
      return { link: await dialog.getByRole('textbox', { name: 'Link' }).inputValue() }
    })()
    const other = await openLink(context, link)
    await other.emulateMedia({ colorScheme: scheme })
    await expect(other.getByRole('heading', { name: /password-protected/i })).toBeVisible()
    expect(await seriousViolations(other)).toEqual([])
  })
}

test('copy puts the shared note on the clipboard without downloading', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'only Chromium lets a test read the clipboard')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openApp(page)
  await newNote(page, 'packing list\nsocks\ncharger')
  const { link } = await createShareLink(page, { password: false })
  const other = await openLink(context, link)
  await expect(other.getByRole('textbox', { name: 'Shared note' })).toContainText('charger')
  const downloads: unknown[] = []
  other.on('download', (d) => downloads.push(d))
  await other.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(other.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await other.evaluate(() => navigator.clipboard.readText())).toBe(
    'packing list\nsocks\ncharger',
  )
  expect(downloads).toHaveLength(0)
  await other.screenshot({ path: test.info().outputPath('shared-copy.png') })
})
