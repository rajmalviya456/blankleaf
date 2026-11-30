import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { DropZone } from './DropZone'

afterEach(() => vi.useRealTimers())

const LINK = ['text/uri-list', 'text/plain', 'text/html']
const FILES = ['Files']

/** A drag event as a browser sends it: jsdom has no DataTransfer. */
function drag(
  type: string,
  target: EventTarget,
  types: string[],
  relatedTarget: EventTarget | null = null,
) {
  const e = new Event(type, { bubbles: true, cancelable: true })
  const dataTransfer = { types, files: [] as File[], dropEffect: 'link', getData: () => '' }
  Object.defineProperties(e, {
    dataTransfer: { value: dataTransfer },
    relatedTarget: { value: relatedTarget },
  })
  act(() => void target.dispatchEvent(e))
  return { prevented: e.defaultPrevented, dropEffect: dataTransfer.dropEffect }
}

const overlay = () => screen.queryByText('Drop to import')

describe('a link or text dropped where text doesn’t go', () => {
  it('does nothing: the browser doesn’t open the link in place of the app', () => {
    render(
      <>
        <button type="button">Bold</button>
        <DropZone />
      </>,
    )
    const bold = screen.getByRole('button', { name: 'Bold' })
    for (const type of ['dragenter', 'dragover'])
      expect(drag(type, bold, LINK)).toEqual({ prevented: true, dropEffect: 'none' })
    expect(drag('drop', bold, LINK).prevented).toBe(true)
    expect(overlay()).toBeNull()
  })

  it('still lands in the note’s text and in fields, but not on a part of the note that isn’t text', () => {
    render(
      <>
        <div contentEditable suppressContentEditableWarning>
          <p>Buy milk</p>
          <span contentEditable={false}>a widget</span>
        </div>
        <input aria-label="Search" />
        <input type="checkbox" aria-label="Done" />
        <DropZone />
      </>,
    )
    for (const el of [
      screen.getByText('Buy milk'),
      screen.getByRole('textbox', { name: 'Search' }),
    ])
      for (const type of ['dragenter', 'dragover', 'drop'])
        expect(drag(type, el, LINK)).toEqual({ prevented: false, dropEffect: 'link' })
    for (const el of [screen.getByText('a widget'), screen.getByRole('checkbox')])
      expect(drag('dragover', el, LINK)).toEqual({ prevented: true, dropEffect: 'none' })
  })
})

describe('the Drop to import overlay', () => {
  function setup() {
    initStore(createAppStore())
    render(
      <>
        <p>Status bar</p>
        <DropZone />
      </>,
    )
    // A toast: one that times out takes itself off the page.
    const toast = document.body.appendChild(document.createElement('p'))
    toast.textContent = 'Saved to this browser'
    onTestFinished(() => toast.remove())
    return { bar: screen.getByText('Status bar'), toast }
  }

  it('goes as the files leave the window, though what they were over went away meanwhile', () => {
    const { bar, toast } = setup()
    drag('dragenter', toast, FILES)
    expect(overlay()).toBeInTheDocument()
    // The toast times out under the pointer: what's under it now is entered, and the toast,
    // no longer on the page, is left (an event the window never hears).
    toast.remove()
    drag('dragenter', bar, FILES)
    drag('dragleave', toast, FILES, bar)
    drag('dragover', bar, FILES)
    expect(overlay()).toBeInTheDocument()
    // Then out of the window: left, and nothing entered.
    drag('dragleave', bar, FILES)
    expect(overlay()).toBeNull()
  })

  it('goes once no drag has come for a moment, when even the last leave went unheard', () => {
    vi.useFakeTimers()
    const { toast } = setup()
    drag('dragenter', toast, FILES)
    toast.remove()
    // Out of the window as the toast went: the leave is the toast's.
    drag('dragleave', toast, FILES)
    expect(overlay()).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(1000))
    expect(overlay()).toBeNull()
  })

  it('stays while the files move over the page or are held still there', () => {
    vi.useFakeTimers()
    const { bar, toast } = setup()
    drag('dragenter', toast, FILES)
    // Onto the status bar. Safari says nothing of where the pointer went as it leaves the toast.
    drag('dragenter', bar, FILES)
    drag('dragleave', toast, FILES)
    for (let i = 0; i < 6; i++) {
      // Held still, the browser still sends a dragover every few hundred milliseconds.
      drag('dragover', bar, FILES)
      act(() => void vi.advanceTimersByTime(400))
    }
    expect(overlay()).toBeInTheDocument()
    drag('drop', bar, FILES)
    expect(overlay()).toBeNull()
  })
})
