import { expect, test, type Locator, type Page } from '@playwright/test'
import { newNote, noteBar, openApp, openPhoneApp, startingWith, tabs } from './helpers'

// Forced colours (Windows high contrast) swap every colour for a few system ones and drop
// backgrounds and shadows. Whatever showed a state only with a fill or a shadow (a switch, the
// chosen option, the open tab, a find match, a filled button) needs an edge or a system colour
// that survives (WCAG 1.4.11).

/** A system colour, as this page paints it in forced colours. */
const system = (page: Page, name: string) =>
  page.evaluate((colour) => {
    const probe = document.createElement('div')
    probe.style.backgroundColor = colour
    document.body.append(probe)
    const painted = getComputedStyle(probe).backgroundColor
    probe.remove()
    return painted
  }, name)

/** What forced colours leave of an element: its fill, text, edge and outline. */
const look = (el: Locator) =>
  el.evaluate((node) => {
    const s = getComputedStyle(node)
    const drawn = (style: string, width: string, colour: string) =>
      style !== 'none' && parseFloat(width) >= 1 ? colour : null
    return {
      fill: s.backgroundColor,
      text: s.color,
      edge: drawn(s.borderTopStyle, s.borderTopWidth, s.borderTopColor),
      outline: drawn(s.outlineStyle, s.outlineWidth, s.outlineColor),
    }
  })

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

/** Switches: an edge on the page, a knob that shows on its track, and Highlight when on. */
async function expectSwitchesShow(page: Page, scope: Locator) {
  const [canvas, highlight] = [await system(page, 'Canvas'), await system(page, 'Highlight')]
  await expect(scope.getByRole('switch').first()).toBeVisible()
  const switches = await scope.getByRole('switch').all()
  for (const sw of switches) {
    const name = await sw.getAttribute('aria-label')
    const on = (await sw.getAttribute('aria-checked')) === 'true'
    const track = await look(sw)
    const knob = await look(sw.locator('xpath=./*[1]'))
    expect(track.edge, `${name} edge`).not.toBeNull()
    expect(track.edge, `${name} edge`).not.toBe(canvas)
    expect(knob.fill, `${name} knob`).not.toBe(track.fill)
    if (on) expect(track.fill, `${name} on`).toBe(highlight)
    else expect(track.fill, `${name} off`).not.toBe(highlight)
  }
}

/** The chosen option of a radio group in Highlight, the others not. */
async function expectChosenShows(page: Page, group: Locator) {
  const [highlight, highlightText] = [
    await system(page, 'Highlight'),
    await system(page, 'HighlightText'),
  ]
  await expect(group).toBeVisible()
  const options = await group.getByRole('radio').all()
  expect(options.length).toBeGreaterThan(1)
  for (const option of options) {
    const chosen = (await option.getAttribute('aria-checked')) === 'true'
    const { fill, text } = await look(option)
    if (chosen) expect([fill, text]).toEqual([highlight, highlightText])
    else expect(fill).not.toBe(highlight)
  }
}

/** A filled button keeps an edge once its fill is gone. */
async function expectEdge(page: Page, button: Locator) {
  const { edge } = await look(button)
  const name = (await button.textContent()) ?? ''
  expect(edge, name).not.toBeNull()
  expect(edge, name).not.toBe(await system(page, 'Canvas'))
}

