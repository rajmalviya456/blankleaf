import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from '../../app/App'
import type { NoteMode } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'

const PYTHON = 'import os\n\ndef main():\n    print(os.getcwd())\n'

/** A new note, Plain text (auto) or, when Settings make new notes Markdown, Markdown (auto). */
function setup(mode: NoteMode = 'plain') {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ mode })
  render(<App />)
  const chip = screen.getByRole('status', { name: 'Format detected' })
  return { id, chip, s: () => store.getState(), user: userEvent.setup() }
}

const settle = () => new Promise((r) => setTimeout(r, 50))

describe('after auto-detect picks a format', () => {
  it('says what it picked, and Undo puts the note back as it was', async () => {
    const { id, s, user, chip } = setup()
    const was = { mode: s().notes[id].mode, wrap: s().notes[id].wrap }
    act(() => s().updateContent(id, PYTHON))
    await waitFor(() => expect(chip).toHaveTextContent('Detected Python'))
    expect(s().notes[id].wrap).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Undo: back to Plain text (auto)' }))
    expect(s().notes[id]).toMatchObject({ language: 'auto', ...was })
    expect(chip).toBeEmptyDOMElement()
    // Undo was a choice: more of the same doesn't bring the guess back.
    act(() => s().updateContent(id, PYTHON + '\nimport sys\n'))
    await settle()
    expect(s().notes[id].language).toBe('auto')
    expect(chip).toBeEmptyDOMElement()
  })

  it('on a Markdown (auto) note, Undo keeps it Markdown', async () => {
    const { id, s, user, chip } = setup('markdown')
    act(() => s().updateContent(id, PYTHON))
    await waitFor(() => expect(chip).toHaveTextContent('Detected Python'))
    expect(s().notes[id].mode).toBe('plain')
    await user.click(screen.getByRole('button', { name: 'Undo: back to Markdown (auto)' }))
    expect(s().notes[id]).toMatchObject({ language: 'auto', mode: 'markdown', wrap: true })
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.cm-content')))
  })

  it('isn’t shown when the guess changes nothing you can see', async () => {
    const { id, s, chip } = setup('markdown')
    act(() => s().updateContent(id, '# Groceries\n- **milk**'))
    await waitFor(() => expect(s().notes[id].language).toBe('markdown'))
    await settle()
    expect(chip).toBeEmptyDOMElement()
  })

  it('a Markdown note’s list of "milk: 2" items stays Markdown', async () => {
    const { id, s, chip } = setup('markdown')
    act(() => s().updateContent(id, 'Shopping:\n- milk: 2\n- eggs: 12'))
    await settle()
    expect(s().notes[id]).toMatchObject({ language: 'auto', mode: 'markdown' })
    expect(chip).toBeEmptyDOMElement()
  })

  it('goes away when the format is picked by hand', async () => {
    const { id, s, chip } = setup()
    act(() => s().updateContent(id, PYTHON))
    await waitFor(() => expect(chip).toHaveTextContent('Detected Python'))
    act(() => s().setLanguage(id, 'ruby'))
    expect(chip).toBeEmptyDOMElement()
  })

  it('can be closed', async () => {
    const { id, s, user, chip } = setup()
    act(() => s().updateContent(id, PYTHON))
    await user.click(await screen.findByRole('button', { name: 'Close' }))
    expect(chip).toBeEmptyDOMElement()
    expect(s().notes[id].language).toBe('python')
  })

  it('on phones: big enough to tap, and up top, clear of the line being typed at the bottom', async () => {
    const { id, s, chip } = setup()
    act(() => s().updateContent(id, PYTHON))
    await screen.findByRole('button', { name: 'Close' })
    expect(chip).toHaveClass('max-sm:top-2', 'max-sm:bottom-auto')
    expect(screen.getByRole('button', { name: /^Undo:/ })).toHaveClass('max-sm:min-h-11')
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('max-sm:size-11')
  })

  // Toasts stack at the bottom right of the window, over everything (WCAG 2.4.11): on a laptop
  // the chip sits at the other side, so a toast never hides it, focused or not. The Readability
  // panel sits there too: the chip is drawn over it.
  it('on a laptop: at the bottom left, clear of the toasts at the right', async () => {
    const { id, s, chip } = setup()
    act(() => s().updateContent(id, PYTHON))
    await screen.findByRole('button', { name: 'Close' })
    const toaster = document.querySelector('[data-toaster]')!
    const side = (el: Element) =>
      [...el.classList].filter((c) => /^(left|right)-/.test(c)).map((c) => c.split('-')[0])
    expect(side(toaster)).toEqual(['right'])
    expect(side(chip)).toEqual(['left'])
    expect(chip).toHaveClass('bottom-3', 'z-20')
  })

  it('isn’t shown for a format chosen by hand', async () => {
    const { id, s, chip } = setup()
    act(() => {
      s().setLanguage(id, 'python')
      s().updateContent(id, PYTHON)
    })
    await settle()
    expect(chip).toBeEmptyDOMElement()
  })
})

describe('the chip for keyboard and screen reader users', () => {
  it('speaks in a status region that was there, empty, before it', async () => {
    const { id, s, chip } = setup()
    expect(chip).toBeEmptyDOMElement()
    act(() => s().updateContent(id, PYTHON))
    await waitFor(() => expect(chip).toHaveTextContent('Detected Python'))
    expect(screen.getByRole('status', { name: 'Format detected' })).toBe(chip)
  })

  afterEach(() => void vi.useRealTimers())

  it('stays while it has focus or the pointer, then gets its full time again', async () => {
    const { id, s, chip } = setup()
    act(() => s().updateContent(id, PYTHON))
    await waitFor(() => expect(chip).toHaveTextContent('Detected Python'))
    const box = chip.firstElementChild!
    // Held by the pointer, then timed from here on (Testing Library's waits need real timers).
    fireEvent.mouseEnter(box)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    act(() => screen.getByRole('button', { name: /^Undo:/ }).focus())
    fireEvent.mouseLeave(box)
    act(() => void vi.advanceTimersByTime(30_000))
    expect(chip).toHaveTextContent('Detected Python')
    act(() => (document.querySelector('.cm-content') as HTMLElement).focus())
    act(() => void vi.advanceTimersByTime(9_000))
    fireEvent.mouseEnter(box)
    act(() => void vi.advanceTimersByTime(30_000))
    expect(chip).toHaveTextContent('Detected Python')
    fireEvent.mouseLeave(box)
    act(() => void vi.advanceTimersByTime(9_000))
    expect(chip).toHaveTextContent('Detected Python')
    act(() => void vi.advanceTimersByTime(1_500))
    expect(chip).toBeEmptyDOMElement()
  })

  it('closed from the keyboard, it puts the cursor back in the note', async () => {
    const { id, s, user, chip } = setup()
    act(() => s().updateContent(id, PYTHON))
    const close = await screen.findByRole('button', { name: 'Close' })
    act(() => close.focus())
    await user.keyboard('{Enter}')
    expect(chip).toBeEmptyDOMElement()
    expect(document.activeElement).toBe(document.querySelector('.cm-content'))
  })

  it('undone from the keyboard, too', async () => {
    const { id, s, user, chip } = setup()
    act(() => s().updateContent(id, PYTHON))
    await waitFor(() => expect(chip).toHaveTextContent('Detected Python'))
    act(() => screen.getByRole('button', { name: /^Undo:/ }).focus())
    await user.keyboard(' ')
    expect(s().notes[id].language).toBe('auto')
    expect(document.activeElement).toBe(document.querySelector('.cm-content'))
  })
})
