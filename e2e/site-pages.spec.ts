import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { HOME_URL, PAGES } from '../site/pages'
import { openApp, scanner } from './helpers'

test.use({ serviceWorkers: 'allow' })

for (const page_ of PAGES)
  test(`${page_.slug} is readable and leads to the app`, async ({ page }) => {
    const res = await page.goto(`${page_.slug}/`)
    expect(res?.status()).toBe(200)
    await expect(page).toHaveTitle(page_.title)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(page_.h1)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      const axe = await scanner(page).analyze()
      expect(axe.violations.map((v) => v.id)).toEqual([])
    }
    await page.getByRole('link', { name: 'Open Blankleaf' }).first().click()
    await expect(page.locator('.cm-editor')).toBeVisible()
  })

test('the build names the site address the domain serves', () => {
  expect(readFileSync('dist/CNAME', 'utf8').trim()).toBe(new URL(HOME_URL).host)
  const html = readFileSync('dist/index.html', 'utf8')
  expect(html).not.toContain('%SITE_URL%')
  expect(html).toContain(`<link rel="canonical" href="${HOME_URL}"`)
})

test('once the app is installed, landing pages, the sitemap and robots.txt still load', async ({
  page,
}) => {
  await openApp(page)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true)
  await page.goto('faq/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Frequently asked questions')
  const map = await page.goto('sitemap.xml')
  expect(await map?.text()).toContain(`${HOME_URL}faq/</loc>`)
  const robots = await page.goto('robots.txt')
  expect(robots?.status()).toBe(200)
  expect(await robots?.text()).toContain(`Sitemap: ${HOME_URL}sitemap.xml`)
})

// Text widths differ by system font (Linux's default is much wider than macOS's), so the layout
// is also checked with artificially wide letters: it must not depend on the machine's fonts.
for (const [width, spacing] of [
  [320, '0'],
  [390, '0'],
  [320, '0.08em'],
  [390, '0.08em'],
] as const)
  test(`pages fit a ${width}px phone screen (letter spacing ${spacing})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    for (const p of PAGES) {
      await page.goto(`${p.slug}/`)
      await page.addStyleTag({ content: `*{letter-spacing:${spacing}!important}` })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
      // One-row header, with breathing room before the heading.
      const bar = (await page.locator('header').boundingBox())!
      const h1 = (await page.getByRole('heading', { level: 1 }).boundingBox())!
      expect(bar.height).toBeLessThanOrEqual(72)
      expect(h1.y - (bar.y + bar.height)).toBeGreaterThanOrEqual(24)
    }
  })
