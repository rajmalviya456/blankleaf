import { expect, test, type Page } from '@playwright/test'
import { newNote, openApp, tabs } from './helpers'

const tab = (page: Page, name: string) => tabs(page).filter({ hasText: name })
/** The last tabs' titles, after the welcome note's. */
const order = async (page: Page) => (await tabs(page).allInnerTexts()).slice(-3)

async function threeNotes(page: Page) {
  await openApp(page)
  for (const t of ['Alpha', 'Beta', 'Gamma']) await newNote(page, t)
  await expect.poll(() => order(page)).toEqual(['Alpha', 'Beta', 'Gamma'])
}
/** The drag code has arrived: a tab says how to pick it up. */
const ready = (page: Page) =>
  expect(tab(page, 'Gamma')).toHaveAttribute('aria-describedby', /^DndDescribedBy/)

test('a tab dragged with the mouse goes where it is dropped, the others making way', async ({
  page,
}) => {
  await threeNotes(page)
  await ready(page)
  const from = (await tab(page, 'Gamma').boundingBox())!
  const to = (await tab(page, 'Alpha').boundingBox())!
  const y = from.y + from.height / 2
  await page.mouse.move(from.x + from.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, y, { steps: 12 })
  await expect(tab(page, 'Gamma')).toHaveAttribute('aria-pressed', 'true')
  // Alpha has moved aside.
  await expect
    .poll(async () => (await tab(page, 'Alpha').boundingBox())!.x)
    .toBeGreaterThan(to.x + 40)
  await page.mouse.up()
  await expect.poll(() => order(page)).toEqual(['Gamma', 'Alpha', 'Beta'])
  // Every tab comes to rest where it belongs.
  await expect
    .poll(async () => Math.round((await tab(page, 'Gamma').boundingBox())!.x))
    .toBe(Math.round(to.x))
})

test('Space, an arrow key and Space move a tab, which keeps the focus', async ({ page }) => {
  await threeNotes(page)
  await ready(page)
  await tab(page, 'Gamma').focus()
  await page.keyboard.press('Space')
  await expect(tab(page, 'Gamma')).toHaveAttribute('aria-pressed', 'true')
  // dnd-kit takes arrows only a moment after the pick-up, once it has measured the tabs. One
  // pressed before that does nothing, so it's pressed again, as a person would.
  const moved = page.getByText('Gamma moved to position 3 of 4.')
  await expect(async () => {
    if (!(await moved.count())) await page.keyboard.press('ArrowLeft')
    await expect(moved).toBeAttached({ timeout: 2_000 })
  }).toPass()
  await page.keyboard.press('Space')
  await expect.poll(() => order(page)).toEqual(['Alpha', 'Gamma', 'Beta'])
  await expect(tab(page, 'Gamma')).toBeFocused()
})

test('without the drag code (its download failed) tabs still open, and move from their menu', async ({
  page,
}) => {
  await page.route('**/assets/dnd-*.js', (route) => route.abort())
  await threeNotes(page)
  await tab(page, 'Beta').click()
  await expect(tab(page, 'Beta')).toHaveAttribute('aria-selected', 'true')
  await tab(page, 'Beta').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move right' }).click()
  await expect.poll(() => order(page)).toEqual(['Alpha', 'Gamma', 'Beta'])
})
