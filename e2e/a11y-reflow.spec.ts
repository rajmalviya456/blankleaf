import { expect, test, type Locator } from '@playwright/test'
import { openApp, statusBar } from './helpers'

/** The element is shown in full: nothing cut off inside it, and inside the bar and window. */
const shownInFull = (el: Locator) =>
  el.evaluate((e) => {
    const r = e.getBoundingClientRect()
    const bar = e.closest('footer')!.getBoundingClientRect()
    const inside = (o: DOMRect) =>
      r.left >= o.left - 1 &&
      r.right <= o.right + 1 &&
      r.top >= o.top - 1 &&
      r.bottom <= o.bottom + 1
    return (
      e.scrollWidth <= e.clientWidth + 1 &&
      inside(bar) &&
      inside(new DOMRect(0, 0, innerWidth, innerHeight))
    )
  })

// Text spacing (WCAG 1.4.12): with the spacing a reader's own style sheet may set, no text is
// cut off. The status bar used to clip at its right edge, "Saved" down to "Sa".
const SPACING = `* {
  line-height: 1.5 !important;
  letter-spacing: 0.12em !important;
  word-spacing: 0.16em !important;
}
p {
  margin-bottom: 2em !important;
}`

for (const [width, height] of [
  [1280, 800],
  [800, 600],
] as const)
  test(`with WCAG text spacing the status bar shows "Saved" in full at ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    // The sample note: Markdown, so the bar has the most in it (view switch, counts, toggles).
    await openApp(page)
    const saved = statusBar(page).getByText('Saved', { exact: true })
    await expect(saved).toBeVisible()
    await page.addStyleTag({ content: SPACING })
    await expect
      .poll(() => shownInFull(saved), { message: '"Saved" inside the status bar and the window' })
      .toBe(true)
  })

// Text-only zoom at 200% (Firefox's "Zoom text only", Safari's "Make text bigger"): every
// font size doubled, the layout around it not.
test('at 200% text-only zoom the status bar shows "Saved" in full', async ({ page }) => {
  await openApp(page)
  const saved = statusBar(page).getByText('Saved', { exact: true })
  await expect(saved).toBeVisible()
  await statusBar(page).evaluate((bar) => {
    const all = [bar, ...bar.querySelectorAll<HTMLElement>('*')]
    const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize))
    all.forEach((e, i) => e.style.setProperty('font-size', `${sizes[i] * 2}px`, 'important'))
  })
  await expect
    .poll(() => shownInFull(saved), { message: '"Saved" inside the status bar and the window' })
    .toBe(true)
})
