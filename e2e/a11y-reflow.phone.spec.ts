import { expect, test, type Locator, type Page } from '@playwright/test'
import { noteBar, openPhoneApp } from './helpers'

// Reflow (WCAG 1.4.10): on a phone, in landscape, and at 400% zoom (1280×1024 → 320×256),
// everything stays on screen or a scroll away, and nothing sits on top of it.

/** The element's box is inside the viewport. */
const onScreen = (el: Locator) =>
  el.evaluate((e) => {
    const r = e.getBoundingClientRect()
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
  })

/** Nothing covers the element: a tap at its centre lands on it. */
const uncovered = (el: Locator) =>
  el.evaluate((e) => {
    const r = e.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!at && e.contains(at)
  })

async function openSymbols(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  await page.keyboard.type('Insert symbol or emoji')
  await expect(page.getByRole('option', { name: /^Insert symbol or emoji/ })).toBeVisible()
  await page.keyboard.press('Enter')
  const picker = page.getByRole('dialog', { name: 'Insert symbol or emoji' })
  await expect(picker).toBeVisible()
  return picker
}

for (const [width, height] of [
  [390, 844],
  [320, 568],
  [320, 256],
] as const)
  test(`the symbol picker opens on screen at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openPhoneApp(page)
    const picker = await openSymbols(page)
    await expect(page.getByRole('searchbox', { name: 'Find a symbol' })).toBeFocused()
    await expect.poll(() => onScreen(picker), { message: 'picker inside the screen' }).toBe(true)
    // Still usable: a symbol can be found and typed.
    await page.keyboard.type('euro')
    await picker.getByRole('button', { name: 'euro', exact: true }).first().click()
    await expect(page.locator('.cm-content')).toContainText('€')
  })

test('the Library on a landscape phone: the notes show, the footer is a scroll away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 })
  await openPhoneApp(page)
  await noteBar(page).getByRole('button', { name: 'Library' }).tap()
  const library = page.getByRole('dialog', { name: 'Library' })
  const row = library
    .getByRole('list', { name: 'Notes' })
    .getByRole('listitem')
    .first()
    .getByRole('button')
    .first()
  // Polled: the Library slides in from the side as it opens.
  await expect.poll(() => onScreen(row)).toBe(true)
  await expect.poll(() => uncovered(row)).toBe(true)
  const settings = library.getByRole('button', { name: 'Settings' })
  await settings.scrollIntoViewIfNeeded()
  await expect.poll(() => onScreen(settings)).toBe(true)
  await expect.poll(() => uncovered(settings)).toBe(true)
  await settings.tap()
  await expect(page.getByRole('dialog', { name: /settings/i })).toBeVisible()
})

test('the Library at 400% zoom: the search box isn’t covered', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 })
  await openPhoneApp(page)
  await noteBar(page).getByRole('button', { name: 'Library' }).tap()
  const library = page.getByRole('dialog', { name: 'Library' })
  await library.getByRole('tab', { name: 'Search' }).tap()
  const box = library.getByRole('searchbox', { name: 'Search all notes' })
  await box.scrollIntoViewIfNeeded()
  await expect.poll(() => onScreen(box)).toBe(true)
  await expect.poll(() => uncovered(box)).toBe(true)
})
