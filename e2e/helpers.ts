import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

const isFirefox = (page: Page) => page.context().browser()?.browserType().name() === 'firefox'

// Reading `ariaLabelledByElements` on an element React gave `aria-labelledby` (every open dialog,
// the palette's list) crashes the page in Firefox 159; setting the attribute again stops it. axe
// reads those properties first, so in Firefox it is made to read the attributes instead: the
// same references, found the old way. Chromium and WebKit read the properties.
const REFLECTED = [
  'ariaActiveDescendantElement',
  'ariaControlsElements',
  'ariaDescribedByElements',
  'ariaDetailsElements',
  'ariaErrorMessageElements',
  'ariaFlowToElements',
  'ariaLabelledByElements',
  'ariaOwnsElements',
]

class Scan extends AxeBuilder {
  constructor(private readonly target: Page) {
    super({ page: target })
  }

  override async analyze() {
    if (isFirefox(this.target))
      await this.target.evaluate((names) => {
        for (const name of names)
          Object.defineProperty(Element.prototype, name, { get: () => null, configurable: true })
      }, REFLECTED)
    return super.analyze()
  }
}

/** An accessibility scan of the page, with these rules turned off. */
export function scanner(page: Page, disable: string[] = []) {
  const scan = new Scan(page)
  return disable.length ? scan.disableRules(disable) : scan
}

/**
 * Pastes text into the focused editor, the way the clipboard delivers it. Firefox ignores the
 * text given to a made-up paste event, so there it goes through the (headless) clipboard.
 */
export async function paste(page: Page, text: string) {
  if (isFirefox(page)) {
    await page.evaluate((t) => navigator.clipboard.writeText(t), text)
    await page.keyboard.press('ControlOrMeta+V')
    return
  }
  await page.evaluate((t) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', t)
    document
      .querySelector('.cm-content')!
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
      )
  }, text)
}

export async function openApp(page: Page) {
  await page.goto('./')
  await expect(page.locator('.cm-editor')).toBeVisible()
}

export const editor = (page: Page) => page.locator('.cm-content')
export const statusBar = (page: Page) => page.getByRole('contentinfo', { name: 'Status bar' })
export const tabs = (page: Page) =>
  page.getByRole('tablist', { name: 'Open notes' }).getByRole('tab')

export async function newNote(page: Page, text: string) {
  await page.getByRole('button', { name: 'New note' }).first().click()
  await editor(page).click()
  await page.keyboard.type(text)
}

/** Phone layout: the note bar is up and the editor is showing. */
export async function openPhoneApp(page: Page) {
  await page.goto('./')
  await expect(page.getByRole('banner', { name: 'Note bar' })).toBeVisible()
  await expect(page.locator('.cm-editor')).toBeVisible()
}

export const noteBar = (page: Page) => page.getByRole('banner', { name: 'Note bar' })

/**
 * Until every animation that ends has ended (a dialog fading in, a panel sliding in): a check
 * made part-way sees a dialog that isn't on screen yet. Endless ones (the cursor) don't count.
 */
export async function settle(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity,
      ),
  )
}

/** `text` for a RegExp, taken as written: command titles hold "(", "?" and "…". */
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A name that starts with `text`, as written. */
export const startingWith = (text: string) => new RegExp(`^${literally(text)}`)

type Box = { top: number; bottom: number; left: number; right: number }

/** The match the cursor is on and the find widget, as boxes on the page. */
export async function matchAndWidget(page: Page): Promise<{ match: Box; widget: Box }> {
  await expect(page.locator('.cm-searchMatch-selected').first()).toBeVisible()
  return page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
    }
    return {
      match: box(document.querySelector('.cm-searchMatch-selected')!),
      widget: box(document.querySelector('.np-find')!),
    }
  })
}

export const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
