import { expect, test, type Locator, type Page } from '@playwright/test'
import { openApp, settle, startingWith } from './helpers'

// Where keyboard focus is, and which item a menu or list is on, has to be visible: an outline
// that stands out (3:1) from what's around it (WCAG 2.4.7, 1.4.11). And at 200% zoom every
// dialog's buttons can still be scrolled to (1.4.10).

/** WCAG contrast of two computed colours (alpha ignored: pass solid ones). */
function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = c
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map((v) => Number(v) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** The element's outline, and the solid background it's drawn against. */
const outline = (el: Locator) =>
  el.evaluate((node) => {
    const s = getComputedStyle(node)
    let behind = 'rgb(255, 255, 255)'
    for (let e = node.parentElement; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor
      if (bg.startsWith('rgb(')) {
        behind = bg
        break
      }
    }
    return {
      style: s.outlineStyle,
      width: parseFloat(s.outlineWidth),
      color: s.outlineColor,
      behind,
    }
  })

async function expectVisibleOutline(el: Locator) {
  const o = await outline(el)
  expect(o.style, 'outline style').toBe('solid')
  expect(o.width, 'outline width').toBeGreaterThanOrEqual(2)
  expect(contrast(o.color, o.behind), `${o.color} on ${o.behind}`).toBeGreaterThanOrEqual(3)
}

async function runCommand(page: Page, title: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeFocused()
  await page.keyboard.type(title)
  // Enter runs the highlighted one.
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(
    startingWith(title),
  )
  await page.keyboard.press('Enter')
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog).toBeVisible()
  return dialog
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`focus you can see (${scheme})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await openApp(page)
    })

    test('sliders show a focus ring', async ({ page }) => {
      const dialog = await openSettings(page)
      await dialog.getByRole('button', { name: 'Decrease editor font size' }).focus()
      await page.keyboard.press('Tab')
      const size = dialog.getByRole('slider', { name: 'Editor font size' })
      await expect(size).toBeFocused()
      await expectVisibleOutline(size)
      await dialog.getByRole('button', { name: 'Increase editor font size' }).focus()
      await page.keyboard.press('Tab')
      const lineHeight = dialog.getByRole('slider', { name: 'Line height' })
      await expect(lineHeight).toBeFocused()
      await expectVisibleOutline(lineHeight)
    })

    test('checkboxes show a focus ring', async ({ page }) => {
      await runCommand(page, 'Lock with password…')
      const dialog = page.getByRole('dialog', { name: /lock/i })
      await expect(dialog.getByLabel('Password', { exact: true })).toBeFocused()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      const box = dialog.getByRole('checkbox')
      await expect(box).toBeFocused()
      await expectVisibleOutline(box)
    })

    test('a select shows a focus ring', async ({ page }) => {
      const dialog = await openSettings(page)
      const select = dialog.getByRole('combobox', { name: 'New notes start as' })
      await select.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(select).toBeFocused()
      await expectVisibleOutline(select)
    })

    test('the item a menu is on is outlined, not only tinted', async ({ page }) => {
      await page.getByRole('button', { name: 'Download', exact: true }).focus()
      await page.keyboard.press('Enter')
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await page.keyboard.press('ArrowDown')
      const on = menu.locator('[role=menuitem][data-highlighted]')
      await expect(on).toHaveText('Web page (.html)')
      await expectVisibleOutline(on)
      // Only that one.
      expect((await outline(menu.getByRole('menuitem').last())).style).toBe('none')
    })

    test('the chosen option in a select list is outlined', async ({ page }) => {
      const dialog = await openSettings(page)
      await dialog.getByRole('combobox', { name: 'New notes start as' }).click()
      const on = page.getByRole('listbox').locator('[role=option][data-highlighted]')
      await expect(on).toHaveCount(1)
      await expectVisibleOutline(on)
    })

    test('the chosen command in the palette is outlined', async ({ page }) => {
      await page.keyboard.press('ControlOrMeta+k')
      await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeFocused()
      await page.keyboard.press('ArrowDown')
      const on = page.locator('[cmdk-item][aria-selected="true"]')
      await expect(on).toHaveCount(1)
      await expectVisibleOutline(on)
    })
  })
}

// 200% zoom on a 1280×720 screen is 640×360 CSS pixels: a dialog taller than that scrolls.
test.describe('dialogs at 200% zoom', () => {
  test.use({ viewport: { width: 640, height: 360 } })

  for (const title of ['Share via link…', 'Lock with password…', 'Back up all notes'])
    test(`every button in ${title} can be scrolled into view`, async ({ page }) => {
      await openApp(page)
      await runCommand(page, title)
      const dialog = page.locator('[role=dialog][data-state=open]')
      await expect(dialog).toBeVisible()
      for (const button of await dialog.getByRole('button').all()) {
        await button.scrollIntoViewIfNeeded()
        const box = (await button.boundingBox())!
        const name = await button.textContent()
        expect(box.y, `${name} top`).toBeGreaterThanOrEqual(0)
        expect(box.y + box.height, `${name} bottom`).toBeLessThanOrEqual(360)
      }
    })
})

// Dialogs that scroll their own list (palette, history, compare, settings) stay whole: on
// screen, with no second scrollbar around the outside.
for (const [width, height] of [
  [1280, 800],
  [640, 360],
] as const)
  test.describe(`dialogs that scroll inside (${width}×${height})`, () => {
    test.use({ viewport: { width, height } })

    for (const title of ['Settings', 'Version history…', 'Compare with another note…', ''])
      test(title || 'Command palette', async ({ page }) => {
        await openApp(page)
        if (title) await runCommand(page, title)
        else await page.keyboard.press('ControlOrMeta+k')
        const dialog = page.locator('[data-surface=dialog][data-state=open]')
        await expect(dialog).toBeVisible()
        await settle(page)
        const fit = await dialog.evaluate((d) => ({
          top: d.getBoundingClientRect().top,
          bottom: d.getBoundingClientRect().bottom,
          overflow: d.scrollHeight - d.clientHeight,
        }))
        expect(fit.top).toBeGreaterThanOrEqual(0)
        expect(fit.bottom).toBeLessThanOrEqual(height)
        expect(fit.overflow).toBeLessThanOrEqual(1)
      })
  })
