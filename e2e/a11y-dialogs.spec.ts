import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { editor, openApp, settle, startingWith } from './helpers'

// Every dialog and panel, opened the way a person would, scanned for any WCAG 2.2 AA or
// best-practice problem (not only serious ones), in both themes. Each with what it opens: the
// scan waits for that (several load their code on first use), so it never runs while one is
// still arriving, and never passes on a page where nothing opened.
const COMMANDS: [title: string, opens: (page: Page) => Locator][] = [
  ['About Blankleaf', (p) => p.getByRole('dialog', { name: 'About Blankleaf' })],
  ['Change format…', (p) => p.getByRole('option', { name: 'Auto-detect', exact: true })],
  ['Compare with another note…', (p) => p.getByRole('dialog', { name: 'Compare' })],
  ['Insert symbol or emoji…', (p) => p.getByRole('dialog', { name: 'Insert symbol or emoji' })],
  ['Keyboard shortcuts', (p) => p.getByRole('dialog', { name: 'Keyboard shortcuts' })],
  ['Lock with password…', (p) => p.getByRole('dialog', { name: 'Lock with password' })],
  ['Readability', (p) => p.getByRole('region', { name: 'Readability' })],
  ['Search all notes', (p) => p.getByRole('searchbox', { name: 'Search all notes' })],
  ['Set word goal…', (p) => p.getByRole('dialog', { name: 'Word goal' })],
  ['Settings', (p) => p.getByRole('dialog', { name: 'Settings' })],
  ['Share via link…', (p) => p.getByRole('dialog', { name: /^Share / })],
  ['Show Trash', (p) => p.getByRole('list', { name: 'Trashed notes' })],
  ['Tags…', (p) => p.getByRole('dialog', { name: 'Tags' })],
  ['Version history…', (p) => p.getByRole('dialog', { name: 'Version history' })],
  ['What’s new', (p) => p.getByRole('dialog', { name: 'What’s new' })],
  ['Rename note', (p) => p.getByRole('textbox', { name: 'Rename note' })],
]
const OPENS = new Map(COMMANDS)

async function violations(page: Page) {
  // CodeMirror's scroller holds the focusable contenteditable, which axe doesn't count.
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .disableRules(['scrollable-region-focusable'])
    .analyze()
  return results.violations.map(
    (v) =>
      `${v.id}: ${v.nodes
        .map((n) => n.target.join(' '))
        .slice(0, 3)
        .join(' | ')}`,
  )
}

async function openPalette(page: Page) {
  await page.getByRole('button', { name: /^Command palette/ }).click()
  await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeFocused()
}

async function runCommand(page: Page, title: string) {
  await openPalette(page)
  await page.keyboard.type(title)
  // Enter runs the highlighted one.
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(
    startingWith(title),
  )
  await page.keyboard.press('Enter')
  await expect(OPENS.get(title)!(page)).toBeVisible()
  await settle(page)
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`accessibility of every dialog (${scheme})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await openApp(page)
    })

    test('main screen', async ({ page }) => {
      expect(await violations(page)).toEqual([])
    })

    for (const [title] of COMMANDS) {
      test(title, async ({ page }) => {
        await runCommand(page, title)
        expect(await violations(page)).toEqual([])
      })
    }

    test('every emoji category', async ({ page }) => {
      // Six full-page accessibility scans of a grid of hundreds of emoji: ~25s on its own, so
      // the default 30s runs out when the whole suite shares the machine.
      test.setTimeout(60_000)
      await runCommand(page, 'Insert symbol or emoji…')
      await page.getByRole('tab', { name: 'Emoji', exact: true }).click()
      const categories = page.getByRole('tablist', { name: 'Emoji categories' })
      for (const name of ['Smileys', 'People', 'Food & drink', 'Flags']) {
        await categories.getByRole('tab', { name }).click()
        expect(await violations(page)).toEqual([])
      }
      await page
        .getByRole('group', { name: 'Skin tone' })
        .getByRole('button', { name: 'Dark', exact: true })
        .click()
      await categories.getByRole('tab', { name: 'People' }).click()
      expect(await violations(page)).toEqual([])
      await page.getByRole('button', { name: 'thumbs up', exact: true }).click()
      await expect(editor(page)).toContainText('👍🏿')
    })

    test('Compare, showing two notes', async ({ page }) => {
      for (const text of [
        'Groceries\nmilk\neggs\nbutter',
        'Groceries again\nmilk\nbread\nbutter',
      ]) {
        await page.getByRole('button', { name: 'New note' }).first().click()
        await editor(page).click()
        await page.keyboard.insertText(text)
      }
      await runCommand(page, 'Compare with another note…')
      await page
        .getByRole('dialog', { name: 'Compare' })
        .getByRole('button', { name: 'Groceries', exact: true })
        .click()
      await expect(page.getByRole('button', { name: 'Next change' })).toBeVisible()
      await settle(page)
      expect(await violations(page)).toEqual([])
    })

    test('command palette with no matches', async ({ page }) => {
      await openPalette(page)
      await page.keyboard.type('zzzqqq')
      await expect(page.getByText('No results.')).toBeVisible()
      expect(await violations(page)).toEqual([])
    })

    test('Markdown split and preview', async ({ page }) => {
      await editor(page).click()
      // The whole note is this text, wherever in the sample note the click lands.
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('# Plan\n\n- [ ] call mum\n\n| a | b |\n|---|---|\n| 1 | 2 |\n')
      const view = page.getByRole('radiogroup', { name: 'View' })
      for (const mode of ['Split', 'Preview']) {
        await view.getByRole('radio', { name: mode }).click()
        const preview = page.getByRole('article')
        await expect(preview.getByRole('heading', { name: 'Plan', exact: true })).toBeVisible()
        await settle(page)
        expect(await violations(page)).toEqual([])
      }
    })
  })
}