for (const scheme of ['light', 'dark'] as const)
  test.describe(`forced colours (${scheme})`, () => {
    test.beforeEach(async ({ page, context }) => {
      // Sharing inside the browser (BroadcastChannel), as in share.spec.ts.
      await context.addInitScript(() =>
        localStorage.setItem('blankleaf:share-transport', 'channel'),
      )
      await page.emulateMedia({ colorScheme: scheme, forcedColors: 'active' })
      await openApp(page)
    })

    test('Settings: switches, chosen options and accent colours show their state', async ({
      page,
    }) => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Settings' })
      await expect(dialog).toBeVisible()
      await expectSwitchesShow(page, dialog)
      await expectChosenShows(page, dialog.getByRole('radiogroup', { name: 'Theme' }))
      await expectChosenShows(page, dialog.getByRole('radiogroup', { name: 'Interface size' }))

      // Accent swatches keep their own colour, with an edge; the chosen one is outlined.
      const [canvas, canvasText, highlight] = [
        await system(page, 'Canvas'),
        await system(page, 'CanvasText'),
        await system(page, 'Highlight'),
      ]
      const accents = dialog.getByRole('radiogroup', { name: 'Accent colour' })
      for (const swatch of await accents.getByRole('radio').all()) {
        const name = (await swatch.getAttribute('aria-label')) ?? ''
        const s = await look(swatch)
        expect(s.fill, name).not.toBe(canvas)
        expect(s.edge, name).toBe(canvasText)
        if ((await swatch.getAttribute('aria-checked')) === 'true')
          expect(s.outline, name).toBe(highlight)
        else expect(s.outline, name).toBeNull()
      }
      expect((await look(accents.getByRole('radio', { name: 'Violet' }))).fill).toBe(
        'rgb(139, 92, 246)',
      )
    })

    test('Share: expiry, password switch, buttons and the time-left bar', async ({ page }) => {
      await runCommand(page, 'Share via link…')
      const dialog = page.getByRole('dialog', { name: /share/i })
      await expectChosenShows(page, dialog.getByRole('radiogroup', { name: 'Link expires after' }))
      await expectSwitchesShow(page, dialog)
      await expectEdge(page, dialog.getByRole('button', { name: 'Create link' }))
      await dialog.getByRole('button', { name: 'Create link' }).click()
      const bar = dialog.getByRole('progressbar', { name: 'Time left' })
      await expect(bar).toBeVisible()
      expect((await look(bar)).fill).toBe(await system(page, 'Highlight'))
      const track = await look(bar.locator('xpath=..'))
      expect(track.edge ?? track.outline, 'the bar’s track').not.toBeNull()
      await expectEdge(page, dialog.getByRole('button', { name: 'Done' }))
    })

    test('the open tab, the open panel and the current note stand out', async ({ page }) => {
      const highlight = await system(page, 'Highlight')
      await newNote(page, 'second note')
      await expect(tabs(page)).toHaveCount(2)
      for (const tab of await tabs(page).all()) {
        const open = (await tab.getAttribute('aria-selected')) === 'true'
        const { fill } = await look(tab)
        if (open) expect(fill, 'open tab').toBe(highlight)
        else expect(fill, 'other tab').not.toBe(highlight)
      }
      const notes = page
        .getByRole('navigation', { name: 'Sidebar' })
        .getByRole('button', { name: 'Notes' })
      await notes.click()
      expect((await look(notes)).fill, 'open panel').toBe(highlight)
      const current = page.locator('[aria-current="true"]')
      await expect(current).toHaveCount(1)
      expect((await look(current)).fill, 'current note').toBe(highlight)
    })

    test('menus, lists and the palette outline the item they’re on', async ({ page }) => {
      const highlight = await system(page, 'Highlight')
      await page.keyboard.press('ControlOrMeta+k')
      const chosen = page.locator('[cmdk-item][aria-selected="true"]')
      await expect(chosen).toHaveCount(1)
      expect((await look(chosen)).outline, 'palette').toBe(highlight)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeHidden()

      await page.getByRole('button', { name: 'Download', exact: true }).focus()
      await page.keyboard.press('Enter')
      // The menu takes focus a moment after it opens: an arrow key pressed sooner is lost.
      const items = page.getByRole('menu').getByRole('menuitem')
      await expect(items.first()).toBeFocused()
      await page.keyboard.press('ArrowDown')
      const on = items.nth(1)
      await expect(on).toBeFocused()
      await expect(on).toHaveAttribute('data-highlighted', '')
      expect((await look(on)).outline, 'menu').toBe(highlight)
    })

    test('find matches are outlined, the current one in Highlight', async ({ page }) => {
      await page.locator('.cm-content').click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText('needle and needle and needle')
      await page.keyboard.press('ControlOrMeta+f')
      const find = page.getByRole('textbox', { name: 'Find', exact: true })
      await find.fill('needle')
      await find.press('Enter')
      const current = page.locator('.cm-searchMatch-selected').first()
      await expect(current).toBeVisible()
      const others = page.locator('.cm-searchMatch:not(.cm-searchMatch-selected)').first()
      await expect(others).toBeVisible()
      expect((await look(others)).outline, 'a match').not.toBeNull()
      expect((await look(current)).outline, 'the current match').toBe(
        await system(page, 'Highlight'),
      )
    })

    test('text fields show focus', async ({ page }) => {
      await runCommand(page, 'Tags…')
      const field = page.getByRole('textbox', { name: 'Add a tag' })
      await expect(field).toBeFocused()
      expect((await look(field)).outline).toBe(await system(page, 'Highlight'))
    })
  })

test.describe('forced colours on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the note menu’s switches and chosen font show their state', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' })
    await openPhoneApp(page)
    await noteBar(page).getByRole('button', { name: 'Note menu' }).tap()
    const menu = page.getByRole('dialog', { name: 'Note menu' })
    await expect(menu).toBeVisible()
    await expectSwitchesShow(page, menu)
    await expectChosenShows(page, menu.getByRole('radiogroup', { name: 'Font' }))
  })
})
