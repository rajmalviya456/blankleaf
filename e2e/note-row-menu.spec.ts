import { expect, test } from '@playwright/test'
import { newNote, openApp, scanner, settle, tabs } from './helpers'

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await newNote(page, 'Groceries')
  await newNote(page, 'Work')
  await page
    .getByRole('navigation', { name: 'Sidebar' })
    .getByRole('button', { name: 'Notes' })
    .click()
})

test('right-click on a note in the list shows the menu its tab has', async ({ page }) => {
  await tabs(page).filter({ hasText: 'Groceries' }).click({ button: 'right' })
  const names = await page.getByRole('menuitem').allTextContents()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()

  const row = page.getByRole('list', { name: 'Notes' }).getByText('Groceries')
  await row.click({ button: 'right' })
  await expect(page.getByRole('menuitem')).toHaveText(names)
  await settle(page)
  expect((await scanner(page).include('[role="menu"]').analyze()).violations).toEqual([])
  // The note being written stays open.
  await page.keyboard.press('Escape')
  await expect(tabs(page).filter({ hasText: 'Work' })).toHaveAttribute('aria-selected', 'true')
})

test('renames a note with no tab from the list', async ({ page }) => {
  await tabs(page).filter({ hasText: 'Groceries' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close', exact: true }).click()
  await expect(tabs(page).filter({ hasText: 'Groceries' })).toHaveCount(0)

  const row = page.getByRole('list', { name: 'Notes' }).getByText('Groceries')
  await row.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Move right' })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const box = page.getByRole('textbox', { name: 'Rename note' })
  await expect(box).toBeFocused()
  // Still there once the note has opened: its editor doesn't take the focus.
  await page.waitForTimeout(500)
  await expect(box).toBeFocused()
  await page.keyboard.type('Shopping')
  await page.keyboard.press('Enter')
  await expect(tabs(page).filter({ hasText: 'Shopping' })).toBeVisible()
})

test('Move to Trash from the keyboard keeps the focus in the list', async ({ page }) => {
  const list = page.getByRole('list', { name: 'Notes' })
  const row = list.getByRole('button', { name: /^Groceries/ })
  await row.focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.getByRole('menuitem', { name: 'Move to Trash' }).press('Enter')
  await expect(row).toBeHidden()
  await expect(list.locator('button:focus')).toHaveCount(1)
})
