import { EditorView } from '@codemirror/view'
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { getActiveView } from '../editor/activeView'
import { phoneStore } from './phoneStore'
import { useKeyboardInset } from './useKeyboardInset'

type VV = { height: number; offsetTop: number; scale: number; listeners: Set<() => void> }
let vv: VV | null = null
function mockViewport(height: number, offsetTop = 0) {
  vv = { height, offsetTop, scale: 1, listeners: new Set() }
  const target = vv
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: {
      get height() {
        return target.height
      },
      get offsetTop() {
        return target.offsetTop
      },
      get scale() {
        return target.scale
      },
      addEventListener: (_: string, cb: () => void) => target.listeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => target.listeners.delete(cb),
    },
  })
}
const resizeViewport = (height: number) =>
  act(() => {
    vv!.height = height
    vv!.listeners.forEach((cb) => cb())
  })
/** Pinch zoom: the visible part of the page shrinks by the zoom, wherever it's panned to. */
const zoomViewport = (scale: number, offsetTop = 0) =>
  act(() => {
    vv!.scale = scale
    vv!.height = 800 / scale
    vv!.offsetTop = offsetTop
    vv!.listeners.forEach((cb) => cb())
  })

let media: ReturnType<typeof stubMedia>
beforeEach(() => {
  phoneStore.setState({ stack: [], previewByTab: {} })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
})
afterEach(() => {
  media?.restore()
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined })
})

describe('useKeyboardInset', () => {
  it('reports how much the keyboard covers', () => {
    mockViewport(800)
    const { result } = renderHook(() => useKeyboardInset())
    expect(result.current).toBe(0)
    resizeViewport(500)
    expect(result.current).toBe(300)
  })

  it('is 0 without visualViewport', () => {
    const { result } = renderHook(() => useKeyboardInset())
    expect(result.current).toBe(0)
  })
})

function setup() {
  media = stubMedia({ phone: true })
  const store = initStore(createAppStore())
  render(<App />)
  return { s: () => store.getState() }
}
const toolbar = () => screen.queryByRole('toolbar', { name: 'Editor toolbar' })

