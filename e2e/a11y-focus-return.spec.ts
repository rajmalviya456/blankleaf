import { expect, test, type Page } from '@playwright/test'
import { editor, newNote, openApp } from './helpers'

// Closing a dialog or menu must hand focus back (WCAG 2.4.3): to what opened it, or the note.
// Most dialogs open from a shortcut or the store, with no trigger for Radix to go back to, and
// focus used to fall to <body>: typing went nowhere and Tab started again from the top.

const inNote = (page: Page) => page.evaluate(() => !!document.activeElement?.closest('.cm-editor'))

/** Focus is back in the note, and what's typed next lands in it. */
async function typesIntoNote(page: Page, text: string) {
  await expect.poll(() => inNote(page)).toBe(true)
  await page.keyboard.type('!')
  await expect(editor(page)).toHaveText(`${text}!`)
}

const activeTab = (page: Page) =>
  page.getByRole('tablist', { name: 'Open notes' }).getByRole('tab', { selected: true })

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await newNote(page, 'start')
})

test('Escape from the command palette goes back to the note', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  await expect(palette).toBeFocused()
  // The palette itself, not the stand-in shown while its code loads.
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(palette).toBeHidden()
  await typesIntoNote(page, 'start')
})

test('Escape from Settings goes back to the note', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Comma')
  const settings = page.getByRole('dialog', { name: /settings/i })
  await expect(settings).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await typesIntoNote(page, 'start')
})

test('a palette command that opens nothing goes back to the note', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('Wrap long lines')
  await expect(page.getByRole('option', { name: /^Wrap long lines/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeHidden()
  await typesIntoNote(page, 'start')
})

for (const [command, name] of [
  ['Share via link…', /share/i],
  ['Version history…', /version history/i],
  ['Tags…', /tags/i],
  ['Set word goal…', /word goal/i],
  ['About Blankleaf', /about/i],
] as const)
  test(`Escape from ${command} (opened from the palette) goes back to the note`, async ({
    page,
  }) => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type(command)
    await expect(page.getByRole('option', { name: new RegExp(`^${command}`) })).toBeVisible()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await typesIntoNote(page, 'start')
  })

test('the tab menu, right-clicked from the note: Escape goes back to the note', async ({
  page,
}) => {
  await activeTab(page).click({ button: 'right' })
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await typesIntoNote(page, 'start')
})

// The context menu key (Shift+F10 opens no menu in Chromium on macOS).
test('the tab menu, opened from the tab by keyboard: Escape goes back to the tab', async ({
  page,
}) => {
  await activeTab(page).focus()
  await page.keyboard.press('ContextMenu')
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(activeTab(page)).toBeFocused()
})

test('Rename from the tab menu puts the cursor in the rename box', async ({ page }) => {
  await activeTab(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const box = page.getByRole('textbox', { name: 'Rename note' })
  await expect(box).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Plan')
  await page.keyboard.press('Enter')
  await expect(activeTab(page)).toHaveAccessibleName(/Plan/)
  await expect(activeTab(page)).toBeFocused()
  // From the keyboard too: the menu opens on Rename, Enter picks it.
  await page.keyboard.press('ContextMenu')
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(box).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Plans')
  await page.keyboard.press('Enter')
  await expect(activeTab(page)).toHaveAccessibleName(/Plans/)
  await expect(activeTab(page)).toBeFocused()
})

test('Close from the tab menu: the note now showing takes focus', async ({ page }) => {
  await newNote(page, 'second')
  await activeTab(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close', exact: true }).click()
  await expect(activeTab(page)).toHaveAccessibleName(/start/)
  await typesIntoNote(page, 'start')
})
