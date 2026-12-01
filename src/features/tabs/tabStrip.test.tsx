import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { createAppStore, initStore, useAppStore } from '../../store/store'
import { TabBar } from './TabBar'

/** The app shows the tab bar except in zen mode. */
function Strip() {
  const zen = useAppStore((s) => s.session.zen)
  return zen ? null : <TabBar />
}

function setup(contents: string[] = ['Groceries', 'Work', 'Ideas']) {
  const store = initStore(createAppStore())
  const ids = contents.map((c) => {
    const id = store.getState().newNote()
    store.getState().updateContent(id, c)
    return id
  })
  const user = userEvent.setup()
  render(<Strip />)
  return { ids, user, s: () => store.getState() }
}

const tab = (name: string | RegExp) => screen.getByRole('tab', { name })
const renameBox = () => screen.findByRole('textbox', { name: /rename/i })

afterEach(() => vi.restoreAllMocks())

describe('a half-done rename', () => {
  it('is kept when the tab closes (Alt+W) or the tab bar goes (zen mode)', async () => {
    const { user, ids, s } = setup()
    act(() => s().setUi({ renamingId: ids[0] }))
    let box = await renameBox()
    await user.clear(box)
    await user.type(box, 'Shopping')
    act(() => s().closeTab(ids[0]))
    expect(s().notes[ids[0]].title).toBe('Shopping')
    expect(s().ui.renamingId).toBeNull()

    act(() => s().setUi({ renamingId: ids[1] }))
    box = await renameBox()
    await user.clear(box)
    await user.type(box, 'Work plans')
    act(() => s().toggleZen())
    expect(s().notes[ids[1]].title).toBe('Work plans')
    expect(s().ui.renamingId).toBeNull()
  })
})

describe('the rename box is a text field', () => {
  it('right-click opens the field’s own menu, not the tab’s; middle-click keeps the tab', async () => {
    const { user, ids, s } = setup()
    await user.dblClick(tab(/Groceries/))
    const box = await renameBox()
    // Not cancelled: the browser shows its own menu (paste, spelling).
    expect(fireEvent.contextMenu(box)).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(fireEvent.mouseDown(box, { button: 1 })).toBe(true)
    fireEvent(box, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))
    expect(s().session.openTabIds).toContain(ids[0])
    expect(box).toHaveFocus()
  })
})