describe('phone toolbar dock', () => {
  it('is a named region, so screen readers can jump to it', () => {
    const { s } = setup()
    act(() => void s().newNote())
    const region = screen.getByRole('region', { name: 'Editor tools' })
    expect(region).toContainElement(screen.getByRole('toolbar', { name: 'Editor toolbar' }))
  })

  it('stays above the keyboard: --kb follows the covered height', () => {
    mockViewport(800)
    const { s } = setup()
    act(() => void s().newNote())
    const shell = screen.getByTestId('phone-shell')
    expect(shell.style.getPropertyValue('--kb')).toBe('0px')
    resizeViewport(480)
    expect(shell.style.getPropertyValue('--kb')).toBe('320px')
    expect(toolbar()).toBeInTheDocument()
  })

  it('pinch zoom isn’t the keyboard: --kb stays 0', () => {
    mockViewport(800)
    const { s } = setup()
    act(() => void s().newNote())
    const shell = screen.getByTestId('phone-shell')
    zoomViewport(2)
    expect(shell.style.getPropertyValue('--kb')).toBe('0px')
    zoomViewport(2, 150)
    expect(shell.style.getPropertyValue('--kb')).toBe('0px')
    expect(document.documentElement.style.getPropertyValue('--kb')).toBe('0px')
    // Back at normal size, the keyboard counts again.
    zoomViewport(1)
    resizeViewport(480)
    expect(shell.style.getPropertyValue('--kb')).toBe('320px')
  })

  it('the keyboard opening while zoomed in still lifts the dock above it', () => {
    mockViewport(800)
    const { s } = setup()
    act(() => void s().newNote())
    const shell = screen.getByTestId('phone-shell')
    zoomViewport(2)
    // A 320px keyboard: at 2x, what's left of the screen shows half as much of the page.
    act(() => {
      vv!.height = (800 - 320) / 2
      vv!.listeners.forEach((cb) => cb())
    })
    expect(shell.style.getPropertyValue('--kb')).toBe('320px')
  })

  it('the keyboard closing while zoomed in lets the dock back down', () => {
    mockViewport(800)
    const { s } = setup()
    act(() => void s().newNote())
    const shell = screen.getByTestId('phone-shell')
    resizeViewport(480)
    expect(shell.style.getPropertyValue('--kb')).toBe('320px')
    act(() => {
      vv!.scale = 2
      vv!.height = (800 - 320) / 2
      vv!.offsetTop = 100
      vv!.listeners.forEach((cb) => cb())
    })
    expect(shell.style.getPropertyValue('--kb')).toBe('320px')
    act(() => {
      vv!.height = 800 / 2
      vv!.listeners.forEach((cb) => cb())
    })
    expect(shell.style.getPropertyValue('--kb')).toBe('0px')
  })

  it('panning around while zoomed in isn’t pulled back to the top-left', () => {
    mockViewport(800)
    const { s } = setup()
    act(() => void s().newNote())
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      zoomViewport(2, 150)
      expect(scrollTo).not.toHaveBeenCalled()
    } finally {
      scrollTo.mockRestore()
    }
  })

  it('compact: note actions and text size move to the note menu', () => {
    const { s } = setup()
    act(() => void s().newNote())
    expect(toolbar()).toBeInTheDocument()
    for (const name of [
      'Copy all text',
      'Download',
      'Share via link…',
      'Move to Trash',
      'Larger text',
      'Smaller text',
    ])
      expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.getByRole('button', { name: 'Bold' })).toBeInTheDocument()
  })

  it('hidden in Preview, in zen, and when the toolbar setting is off', () => {
    const { s } = setup()
    let id = ''
    act(() => {
      id = s().newNote()
      s().setNoteMode(id, 'markdown')
    })
    expect(toolbar()).toBeInTheDocument()
    act(() => phoneStore.getState().setPreview(id, true))
    expect(toolbar()).toBeNull()
    act(() => phoneStore.getState().setPreview(id, false))
    act(() => s().toggleZen())
    expect(toolbar()).toBeNull()
    act(() => s().toggleZen())
    act(() => s().updateSettings({ showToolbar: false }))
    expect(toolbar()).toBeNull()
  })

  it('"More tools" appears only when the row overflows, and scrolls it', () => {
    const { s } = setup()
    act(() => void s().newNote())
    const row = toolbar()!
    Object.defineProperty(row, 'clientWidth', { configurable: true, value: 300 })
    Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 300 })
    act(() => void row.dispatchEvent(new Event('scroll')))
    expect(screen.queryByRole('button', { name: 'More tools' })).toBeNull()
    Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 700 })
    act(() => void window.dispatchEvent(new Event('resize')))
    const more = screen.getByRole('button', { name: 'More tools' })
    let scrolledBy = 0
    row.scrollBy = ((o: ScrollToOptions) => (scrolledBy = o.left ?? 0)) as typeof row.scrollBy
    act(() => more.click())
    expect(scrolledBy).toBeGreaterThan(0)
  })

  it('"More tools" jumps instead of gliding when the system asks for reduced motion', () => {
    const { s } = setup()
    act(() => void s().newNote())
    const row = toolbar()!
    Object.defineProperty(row, 'clientWidth', { configurable: true, value: 300 })
    Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 700 })
    act(() => void window.dispatchEvent(new Event('resize')))
    const scrolls: ScrollToOptions[] = []
    row.scrollBy = ((o: ScrollToOptions) => void scrolls.push(o)) as typeof row.scrollBy
    const more = () => screen.getByRole('button', { name: 'More tools' })
    act(() => more().click())
    expect(scrolls.at(-1)?.behavior).toBe('smooth')
    // Reduced motion on; every other query answers as stubMedia says.
    const stubbed = window.matchMedia
    window.matchMedia = ((q: string) =>
      q === '(prefers-reduced-motion: reduce)'
        ? ({ matches: true, media: q } as MediaQueryList)
        : stubbed(q)) as typeof window.matchMedia
    try {
      act(() => more().click())
      expect(scrolls.at(-1)?.behavior).toBe('auto')
    } finally {
      window.matchMedia = stubbed
    }
  })
})

