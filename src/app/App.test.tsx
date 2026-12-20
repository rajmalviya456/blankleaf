import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { stubMedia } from '../../tests/media'
import { createAppStore, getStore, initStore } from '../store/store'
import { App } from './App'

beforeEach(() => {
  initStore(createAppStore()).getState().newNote()
})

describe('App', () => {
  it('renders the app root', () => {
    render(<App />)
    expect(screen.getByTestId('app-root')).toBeInTheDocument()
  })

  it('still renders when the browser blocks site storage', () => {
    // "Block site data": just reading window.localStorage throws.
    const blocked = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
    try {
      render(<App />)
      expect(screen.getByTestId('app-root')).toBeInTheDocument()
      expect(screen.getByRole('main')).toBeInTheDocument()
    } finally {
      blocked.mockRestore()
    }
  })

  it('names the theme button’s setting as Settings does, and steps through them', async () => {
    render(<App />)
    const user = userEvent.setup()
    for (const name of ['Theme: System', 'Theme: Light', 'Theme: Dark']) {
      const button = screen.getByRole('button', { name })
      expect(button).toHaveAttribute('title', name)
      // Each choice has its own icon, so a click that leaves the colours alone still shows.
      expect(button.querySelector('[data-theme-icon]')).toHaveAttribute(
        'data-theme-icon',
        name.slice(7).toLowerCase(),
      )
      await user.click(button)
    }
    expect(screen.getByRole('button', { name: 'Theme: System' })).toBeInTheDocument()
  })

  it('renders the hybrid layout regions', () => {
    render(<App />)
    expect(screen.getByRole('tablist')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: /sidebar/i })).toBeInTheDocument()
    expect(screen.getByRole('contentinfo', { name: /status bar/i })).toBeInTheDocument()
    expect(screen.getByRole('main')).toBeInTheDocument()
  })

  it('keeps what you type while the command palette is still loading', async () => {
    // Strict mode, as in main.tsx: React runs renders twice there, which once lost the text.
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
    const s = getStore().getState()
    const id = s.session.activeTabId!
    const before = s.notes[id].content
    act(() => getStore().getState().setUi({ paletteOpen: true }))
    // The palette's code arrives a moment later; typing straight away must not reach the note.
    const early = screen.getByRole('combobox', { name: 'Command palette' })
    expect(early).toHaveFocus()
    fireEvent.change(early, { target: { value: 'wrap' } })
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' })
    expect(dialog.querySelector('[cmdk-input]')).toHaveValue('wrap')
    expect(getStore().getState().notes[id].content).toBe(before)
  })

  it('runs the command when Enter is pressed before the palette has loaded', async () => {
    vi.resetModules()
    const { App: FreshApp } = await import('./App')
    const store = await import('../store/store')
    store.initStore(store.createAppStore()).getState().newNote()
    render(
      <StrictMode>
        <FreshApp />
      </StrictMode>,
    )
    act(() => store.getStore().getState().setUi({ paletteOpen: true }))
    const early = screen.getByRole('combobox', { name: 'Command palette' })
    fireEvent.change(early, { target: { value: 'zen mode' } })
    fireEvent.keyDown(early, { key: 'Enter' })
    await waitFor(() => expect(store.getStore().getState().session.zen).toBe(true))
    expect(store.getStore().getState().ui.paletteOpen).toBe(false)
  })
})

describe('the laptop layout on a phone held sideways', () => {
  /** Whether `el` has a `side` padding (pl, pr, pb) that includes the screen's `inset`. */
  const pads = (el: Element, side: string, inset: string) =>
    new RegExp(`(^|\\s)${side}-\\[[^\\s]*env\\(safe-area-inset-${inset}\\)`).test(el.className)

  it('keeps the rail, the tabs and the status bar clear of the notch and the home bar', () => {
    // 640px and wider on a touch screen: the laptop layout, edge to edge (viewport-fit=cover).
    const media = stubMedia({ phone: false, touch: true })
    onTestFinished(() => media.restore())
    render(<App />)
    const root = screen.getByTestId('app-root')
    expect(pads(root, 'pl', 'left')).toBe(true)
    expect(pads(root, 'pr', 'right')).toBe(true)
    expect(pads(screen.getByRole('contentinfo', { name: 'Status bar' }), 'pb', 'bottom')).toBe(true)
    // In zen mode there's no status bar: the note stops above the home bar itself.
    expect(pads(root, 'pb', 'bottom')).toBe(false)
    act(() => getStore().getState().toggleZen())
    expect(pads(root, 'pb', 'bottom')).toBe(true)
  })
})

type State = ReturnType<ReturnType<typeof getStore>['getState']>

/**
 * A fresh app (no code that loads on first use loaded yet), inside the same boundary as in
 * main.tsx, where `module` fails to download `fails` times (offline, or replaced by a deploy).
 * `setup` gets the store ready before it's shown.
 */
async function freshApp(
  module: string,
  { fails = 1, setup }: { fails?: number; setup?: (s: State) => void } = {},
) {
  vi.resetModules()
  let left = fails
  vi.doMock(module, async (importOriginal) => {
    if (left-- > 0)
      throw new TypeError('Failed to fetch dynamically imported module: https://x.dev/a/D-1.js')
    return importOriginal()
  })
  onTestFinished(() => void vi.doUnmock(module))
  const { App: FreshApp } = await import('./App')
  const { AppErrorBoundary } = await import('./AppErrorBoundary')
  const store = await import('../store/store')
  const { toastStore } = await import('../ui/toast')
  const { phoneStore } = await import('../features/phone/phoneStore')
  const s = () => store.getStore().getState()
  store.initStore(store.createAppStore()).getState().newNote()
  setup?.(s())
  render(
    <StrictMode>
      <AppErrorBoundary>
        <FreshApp />
      </AppErrorBoundary>
    </StrictMode>,
  )
  return { s, toastStore, phoneStore }
}