/** jsdom has no layout: put the tabs in a row, 100px each, so arrow keys can move one. */
function layOutTabs() {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const tabs = [...document.querySelectorAll('[role="tablist"] > *')]
    const i = tabs.findIndex((t) => t.contains(this))
    return i < 0 ? new DOMRect() : new DOMRect(i * 100, 0, 100, 28)
  })
}
/** How far a tab has moved aside, making way for the one being moved. */
const shift = (name: RegExp) =>
  Number(/translate3d\((-?[\d.]+)px/.exec(tab(name).parentElement!.style.transform)?.[1] ?? 0)

describe('moving a tab with the keyboard', () => {
  it('only Space picks a tab up: Enter is left to the tab', async () => {
    const { user } = setup()
    tab(/Ideas/).focus()
    await user.keyboard('{Enter}')
    expect(tab(/Ideas/)).not.toHaveAttribute('aria-pressed')
    await user.keyboard(' ')
    expect(tab(/Ideas/)).toHaveAttribute('aria-pressed', 'true')
    await user.keyboard('{Escape}')
    expect(tab(/Ideas/)).not.toHaveAttribute('aria-pressed')
  })

  it('says the note’s title and place, never its id; Enter drops, Escape puts it back', async () => {
    const { user, ids, s } = setup()
    layOutTabs()
    act(() => s().setActive(ids[0]))
    tab(/Groceries/).focus()
    const live = screen.getByRole('status')
    const neverAnId = () => ids.forEach((id) => expect(live.textContent).not.toContain(id))

    await user.keyboard(' ')
    expect(live).toHaveTextContent('Picked up Groceries. Position 1 of 3.')
    await user.keyboard('{ArrowRight}')
    expect(live).toHaveTextContent('Groceries moved to position 2 of 3.')
    neverAnId()
    await user.keyboard('{Enter}')
    expect(s().session.openTabIds).toEqual([ids[1], ids[0], ids[2]])
    expect(live).toHaveTextContent('Dropped Groceries at position 2 of 3.')
    neverAnId()

    await user.keyboard(' ')
    await user.keyboard('{ArrowRight}')
    await user.keyboard('{Escape}')
    expect(s().session.openTabIds).toEqual([ids[1], ids[0], ids[2]])
    expect(live).toHaveTextContent('Groceries is back at position 2 of 3.')
    neverAnId()
  })

  it('stays on its own side of the pinned tabs: no tab there makes way for it, or is said', async () => {
    const { user, ids, s } = setup(['Todo', 'Alpha', 'Beta'])
    act(() => {
      s().togglePin(ids[0])
      s().setActive(ids[2])
    })
    layOutTabs()
    const live = screen.getByRole('status')
    tab(/Beta/).focus()
    await user.keyboard(' ')
    await user.keyboard('{ArrowLeft}')
    expect(live).toHaveTextContent('Beta moved to position 2 of 3.')
    await user.keyboard('{ArrowLeft}')
    expect(live).toHaveTextContent('Beta moved to position 2 of 3.')
    expect(shift(/Todo/)).toBe(0)
    await user.keyboard('{Enter}')
    expect(s().session.openTabIds).toEqual([ids[0], ids[2], ids[1]])
    expect(live).toHaveTextContent('Dropped Beta at position 2 of 3.')

    // A pinned tab stays among the pinned ones.
    tab(/Todo/).focus()
    await user.keyboard(' ')
    await user.keyboard('{ArrowRight}')
    expect(live).toHaveTextContent('Picked up Todo. Position 1 of 3.')
    expect(shift(/Beta/)).toBe(0)
    await user.keyboard('{Enter}')
    expect(s().session.openTabIds).toEqual([ids[0], ids[2], ids[1]])
  })
})

describe('the list of all open tabs', () => {
  it('checks the current tab and says which are pinned', async () => {
    const { user, ids, s } = setup()
    act(() => {
      s().togglePin(ids[1])
      s().setActive(ids[0])
    })
    await user.click(screen.getByRole('button', { name: /all open tabs/i }))
    const menu = await screen.findByRole('menu')
    const item = (title: string) => within(menu).getByText(title).closest('[role^="menuitem"]')
    expect(item('Groceries')).toHaveAttribute('role', 'menuitemradio')
    expect(item('Groceries')).toHaveAttribute('aria-checked', 'true')
    expect(item('Ideas')).toHaveAttribute('aria-checked', 'false')
    expect(item('Work')).toHaveAccessibleName(/pinned/i)
    expect(item('Groceries')).toHaveAccessibleName('Groceries')
  })
})

describe('arrow keys along the tab strip', () => {
  let media: ReturnType<typeof stubMedia> | undefined
  afterEach(() => media?.restore())

  it('skip the note shown beside, which stays beside', async () => {
    // Two notes side by side need 900px.
    media = stubMedia({ wide: true })
    const { user, ids, s } = setup()
    act(() => {
      s().setActive(ids[0])
      s().setSplitNote(ids[2])
    })
    tab(/Groceries/).focus()
    await user.keyboard('{ArrowRight}')
    expect(tab(/Work/)).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(tab(/Groceries/)).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(tab(/Work/)).toHaveFocus()
    await user.keyboard('{Home}')
    await user.keyboard('{End}')
    expect(tab(/Work/)).toHaveFocus()
    expect(s().session).toMatchObject({ activeTabId: ids[1], splitNoteId: ids[2] })
  })

  it('below 900px, where the note beside can’t show, reach its tab like any other', async () => {
    media = stubMedia({ wide: false })
    const { user, ids, s } = setup()
    act(() => {
      s().setActive(ids[0])
      s().setSplitNote(ids[1])
    })
    tab(/Groceries/).focus()
    await user.keyboard('{ArrowRight}')
    expect(tab(/Work/)).toHaveFocus()
    expect(s().session.activeTabId).toBe(ids[1])
    await user.keyboard('{End}')
    expect(tab(/Ideas/)).toHaveFocus()
    await user.keyboard('{Home}')
    expect(tab(/Groceries/)).toHaveFocus()
    expect(s().session.activeTabId).toBe(ids[0])
  })
})

describe('the mouse wheel over the tab strip', () => {
  const strip = () => screen.getByRole('tablist', { name: 'Open notes' })
  /** jsdom has no layout: give the strip a width, a scroll width and a scroll position. */
  function layOut(scrollWidth: number, clientWidth = 400) {
    let left = 0
    Object.defineProperties(strip(), {
      scrollWidth: { configurable: true, value: scrollWidth },
      clientWidth: { configurable: true, value: clientWidth },
      scrollLeft: {
        configurable: true,
        get: () => left,
        set: (v: number) => (left = Math.min(Math.max(v, 0), scrollWidth - clientWidth)),
      },
    })
  }
  const many = Array.from({ length: 15 }, (_, i) => `note ${i + 1}`)

  it('scrolls a strip that overflows sideways', () => {
    setup(many)
    layOut(2000)
    // Handled here, so nothing else scrolls as well.
    expect(fireEvent.wheel(strip(), { deltaY: 100 })).toBe(false)
    expect(strip().scrollLeft).toBe(100)
    fireEvent.wheel(strip(), { deltaY: -40 })
    expect(strip().scrollLeft).toBe(60)
    // A wheel that counts in lines goes about as far as one counting in pixels.
    fireEvent.wheel(strip(), { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE })
    expect(strip().scrollLeft).toBeGreaterThan(100)
  })

  it('leaves sideways scrolling, Shift or Ctrl with the wheel, and a strip that fits alone', () => {
    setup(many)
    layOut(2000)
    expect(fireEvent.wheel(strip(), { deltaX: 80, deltaY: 10 })).toBe(true)
    expect(fireEvent.wheel(strip(), { deltaY: 100, shiftKey: true })).toBe(true)
    expect(fireEvent.wheel(strip(), { deltaY: 100, ctrlKey: true })).toBe(true)
    expect(strip().scrollLeft).toBe(0)
    layOut(400)
    expect(fireEvent.wheel(strip(), { deltaY: 100 })).toBe(true)
    expect(strip().scrollLeft).toBe(0)
  })
})

describe('the tab menu on a short screen', () => {
  it('fits the space it has and scrolls (17 items on a phone held sideways)', async () => {
    setup()
    fireEvent.contextMenu(tab(/Ideas/))
    expect(await screen.findByRole('menu')).toHaveClass(
      'max-h-[var(--radix-context-menu-content-available-height)]',
      'overflow-y-auto',
    )
  })
})

describe('the tab menu from the keyboard', () => {
  // Safari sends no "contextmenu" for these keys (nor does jsdom): the tab opens its menu itself.
  it.each([
    ['the menu key', { key: 'ContextMenu' }],
    ['Shift+F10', { key: 'F10', shiftKey: true }],
  ])('opens on %s, once, even where the browser opens it too', async (_, keys) => {
    setup()
    const ideas = tab(/Ideas/)
    ideas.focus()
    fireEvent.keyDown(ideas, keys)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    // Where the browser also opens it (Chrome), the menu is the same one.
    fireEvent.contextMenu(ideas)
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })

  it('leaves other keys alone', async () => {
    setup()
    fireEvent.keyDown(tab(/Ideas/), { key: 'F10' })
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('the tab menu offers only what would do something', () => {
  it('Close others and Close tabs to the right are off when they would close nothing', async () => {
    const { ids, s, user } = setup()
    // The last tab has nothing to its right.
    fireEvent.contextMenu(tab(/Ideas/))
    const right = await screen.findByRole('menuitem', { name: 'Close tabs to the right' })
    expect(right).toHaveAttribute('data-disabled')
    expect(screen.getByRole('menuitem', { name: 'Close others' })).not.toHaveAttribute(
      'data-disabled',
    )
    await user.keyboard('{Escape}')
    // Pinned tabs stay open, so with every other tab pinned there's nothing to close.
    act(() => {
      s().togglePin(ids[1])
      s().togglePin(ids[2])
    })
    fireEvent.contextMenu(tab(/Groceries/))
    expect(await screen.findByRole('menuitem', { name: 'Close others' })).toHaveAttribute(
      'data-disabled',
    )
  })
})

describe('moving a tab from its menu, without dragging it', () => {
  const menuItem = async (title: RegExp, name: string) => {
    fireEvent.contextMenu(tab(title))
    return screen.findByRole('menuitem', { name })
  }

  it('Move right and Move left move it one place, and say where it is now', async () => {
    const { ids, s, user } = setup()
    await user.click(await menuItem(/Groceries/, 'Move right'))
    expect(s().session.openTabIds).toEqual([ids[1], ids[0], ids[2]])
    expect(screen.getByText('Groceries moved to position 2 of 3.')).toHaveAttribute(
      'aria-live',
      'polite',
    )
    await user.click(await menuItem(/Groceries/, 'Move left'))
    expect(s().session.openTabIds).toEqual(ids)
    expect(screen.getByText('Groceries moved to position 1 of 3.')).toBeInTheDocument()
  })

  it('keeps the moved tab in view, where the strip scrolls, and focus on it', async () => {
    const { ids, s, user } = setup()
    act(() => s().setActive(ids[0]))
    const scrolled: Element[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this)
    })
    tab(/Groceries/).focus()
    fireEvent.keyDown(tab(/Groceries/), { key: 'F10', shiftKey: true })
    fireEvent.contextMenu(tab(/Groceries/))
    await user.click(await screen.findByRole('menuitem', { name: 'Move right' }))
    expect(scrolled).toContain(tab(/Groceries/).parentElement)
    expect(tab(/Groceries/)).toHaveFocus()
  })

  it('are off at the ends of the strip, and where the tab would cross the pinned tabs', async () => {
    const { ids, s, user } = setup()
    act(() => s().togglePin(ids[0]))
    const off = async (title: RegExp, name: string) => {
      expect(await menuItem(title, name)).toHaveAttribute('data-disabled')
      await user.keyboard('{Escape}')
    }
    await off(/Groceries/, 'Move left')
    await off(/Groceries/, 'Move right')
    await off(/Work/, 'Move left')
    await off(/Ideas/, 'Move right')
    expect(await menuItem(/Work/, 'Move right')).not.toHaveAttribute('data-disabled')
  })
})

describe('the ✕ on a tab', () => {
  const closes = () => [
    ...document.querySelectorAll<HTMLElement>('[role="tablist"] button[aria-label^="Close "]'),
  ]

  it('shows on every tab on a laptop with a touch screen, where a finger can’t hover', () => {
    const stubbed = window.matchMedia
    window.matchMedia = ((q: string) =>
      ({
        matches: q === '(any-pointer: coarse)',
        media: q,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList) as typeof window.matchMedia
    try {
      setup()
      expect(closes()).toHaveLength(3)
      for (const b of closes()) expect(b).not.toHaveClass('opacity-0')
    } finally {
      window.matchMedia = stubbed
    }
  })

  it('is a 44px target on touch screens; the strip makes room for it', () => {
    const media = stubMedia({ touch: true })
    try {
      setup()
      for (const b of closes()) expect(b).toHaveClass('size-11')
      expect(tab(/Groceries/).parentElement).toHaveClass('h-11')
      expect(screen.getByRole('tablist').closest('header')).toHaveClass('h-12')
    } finally {
      media.restore()
    }
  })

  it('keeps its small look with a mouse', () => {
    setup()
    for (const b of closes()) {
      expect(b).toHaveClass('size-4.5')
      expect(b).not.toHaveClass('size-11')
    }
    expect(tab(/Groceries/).parentElement).toHaveClass('h-7')
    expect(screen.getByRole('tablist').closest('header')).toHaveClass('h-9')
  })

  it('on an inactive tab, takes no click until hover shows it (mouse only)', () => {
    const { ids, s } = setup()
    act(() => s().setActive(ids[0]))
    const hidden = closes().filter((b) => b.classList.contains('opacity-0'))
    expect(hidden).toHaveLength(2)
    for (const b of hidden) {
      expect(b).toHaveClass('pointer-events-none', 'group-hover:pointer-events-auto')
    }
    // The active tab's shows, and takes clicks.
    const shown = closes().find((b) => !hidden.includes(b))!
    expect(shown).not.toHaveClass('pointer-events-none')
  })
})

describe('holding a tab on a touch screen', () => {
  let media: ReturnType<typeof stubMedia> | undefined
  afterEach(() => {
    // The drag's own clean-up runs a moment after the finger lifts.
    act(() => void vi.runOnlyPendingTimers())
    vi.useRealTimers()
    media?.restore()
  })
  function touchSetup() {
    media = stubMedia({ touch: true })
    vi.useFakeTimers()
    const out = setup()
    return { ...out, live: screen.getByRole('status'), t: tab(/Groceries/) }
  }
  const at = (x: number) => ({ clientX: x, clientY: 10 })
  // A finger sends pointer events (the menu's long-press) and touch events (the drag's).
  const down = (el: HTMLElement) => {
    fireEvent.pointerDown(el, { pointerType: 'touch', pointerId: 7, ...at(10) })
    fireEvent.touchStart(el, { touches: [at(10)], changedTouches: [at(10)] })
  }
  const move = (el: HTMLElement, x: number) => {
    fireEvent.pointerMove(el, { pointerType: 'touch', pointerId: 7, ...at(x) })
    fireEvent.touchMove(el, { touches: [at(x)], changedTouches: [at(x)] })
  }
  const lift = (el: HTMLElement, x: number) => {
    fireEvent.pointerUp(el, { pointerType: 'touch', pointerId: 7, ...at(x) })
    fireEvent.touchEnd(el, { changedTouches: [at(x)] })
  }
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

  it('held still, opens its menu without picking the tab up', () => {
    const { t, live } = touchSetup()
    down(t)
    wait(800)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(t).not.toHaveAttribute('aria-pressed')
    expect(live).not.toHaveTextContent('Picked up')
    lift(t, 10)
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('a finger that drifts a little is still holding still', () => {
    const { t, live } = touchSetup()
    down(t)
    wait(300)
    move(t, 12)
    wait(500)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(t).not.toHaveAttribute('aria-pressed')
    expect(live).not.toHaveTextContent('Picked up')
    lift(t, 12)
  })

  it('held, then moved, drags the tab and opens no menu', () => {
    const { t, live } = touchSetup()
    down(t)
    wait(300)
    move(t, 40)
    expect(t).toHaveAttribute('aria-pressed', 'true')
    expect(live).toHaveTextContent('Picked up Groceries')
    wait(800)
    expect(screen.queryByRole('menu')).toBeNull()
    lift(t, 40)
  })

  it('moved once its menu is open, closes the menu and drags the tab', () => {
    const { t } = touchSetup()
    down(t)
    wait(800)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    move(t, 40)
    expect(t).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('menu')).toBeNull()
    lift(t, 40)
  })

  it('a swipe that starts on a tab scrolls the strip: no drag, no menu', () => {
    const { t, live } = touchSetup()
    down(t)
    wait(50)
    move(t, 40)
    // The browser takes the touch to scroll the strip.
    fireEvent.pointerCancel(t, { pointerType: 'touch', pointerId: 7 })
    wait(800)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(t).not.toHaveAttribute('aria-pressed')
    expect(live).not.toHaveTextContent('Picked up')
    fireEvent.touchEnd(t, { changedTouches: [at(40)] })
  })

  it('a mouse or trackpad beside the touch screen still drags tabs', () => {
    const { t, live } = touchSetup()
    fireEvent.pointerDown(t, { pointerType: 'mouse', button: 0, ...at(10) })
    fireEvent.mouseDown(t, { button: 0, ...at(10) })
    fireEvent.mouseMove(t, at(40))
    expect(t).toHaveAttribute('aria-pressed', 'true')
    expect(live).toHaveTextContent('Picked up Groceries')
    fireEvent.mouseUp(t, at(40))
  })

  it('a mouse drag keeps a tab off the pinned tabs too: none makes way for it, or is said', () => {
    const { ids, s, live } = touchSetup()
    act(() => s().togglePin(ids[0]))
    layOutTabs()
    const t = tab(/Ideas/)
    fireEvent.pointerDown(t, { pointerType: 'mouse', button: 0, ...at(250) })
    fireEvent.mouseDown(t, { button: 0, ...at(250) })
    fireEvent.mouseMove(t, at(240))
    // Over the pinned tab.
    fireEvent.mouseMove(t, at(50))
    expect(live).toHaveTextContent('Ideas moved to position 2 of 3.')
    expect(shift(/Groceries/)).toBe(0)
    fireEvent.mouseUp(t, at(50))
    expect(s().session.openTabIds).toEqual([ids[0], ids[2], ids[1]])
  })
})
