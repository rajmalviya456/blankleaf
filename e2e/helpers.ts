import AxeBuilder from '@axe-core/playwright'
import {
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type FileChooser,
  type Locator,
  type Page,
} from '@playwright/test'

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

type Violation = Awaited<ReturnType<Scan['analyze']>>['violations'][number]

/** Each problem by its rule and (up to three of) the elements it's on. */
const described = (violations: Violation[]) =>
  violations.map(
    (v) =>
      `${v.id}: ${v.nodes
        .map((n) => n.target.join(' '))
        .slice(0, 3)
        .join(' | ')}`,
  )

/**
 * The page's serious and critical accessibility problems, with these rules off: by default the
 * note's scroller, which holds CodeMirror's focusable contenteditable (axe doesn't count it).
 */
export async function seriousViolations(page: Page, disable = ['scrollable-region-focusable']) {
  const { violations } = await scanner(page, disable).analyze()
  return described(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'))
}

/** Every WCAG 2.2 AA or best-practice problem on the page, whatever its impact (scroller aside). */
export async function wcagViolations(page: Page) {
  const { violations } = await scanner(page, ['scrollable-region-focusable'])
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze()
  return described(violations)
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

/** Opens the app (at `path`, the start page if none) and waits for the editor. */
export async function openApp(page: Page, path = './') {
  await page.goto(path)
  await expect(page.locator('.cm-editor')).toBeVisible()
}

export const editor = (page: Page) => page.locator('.cm-content')
export const statusBar = (page: Page) => page.getByRole('contentinfo', { name: 'Status bar' })
export const tabList = (page: Page) => page.getByRole('tablist', { name: 'Open notes' })
export const tabs = (page: Page) => tabList(page).getByRole('tab')

/**
 * A new note with `text` in it: typed key by key, or (quicker, for long text) inserted in one go
 * or pasted the way the clipboard delivers it.
 */
export async function newNote(
  page: Page,
  text: string,
  o: { by?: 'typing' | 'insert' | 'paste' } = {},
) {
  await page.getByRole('button', { name: 'New note' }).first().click()
  await editor(page).click()
  if (o.by === 'insert') await page.keyboard.insertText(text)
  else if (o.by === 'paste') await paste(page, text)
  else await page.keyboard.type(text)
}

/** Switches the active note's format from the status bar, and waits for the menu to close. */
export async function setFormat(page: Page, name = 'Markdown') {
  await statusBar(page)
    .getByRole('button', { name: /^Format:/ })
    .click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  // The palette key does nothing while the menu is still closing.
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** A new Markdown note with `text` in it. */
export async function markdownNote(page: Page, text: string) {
  await newNote(page, '')
  await setFormat(page)
  await editor(page).click()
  if (text) await page.keyboard.insertText(text)
}

/** Opens Settings from its button: the dialog. */
export async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings).toBeVisible()
  return settings
}

/** Picks files in Settings → Import…: Settings, still open. */
export async function importFiles(page: Page, files: Parameters<FileChooser['setFiles']>[0]) {
  const settings = await openSettings(page)
  const chooser = page.waitForEvent('filechooser')
  await settings.getByRole('button', { name: 'Import…' }).click()
  await (await chooser).setFiles(files)
  return settings
}

/** Sets a backup password (in "Protect your backups with a password") and goes on with `submit`. */
export async function fillBackupPassword(page: Page, password: string, submit: string) {
  const protect = page.getByRole('group', { name: 'Protect your backups with a password' })
  await protect.getByLabel('Backup password').fill(password)
  await protect.getByLabel('Repeat password').fill(password)
  await protect.getByRole('button', { name: submit }).click()
}

/** Settings' Clear all data, confirmed. */
export async function clearAllData(settings: Locator) {
  await settings.getByRole('textbox', { name: /type delete/i }).fill('delete')
  await settings.getByRole('button', { name: 'Clear all data' }).click()
}

/** Shares stay inside the browser (tabs over BroadcastChannel): no public PeerJS server in tests. */
export const useChannelShare = (context: BrowserContext) =>
  context.addInitScript(() => localStorage.setItem('blankleaf:share-transport', 'channel'))

/**
 * Shares the active note from the status bar: the dialog, the link, and its password (the switch
 * is on at first; `password: false` turns it off).
 */
export async function createShareLink(page: Page, o: { password: boolean }) {
  await page.getByRole('button', { name: 'Share note' }).click()
  const dialog = page.getByRole('dialog', { name: /share/i })
  if (!o.password) await dialog.getByRole('switch', { name: /protect with password/i }).click()
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const link = await dialog.getByRole('textbox', { name: 'Link' }).inputValue()
  const password = o.password
    ? await dialog.getByRole('textbox', { name: 'Password' }).inputValue()
    : null
  return { dialog, link, password }
}

/** `window.print()` only counts its calls, in `window.printed`. */
export const stubPrint = (context: BrowserContext) =>
  context.addInitScript(() => {
    window.print = () => {
      ;(window as unknown as { printed: number }).printed =
        ((window as unknown as { printed?: number }).printed ?? 0) + 1
    }
  })

/** Phone layout: the note bar is up and the editor is showing. */
export async function openPhoneApp(page: Page) {
  await page.goto('./')
  await expect(page.getByRole('banner', { name: 'Note bar' })).toBeVisible()
  await expect(page.locator('.cm-editor')).toBeVisible()
}

export const noteBar = (page: Page) => page.getByRole('banner', { name: 'Note bar' })

/** Phone layout: a new note from the tabs sheet, with `text` typed in (no text: left untouched). */
export async function newPhoneNote(page: Page, text?: string) {
  await noteBar(page)
    .getByRole('button', { name: /^Open tabs:/ })
    .tap()
  await page
    .getByRole('dialog', { name: 'Open tabs' })
    .getByRole('button', { name: 'New note' })
    .tap()
  if (text === undefined) return
  await editor(page).tap()
  await page.keyboard.type(text)
}

/** Phone layout: opens the Note menu sheet. */
export async function openNoteMenu(page: Page) {
  await noteBar(page).getByRole('button', { name: 'Note menu' }).tap()
  return page.getByRole('dialog', { name: 'Note menu' })
}

/** Phone layout: opens the Library sheet. */
export async function openLibrary(page: Page) {
  await noteBar(page).getByRole('button', { name: 'Library' }).tap()
  return page.getByRole('dialog', { name: 'Library' })
}

/** Phone layout: opens Settings from the Library. */
export async function openPhoneSettings(page: Page) {
  await (await openLibrary(page)).getByRole('button', { name: 'Settings' }).tap()
  return page.getByRole('dialog', { name: /settings/i })
}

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

/** What a page's bridge transport asks (as src/features/pad/bridgeTransport.ts sends it). */
type BridgeCall =
  | { op: 'register'; me: string; peerId: string }
  | { op: 'unregister'; me: string; peerId: string }
  | { op: 'connect'; me: string; connId: string; from: string | null; to: string }
  | { op: 'send'; me: string; connId: string; payload: unknown }
  | { op: 'close'; me: string; connId: string }

type BridgeEvent =
  | { k: 'open'; me: string; to: string; connId: string; from: string }
  | { k: 'msg'; me: string; connId: string; payload: unknown }
  | { k: 'close'; me: string; connId: string }

/** One page's bridge transport: a reload makes a new one. */
type End = { page: Page; me: string }

/**
 * Plays PeerJS's signaling server for live pads across browser contexts (each one a separate
 * person, with storage of its own), which a BroadcastChannel can't reach. Each page's pad
 * transport (the 'bridge' flag, see src/features/pad/bridgeTransport.ts) registers ids and
 * dials through here; the relay vouches for who dialed, as the signaling server does.
 */
export class PadBridge {
  private hosts = new Map<string, End>()
  private conns = new Map<string, { a: End; b: End }>()
  /** The transport now running in each page. */
  private current = new Map<Page, string>()
  private queues = new Map<Page, { events: BridgeEvent[]; flushing: boolean }>()

  /** A new person: a browser context of their own, its pads relayed through this bridge. */
  async person(browser: Browser, options: BrowserContextOptions = {}) {
    const context = await browser.newContext(options)
    await context.addInitScript(() => localStorage.setItem('blankleaf:share-transport', 'bridge'))
    await context.exposeBinding('__blankleafBridge', ({ page }, call: BridgeCall) =>
      this.handle(page, call),
    )
    context.on('page', (page) => page.on('close', () => this.drop(page)))
    return context
  }

  private handle(page: Page, call: BridgeCall): string | null {
    const end: End = { page, me: call.me }
    // A page that reloaded: whatever its last transport held is gone.
    const was = this.current.get(page)
    if (was !== call.me) {
      if (was !== undefined) this.drop(page, was)
      this.current.set(page, call.me)
    }
    const same = (x: End | undefined) => !!x && x.page === page && x.me === call.me
    switch (call.op) {
      case 'register':
        if (this.hosts.has(call.peerId)) return 'taken'
        this.hosts.set(call.peerId, end)
        return 'ok'
      case 'unregister':
        if (same(this.hosts.get(call.peerId))) this.hosts.delete(call.peerId)
        return null
      case 'connect': {
        if (call.from !== null && !same(this.hosts.get(call.from))) return 'unavailable'
        const target = this.hosts.get(call.to)
        if (!target) return 'offline'
        this.conns.set(call.connId, { a: end, b: target })
        const from = call.from ?? `anon-${crypto.randomUUID()}`
        this.push(target, { k: 'open', me: target.me, to: call.to, connId: call.connId, from })
        return 'ok'
      }
      case 'send': {
        const other = this.otherEnd(call.connId, end)
        if (other)
          this.push(other, {
            k: 'msg',
            me: other.me,
            connId: call.connId,
            payload: call.payload,
          })
        return null
      }
      case 'close': {
        const other = this.otherEnd(call.connId, end)
        this.conns.delete(call.connId)
        if (other) this.push(other, { k: 'close', me: other.me, connId: call.connId })
        return null
      }
    }
  }

  private otherEnd(connId: string, end: End): End | null {
    const c = this.conns.get(connId)
    if (!c) return null
    const isA = c.a.page === end.page && c.a.me === end.me
    const isB = c.b.page === end.page && c.b.me === end.me
    return isA ? c.b : isB ? c.a : null
  }

  /** A page closed (or reloaded): its ids are free again and its connections close. */
  private drop(page: Page, me?: string) {
    const gone = (x: End) => x.page === page && (me === undefined || x.me === me)
    for (const [id, end] of this.hosts) if (gone(end)) this.hosts.delete(id)
    for (const [connId, { a, b }] of this.conns) {
      if (!gone(a) && !gone(b)) continue
      this.conns.delete(connId)
      const other = gone(a) ? b : a
      if (!gone(other)) this.push(other, { k: 'close', me: other.me, connId })
    }
    if (me === undefined) {
      this.current.delete(page)
      this.queues.delete(page)
    }
  }

  /** Hands events to a page in order, in batches. */
  private push(end: End, event: BridgeEvent) {
    if (end.page.isClosed()) return
    let q = this.queues.get(end.page)
    if (!q) this.queues.set(end.page, (q = { events: [], flushing: false }))
    q.events.push(event)
    if (!q.flushing) void this.flush(end.page, q)
  }

  private async flush(page: Page, q: { events: BridgeEvent[]; flushing: boolean }) {
    q.flushing = true
    while (q.events.length) {
      const batch = q.events.splice(0)
      await page
        .evaluate((events) => {
          const w = window as { __blankleafBridgeDeliver?: (e: unknown[]) => void }
          w.__blankleafBridgeDeliver?.(events)
        }, batch)
        .catch(() => {}) // closed or navigating: nobody to tell
    }
    q.flushing = false
  }
}

/**
 * Tests with people: `person()` opens a page for someone new (a browser context of their own),
 * whose live pads reach the others through one relay per test. Their contexts close after it.
 */
export const padTest = base.extend<{ person: () => Promise<Page> }>({
  person: async ({ browser, browserName, baseURL, viewport }, provide) => {
    const bridge = new PadBridge()
    const contexts: BrowserContext[] = []
    await provide(async () => {
      const context = await bridge.person(browser, {
        baseURL,
        viewport,
        serviceWorkers: 'block',
        // So "Copy link" can be checked; the other engines allow it as it is.
        permissions: browserName === 'chromium' ? ['clipboard-read', 'clipboard-write'] : [],
      })
      contexts.push(context)
      return context.newPage()
    })
    await Promise.all(contexts.map((c) => c.close()))
  },
})

/**
 * Runs a command from the palette, by its title. The palette opens from its shortcut, or with
 * `via: 'button'` from the toolbar's Command palette button.
 */
export async function runCommand(page: Page, title: string, o: { via?: 'button' } = {}) {
  if (o.via === 'button') await page.getByRole('button', { name: /^Command palette/ }).click()
  else await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeFocused()
  await page.keyboard.type(title)
  // Enter runs the highlighted one.
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(
    startingWith(title),
  )
  await page.keyboard.press('Enter')
}

/** The active note's pad status in the status bar ("Live · 2 here"), which opens the people list. */
export const peopleButton = (page: Page) =>
  statusBar(page).getByRole('button', { name: /^(Live · \d+ here|Waiting for someone…|Offline)/ })

/**
 * Fills in a pad dialog's name field. The remembered name ("Guest" at first) shows once live
 * pads' code has loaded: filled before that, it would land in front of what was typed.
 */
export async function nameAs(field: Locator, name: string) {
  await expect(field).not.toHaveValue('')
  await field.fill(name)
}

/** The active note becomes a live pad, started as `name`: its link, and password if it has one. */
export async function startPad(page: Page, o: { name: string; password?: boolean }) {
  await runCommand(page, 'Start live pad…')
  const dialog = page.getByRole('dialog', { name: /^Start live pad/ })
  await nameAs(dialog.getByRole('textbox', { name: 'Your name' }), o.name)
  if (o.password) await dialog.getByRole('switch', { name: 'Protect with password' }).click()
  const password = o.password
    ? await dialog.getByRole('textbox', { name: 'Password' }).inputValue()
    : null
  const start = dialog.getByRole('button', { name: 'Start live pad' })
  // Live pads' code downloads first.
  await expect(start).not.toHaveAttribute('aria-disabled')
  await start.click()
  const link = await dialog.getByRole('textbox', { name: 'Link' }).inputValue()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()
  return { link, password }
}

/** Opens a pad's link and joins it as `name`, until the pad is open. */
export async function joinPad(page: Page, link: string, o: { name: string; password?: string }) {
  await page.goto(link)
  const dialog = page.getByRole('dialog', { name: 'Join live pad' })
  await nameAs(dialog.getByRole('textbox', { name: 'Your name' }), o.name)
  if (o.password) await dialog.getByLabel('Password').fill(o.password)
  const join = dialog.getByRole('button', { name: 'Join' })
  await expect(join).not.toHaveAttribute('aria-disabled')
  await join.click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.cm-editor')).toBeVisible()
}

/** Types at the end of the active note. */
export async function addToPad(page: Page, text: string) {
  await editor(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(text)
}

/** The owner stops the active note's pad. */
export async function stopPad(page: Page) {
  await runCommand(page, 'Stop live pad…')
  const dialog = page.getByRole('dialog', { name: /^Stop live pad/ })
  await dialog.getByRole('button', { name: 'Stop live pad' }).click()
  await expect(dialog).toBeHidden()
}