/** location.reload, as a spy. */
function stubReload() {
  const reload = vi.fn()
  vi.stubGlobal('location', { ...location, reload })
  onTestFinished(() => void vi.unstubAllGlobals())
  return reload
}

describe('a dialog whose code can’t download', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it('leaves the app up with a message, and opens on the next try', async () => {
    const { s, toastStore } = await freshApp('../features/settings/SettingsDialog')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(
      await screen.findByText('Couldn’t open Settings — check your connection, then try again.'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('app-root')).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).toBeNull()
    expect(s().ui.settingsOpen).toBe(false)
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus()
    expect(toastStore.getState().toasts).toHaveLength(1)

    // Back online: React.lazy keeps a failed download, so this needs a fresh try.
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    expect(toastStore.getState().toasts).toHaveLength(1)
  })

  it('the symbol picker closes with a message, then opens and types on the next try', async () => {
    const { s } = await freshApp('../features/symbols/SymbolPopover')
    const user = userEvent.setup()
    const button = screen.getByRole('button', { name: 'Insert symbol or emoji' })
    await user.click(button)
    expect(
      await screen.findByText(
        'Couldn’t open the symbol picker — check your connection, then try again.',
      ),
    ).toBeInTheDocument()
    expect(button).toHaveAttribute('aria-expanded', 'false')

    await user.click(button)
    await screen.findByRole('dialog', { name: 'Insert symbol or emoji' })
    await user.click(screen.getByRole('button', { name: 'right arrow' }))
    expect(Object.values(s().notes).map((n) => n.content)).toContain('→')
  })

  it('the command palette gives focus back to where it was', async () => {
    const { s } = await freshApp('../features/palette/CommandPalette')
    const user = userEvent.setup()
    const opener = screen.getByRole('button', { name: /^Command palette/ })
    await user.click(opener)
    expect(
      await screen.findByText(
        'Couldn’t open the command palette — check your connection, then try again.',
      ),
    ).toBeInTheDocument()
    expect(s().ui.paletteOpen).toBe(false)
    expect(opener).toHaveFocus()

    await user.click(opener)
    expect(await screen.findByRole('dialog', { name: 'Command palette' })).toBeInTheDocument()
  })

  it('offers to reload when a try fails again while online', async () => {
    const reload = stubReload()
    const { toastStore } = await freshApp('../features/settings/SettingsDialog', { fails: 2 })
    const user = userEvent.setup()
    const settings = screen.getByRole('button', { name: 'Settings' })
    await user.click(settings)
    expect(
      await screen.findByText('Couldn’t open Settings — check your connection, then try again.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull()

    // Online, and it still won't download: the browser may keep the failure until a reload.
    await user.click(settings)
    expect(
      await screen.findByText('Couldn’t open Settings — reload Blankleaf, then try again.'),
    ).toBeInTheDocument()
    // In place of the first message, not under it.
    expect(toastStore.getState().toasts).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })
})

describe('a locked note whose lock screen can’t download', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  /** Lock the note shown (made-up data: it's never unlocked here). */
  const lockIt = (s: State) => {
    const id = s.session.activeTabId!
    const data = { v: 1, salt: 'AA', iv: 'AA', data: 'AA', iterations: 1000, origin: id } as const
    s.applyLock(id, data, 'Locked note')
  }

  it('says so in place of the note, and shows the lock screen on the next try', async () => {
    await freshApp('../features/lock/LockedNote', { setup: lockIt })
    expect(
      await screen.findByText('Couldn’t load the lock screen — check your connection.'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('app-root')).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).toBeNull()

    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn’t load the lock screen/)).toBeNull()
  })

  it('offers to reload when a try fails again while online', async () => {
    const reload = stubReload()
    await freshApp('../features/lock/LockedNote', { fails: 2, setup: lockIt })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByText('Couldn’t load the lock screen — reload Blankleaf, then try again.'),
    ).toBeInTheDocument()
    // The button that had the focus went with the last try: the keyboard carries on from here.
    expect(screen.getByRole('button', { name: 'Reload' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })
})

describe('the phone’s sheets when their code can’t download', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it('close again with a message, offer to reload if it keeps failing, and open later', async () => {
    const media = stubMedia({ phone: true })
    onTestFinished(() => media.restore())
    history.replaceState(null, '')
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { phoneStore, toastStore } = await freshApp('../features/phone/PhoneOverlays', {
      fails: 3,
    })
    // Their code loads with the phone layout. Nothing's open yet: nothing to say.
    await waitFor(() =>
      expect(console.error).toHaveBeenCalledWith(
        expect.stringMatching(/didn’t download/),
        expect.anything(),
      ),
    )
    expect(toastStore.getState().toasts).toHaveLength(0)

    const user = userEvent.setup()
    const tabs = screen.getByRole('button', { name: /^Open tabs/ })
    await user.click(tabs)
    expect(
      await screen.findByText('Couldn’t open your tabs — check your connection, then try again.'),
    ).toBeInTheDocument()
    expect(phoneStore.getState().stack).toEqual([])
    expect(screen.getByTestId('phone-shell')).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).toBeNull()

    // Online, and it still won't download: the browser may keep the failure until a reload.
    online.mockReturnValue(true)
    await user.click(tabs)
    expect(
      await screen.findByText('Couldn’t open your tabs — reload Blankleaf, then try again.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(toastStore.getState().toasts).toHaveLength(1)
    expect(phoneStore.getState().stack).toEqual([])

    await user.click(tabs)
    expect(await screen.findByRole('dialog', { name: 'Open tabs' })).toBeInTheDocument()
  })
})
