import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { Toolbar } from './Toolbar'

/**
 * jsdom has no layout: give whatever scrolls sideways (overflow-x-auto) `room` px of width
 * holding `content` px of tools, as on an 800px tablet with the Notes panel open.
 */
function layOut(room: number, content: number) {
  const scrolls = (el: Element) => el.classList.contains('overflow-x-auto')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return scrolls(this) ? room : 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return scrolls(this) ? content : 0
    },
  })
}
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth')
})

/** A plain prose note: its toolbar has every group, so it's the widest. */
function setup() {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ content: 'A few words of plain text' })
  render(<Toolbar noteId={id} />)
  const toolbar = screen.getByRole('toolbar', { name: 'Editor toolbar' })
  const row = toolbar.matches('.overflow-x-auto')
    ? toolbar
    : toolbar.querySelector<HTMLElement>('.overflow-x-auto')!
  return { toolbar, row }
}

describe('a toolbar that doesn’t fit even with its tools folded away', () => {
  it('keeps More tools in view: it doesn’t scroll away with the tools', () => {
    layOut(480, 670)
    const { toolbar, row } = setup()
    const more = screen.getByRole('button', { name: 'More tools' })
    expect(toolbar).toContainElement(more)
    expect(row).not.toContainElement(more)
  })

  it('scrolls its tools sideways with a mouse wheel', () => {
    layOut(480, 670)
    const { row } = setup()
    fireEvent.wheel(row, { deltaY: 120 })
    expect(row.scrollLeft).toBe(120)
    // Wheels that count in lines (Firefox) go a line's worth each.
    fireEvent.wheel(row, { deltaY: 1, deltaMode: 1 })
    expect(row.scrollLeft).toBe(136)
  })

  it('leaves the wheel alone when everything fits', () => {
    layOut(900, 670)
    const { row } = setup()
    fireEvent.wheel(row, { deltaY: 120 })
    expect(row.scrollLeft).toBe(0)
  })
})
