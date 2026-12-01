import { expect, test } from '@playwright/test'
import { editor, openApp, statusBar } from './helpers'

const HEBREW = 'רשימת קניות: חלב, לחם!'

test('a Hebrew line reads from the right, beside an English one, in the note and its preview', async ({
  page,
}) => {
  await openApp(page)
  await page.getByRole('button', { name: 'New note' }).first().click()
  await editor(page).click()
  await page.keyboard.insertText(`${HEBREW}\n\nShopping: milk, bread!`)
  const lines = editor(page).locator('.cm-line')
  await expect(lines.first()).toHaveText(HEBREW)
  const direction = (el: Element) => getComputedStyle(el).direction
  expect(await lines.first().evaluate(direction)).toBe('rtl')
  expect(await lines.last().evaluate(direction)).toBe('ltr')
  // The Hebrew line's text ends at the right edge of the note, the English one starts at the left.
  const edges = await lines.evaluateAll((els) =>
    els.map((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const text = range.getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return { left: text.left - box.left, right: box.right - text.right }
    }),
  )
  expect(edges[0].right).toBeLessThan(edges[0].left)
  expect(edges[2].left).toBeLessThan(edges[2].right)

  await statusBar(page)
    .getByRole('button', { name: /^Format:/ })
    .click()
  await page.getByRole('menuitemradio', { name: 'Markdown' }).click()
  await statusBar(page).getByRole('radio', { name: 'Preview' }).click()
  const paragraphs = page.locator('.md-preview p')
  await expect(paragraphs.first()).toHaveText(HEBREW)
  expect(await paragraphs.first().evaluate(direction)).toBe('rtl')
  expect(await paragraphs.last().evaluate(direction)).toBe('ltr')
})
