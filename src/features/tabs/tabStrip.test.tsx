import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
  it('skip the note shown beside, which stays beside', async () => {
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

describe('the tab menu offers only what would do something', () => {
  it('Close others and Close to the right are off when they would close nothing', async () => {
    const { ids, s, user } = setup()
    // The last tab has nothing to its right.
    fireEvent.contextMenu(tab(/Ideas/))
    const right = await screen.findByRole('menuitem', { name: 'Close to the right' })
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
