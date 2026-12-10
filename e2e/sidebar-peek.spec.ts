import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

test.describe('peeking at the hidden side panel', () => {
  test.skip(({ isMobile }) => isMobile, 'Peeking is for a mouse on the laptop layout')

  test('shows over the note while the mouse rests on the rail, and a click pins it', async ({
    page,
  }) => {
    await openApp(page)
    const panel = page.getByRole('complementary', { name: 'Side panel' })
    const notes = page
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('button', { name: 'Notes' })
    const editor = page.locator('.cm-editor')
    await expect(panel).toBeHidden()
    const before = await editor.boundingBox()

    await notes.hover()
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('data-peek', 'true')
    await expect(notes).toHaveAttribute('aria-pressed', 'false')
    // Laid over the note: the editor doesn't move.
    expect(await editor.boundingBox()).toEqual(before)

    await page.mouse.move(700, 400)
    await expect(panel).toBeHidden()

    await notes.hover()
    await expect(panel).toBeVisible()
    await notes.click()
    await expect(notes).toHaveAttribute('aria-pressed', 'true')
    await expect(panel).not.toHaveAttribute('data-peek')
    await page.mouse.move(700, 400)
    await expect(panel).toBeVisible()

    // Pinned is remembered; peeking isn't.
    await page.reload()
    await expect(panel).toBeVisible()
    await notes.click()
    await expect(panel).toBeHidden()
    await page.mouse.move(700, 400)
    await page.reload()
    await expect(page.locator('.cm-editor')).toBeVisible()
    await expect(panel).toBeHidden()
  })
})