describe('the keyboard and the cursor', () => {
  // The shell scrolls the cursor line into view with an effect-only dispatch.
  const scroll = expect.objectContaining({ effects: expect.anything() })

  it('the keyboard opening over the note keeps the cursor line in view', () => {
    mockViewport(800)
    const { s } = setup()
    act(() => void s().newNote())
    const view = getActiveView()!
    act(() => view.focus())
    const dispatch = vi.spyOn(view, 'dispatch')
    resizeViewport(480)
    expect(dispatch).toHaveBeenCalledWith(scroll)
  })

  it('hiding the keyboard leaves the note where it was scrolled', () => {
    mockViewport(800)
    const { s } = setup()
    act(() => void s().newNote())
    const view = getActiveView()!
    act(() => view.focus())
    resizeViewport(480)
    const dispatch = vi.spyOn(view, 'dispatch')
    resizeViewport(800)
    expect(dispatch).not.toHaveBeenCalledWith(scroll)
  })

  it('turning the phone with the keyboard up keeps the cursor line in view', async () => {
    mockViewport(800)
    media = stubMedia({ phone: true, touch: true })
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    render(<App />)
    const before = getActiveView()!
    act(() => before.focus())
    resizeViewport(500)
    // Scrolled down the note, so the layout drawn next doesn't scroll to the cursor by itself.
    act(() => store.getState().setViewState(id, { scrollTop: 400 }))
    const dispatch = vi.spyOn(EditorView.prototype, 'dispatch')
    try {
      media.set({ phone: false })
      await act(() => new Promise((r) => requestAnimationFrame(() => r(null))))
      expect(getActiveView()).not.toBe(before)
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ scrollIntoView: true }))
    } finally {
      dispatch.mockRestore()
    }
  })

  it('a field outside the note bringing the keyboard up doesn’t scroll the note', () => {
    mockViewport(800)
    const { s } = setup()
    act(() => void s().newNote())
    const view = getActiveView()!
    const field = document.body.appendChild(document.createElement('input'))
    try {
      act(() => field.focus())
      const dispatch = vi.spyOn(view, 'dispatch')
      resizeViewport(480)
      expect(dispatch).not.toHaveBeenCalledWith(scroll)
      // And it going away again, with the note still not focused.
      resizeViewport(800)
      expect(dispatch).not.toHaveBeenCalledWith(scroll)
    } finally {
      field.remove()
    }
  })
})

describe('the on-screen keyboard in the laptop layout (tablets)', () => {
  const scroll = expect.objectContaining({ effects: expect.anything() })
  /** An iPad or Android tablet with no keyboard attached, or a phone held sideways. */
  function tablet(touch = true) {
    media = stubMedia({ phone: false, touch })
    const store = initStore(createAppStore())
    store.getState().newNote()
    render(<App />)
  }

  it('keeps the status bar, toasts and the cursor line above the keyboard', () => {
    mockViewport(800)
    tablet()
    const root = screen.getByTestId('app-root')
    const view = getActiveView()!
    act(() => view.focus())
    const dispatch = vi.spyOn(view, 'dispatch')
    resizeViewport(500)
    expect(root.style.getPropertyValue('--kb')).toBe('300px')
    expect(document.documentElement.style.getPropertyValue('--kb')).toBe('300px')
    expect(root.className).toContain('pb-[var(--kb,0px)]')
    expect(document.querySelector('[data-toaster]')!.className).toContain('var(--kb,0px)')
    expect(dispatch).toHaveBeenCalledWith(scroll)
  })

  it('keeps the page where it is: iOS would push the tabs and toolbar up off the screen', () => {
    mockViewport(800)
    tablet()
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      act(() => {
        vv!.height = 500
        vv!.offsetTop = 120
        vv!.listeners.forEach((cb) => cb())
      })
      expect(scrollTo).toHaveBeenCalledWith(0, 0)
    } finally {
      scrollTo.mockRestore()
    }
  })

  it('marks the page while the keyboard is up, so centred dialogs move up out of its way', () => {
    mockViewport(800)
    tablet()
    const root = document.documentElement
    expect(root).not.toHaveAttribute('data-kb')
    resizeViewport(500)
    expect(root).toHaveAttribute('data-kb')
    resizeViewport(800)
    expect(root).not.toHaveAttribute('data-kb')
  })

  it('leaves a laptop with a mouse alone', () => {
    mockViewport(800)
    tablet(false)
    resizeViewport(500)
    expect(screen.getByTestId('app-root').style.getPropertyValue('--kb')).toBe('0px')
    expect(document.documentElement.style.getPropertyValue('--kb')).toBe('')
  })
})
