import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppStore, getStore, initStore } from '../../store/store'
import { Rail } from './Rail'
import { SidePanel } from './SidePanel'

const s = () => getStore().getState()
const notesButton = () => screen.getByRole('button', { name: 'Notes' })
const panel = () => screen.queryByRole('complementary', { name: 'Side panel' })

/** A mouse resting on `el`, then held there for `ms`. */
function hover(el: Element, ms = 0, pointerType = 'mouse') {
  fireEvent.pointerOver(el, { pointerType })
  fireEvent.pointerEnter(el, { pointerType })
  act(() => void vi.advanceTimersByTime(ms))
}
function leave(el: Element, ms = 0) {
  fireEvent.pointerOut(el, { pointerType: 'mouse' })
  fireEvent.pointerLeave(el, { pointerType: 'mouse' })
  act(() => void vi.advanceTimersByTime(ms))
}

beforeEach(() => {
  vi.useFakeTimers()
  initStore(createAppStore())
  render(
    <div>
      <Rail />
      <SidePanel />
    </div>,
  )
})

describe('peeking at the hidden side panel', () => {
  it('shows the panel while the mouse rests on a rail button, without pinning it', () => {
    hover(notesButton(), 300)
    expect(panel()).toBeInTheDocument()
    expect(panel()).toHaveAttribute('data-peek')
    expect(screen.getByRole('list', { name: 'Notes' })).toBeInTheDocument()
    expect(s().session.sidebar.open).toBe(false)
    expect(notesButton()).toHaveAttribute('aria-pressed', 'false')
  })

  it('doesn’t open when the mouse only passes over the button', () => {
    hover(notesButton(), 100)
    leave(notesButton(), 1000)
    expect(panel()).not.toBeInTheDocument()
  })

  it('hides again shortly after the mouse leaves', () => {
    hover(notesButton(), 300)
    leave(notesButton(), 300)
    expect(panel()).not.toBeInTheDocument()
    expect(s().session.sidebar.open).toBe(false)
  })

  it('stays while the mouse moves from the rail into the panel', () => {
    hover(notesButton(), 300)
    leave(notesButton(), 50)
    hover(panel()!, 1000)
    expect(panel()).toBeInTheDocument()
    leave(panel()!, 300)
    expect(panel()).not.toBeInTheDocument()
  })

  it('shows the panel of whichever button the mouse moves to', () => {
    hover(notesButton(), 300)
    leave(notesButton())
    hover(screen.getByRole('button', { name: 'Search' }), 300)
    expect(s().ui.sidebarPeek).toBe('search')
  })

  it('pins the panel when the button is clicked while peeking', () => {
    hover(notesButton(), 300)
    fireEvent.click(notesButton())
    expect(s().session.sidebar).toMatchObject({ open: true, panel: 'notes' })
    expect(panel()).not.toHaveAttribute('data-peek')
    leave(notesButton(), 1000)
    expect(panel()).toBeInTheDocument()
  })

  it('does nothing while the panel is already open', () => {
    act(() => s().setSidebar({ open: true, panel: 'notes' }))
    hover(screen.getByRole('button', { name: 'Search' }), 1000)
    expect(s().ui.sidebarPeek).toBeNull()
    expect(s().session.sidebar.panel).toBe('notes')
  })

  it('doesn’t peek for touch or pen', () => {
    hover(notesButton(), 1000, 'touch')
    hover(notesButton(), 1000, 'pen')
    expect(panel()).not.toBeInTheDocument()
  })

  it('closes on Escape', () => {
    hover(notesButton(), 300)
    fireEvent.keyDown(panel()!, { key: 'Escape' })
    expect(panel()).not.toBeInTheDocument()
  })

  it('stays while something in it has the focus, and hides once the focus leaves', () => {
    hover(notesButton(), 300)
    const inside = document.createElement('button')
    panel()!.append(inside)
    act(() => inside.focus())
    leave(panel()!, 1000)
    expect(panel()).toBeInTheDocument()
    act(() => inside.blur())
    act(() => void vi.advanceTimersByTime(300))
    expect(panel()).not.toBeInTheDocument()
  })

  it('isn’t kept when the panel is opened another way', () => {
    hover(notesButton(), 300)
    act(() => s().toggleSidebar())
    expect(s().ui.sidebarPeek).toBeNull()
  })
})
