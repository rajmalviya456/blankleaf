import { EditorView } from '@codemirror/view'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { stubMedia } from '../../tests/media'
import { releaseActiveView, setActiveView } from '../features/editor/activeView'
import { Toaster } from './Toaster'
import { dismissByKey, savingWorksAgain, toast, toastStore, toastUntilSaved } from './toast'

beforeEach(() => toastStore.getState().clear())

const toaster = () => document.querySelector<HTMLElement>('[data-toaster]')!

describe('Toaster', () => {
  it('shows a toast and runs its action', async () => {
    const run = vi.fn()
    render(<Toaster />)
    act(() => void toast('Saved a copy', { action: { label: 'Undo', run } }))
    expect(screen.getByText('Saved a copy')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(run).toHaveBeenCalled()
    expect(screen.queryByText('Saved a copy')).toBeNull()
  })

  it('keeps at most 4', () => {
    render(<Toaster />)
    act(() => {
      for (let i = 0; i < 6; i++) toast(`msg ${i}`, { tone: 'error', durationMs: 0 })
    })
    expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(4)
    expect(screen.queryByText('msg 0')).toBeNull()
  })

  it('passing messages never push out one that stays until dismissed', () => {
    render(<Toaster />)
    act(() => {
      toast('A new version of Blankleaf is ready.', {
        durationMs: 0,
        action: { label: 'Reload', run: () => {} },
      })
      for (let i = 0; i < 6; i++) toast(`Copied ${i}`)
    })
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    // The passing ones still keep the stack short.
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual([
      'A new version of Blankleaf is ready.',
      'Copied 3',
      'Copied 4',
      'Copied 5',
    ])
  })

  it('waits while the pointer or keyboard focus is on a toast, then times out as usual', () => {
    vi.useFakeTimers()
    try {
      render(<Toaster />)
      act(() => void toast('Moved to Trash', { action: { label: 'Undo', run: () => {} } }))
      const undo = screen.getByRole('button', { name: 'Undo' })
      act(() => undo.focus())
      act(() => vi.advanceTimersByTime(20_000))
      // Still there, with focus still on Undo.
      expect(screen.getByText('Moved to Trash')).toBeInTheDocument()
      expect(undo).toHaveFocus()
      act(() => undo.blur())
      act(() => vi.advanceTimersByTime(20_000))
      expect(screen.queryByText('Moved to Trash')).toBeNull()

      act(() => void toast('Copied', { durationMs: 4000 }))
      const box = screen.getByText('Copied').parentElement!
      act(() => void box.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
      act(() => vi.advanceTimersByTime(10_000))
      expect(screen.getByText('Copied')).toBeInTheDocument()
      act(() => void box.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })))
      act(() => vi.advanceTimersByTime(4000))
      expect(screen.queryByText('Copied')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('wraps a long word, so the buttons stay on a narrow screen (WCAG 1.4.10)', () => {
    render(<Toaster />)
    const name = 'Saved “a-very-long-file-name-without-any-spaces-at-all-0123456789.txt”'
    act(() => void toast(name, { action: { label: 'Open', run: () => {} } }))
    expect(screen.getByText(name)).toHaveClass('min-w-0', 'wrap-anywhere')
  })
})

describe('Toaster on touch screens', () => {
  let media: ReturnType<typeof stubMedia>
  afterEach(() => media.restore())

  it('has 44px buttons on any touch screen, a tablet’s or a touch laptop’s too', () => {
    media = stubMedia({ touch: true })
    render(<Toaster />)
    act(() => void toast('Moved to Trash', { action: { label: 'Undo', run: () => {} } }))
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveClass('min-h-11')
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveClass('size-11')
  })

  it('keeps them small with only a mouse or trackpad', () => {
    media = stubMedia({ touch: false })
    render(<Toaster />)
    act(() => void toast('Moved to Trash', { action: { label: 'Undo', run: () => {} } }))
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveClass('min-h-11')
    expect(screen.getByRole('button', { name: 'Dismiss' })).not.toHaveClass('size-11')
  })
})

describe('Toaster for screen readers', () => {
  it('says each toast in a live region that’s there before it, with what it offers', async () => {
    render(<Toaster />)
    // There from the start: a live region that arrives with its words in it goes unsaid.
    const said = within(toaster()).getByRole('status')
    expect(said).toHaveTextContent('')
    act(() => void toast('Copied'))
    await waitFor(() => expect(said).toHaveTextContent('Copied'))
    act(() => void toast('Moved “x” to Trash', { action: { label: 'Undo', run: () => {} } }))
    await waitFor(() => expect(said).toHaveTextContent(/^Moved “x” to Trash\. Undo available\.$/))
    // The toasts themselves aren't live regions too: each is said once.
    expect(screen.getAllByRole('status')).toEqual([said])
  })

  it('says the same words again when they show again', async () => {
    render(<Toaster />)
    const said = within(toaster()).getByRole('status')
    act(() => void toast('Copied'))
    await waitFor(() => expect(said).toHaveTextContent('Copied'))
    act(() => void toast('Copied'))
    // Emptied first: words that don't change aren't said.
    expect(said).toHaveTextContent('')
    await waitFor(() => expect(said).toHaveTextContent('Copied'))
  })

  it('takes the words out as soon as the toast goes', async () => {
    const user = userEvent.setup()
    render(<Toaster />)
    const said = within(toaster()).getByRole('status')
    act(() => void toast('Copied'))
    await waitFor(() => expect(said).toHaveTextContent('Copied'))
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(said).toHaveTextContent('')
    expect(screen.queryByText('Copied')).toBeNull()
  })

  it('says errors at once, in a region of their own', async () => {
    render(<Toaster />)
    const urgent = toaster().querySelector('[aria-live="assertive"]')
    expect(urgent).toBeInTheDocument()
    act(() => void toast('Couldn’t save.', { tone: 'error', durationMs: 0 }))
    await waitFor(() => expect(urgent).toHaveTextContent('Couldn’t save.'))
    expect(within(toaster()).getByRole('status')).toHaveTextContent('')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says a toast shown before it started, once it has', async () => {
    toast('A new version of Blankleaf is ready.', {
      durationMs: 0,
      action: { label: 'Reload', run: () => {} },
    })
    render(<Toaster />)
    const said = within(toaster()).getByRole('status')
    expect(said).toHaveTextContent('')
    await waitFor(() =>
      expect(said).toHaveTextContent('A new version of Blankleaf is ready. Reload available.'),
    )
  })
})

describe('Toaster as part of the page', () => {
  it('is a named region, so its toasts are inside a landmark like the rest of the page', () => {
    render(<Toaster />)
    act(() => void toast('Moved “x” to Trash'))
    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(region).toHaveTextContent('Moved “x” to Trash')
    // Still left alone by modal dialogs, which hide the rest of the page.
    expect(region).toHaveAttribute('aria-live', 'off')
    act(() => toastStore.getState().clear())
  })
})

describe('Toaster and focus', () => {
  let media: ReturnType<typeof stubMedia>

  it('gives focus back to where it was once the toast it moved into goes (WCAG 2.4.3)', async () => {
    const user = userEvent.setup()
    const run = vi.fn()
    render(
      <>
        <button type="button">Note</button>
        <Toaster />
      </>,
    )
    const note = screen.getByRole('button', { name: 'Note' })
    act(() => note.focus())
    act(() => void toast('Moved “x” to Trash', { action: { label: 'Undo', run } }))
    await user.tab()
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(run).toHaveBeenCalledOnce()
    expect(document.activeElement).not.toBe(document.body)
    expect(note).toHaveFocus()

    // Dismiss too, on one that stays until dismissed (the backup reminder).
    act(() => void toast('Your notes live only in this browser.', { durationMs: 0 }))
    await user.tab()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(note).toHaveFocus()
  })

  it('if what had focus is gone by then, it goes to the note', async () => {
    media = stubMedia()
    const fine = window.matchMedia
    // A mouse or trackpad: focusing the note raises no on-screen keyboard.
    window.matchMedia = ((q: string) =>
      q === '(any-pointer: fine)'
        ? ({ matches: true, media: q } as MediaQueryList)
        : fine(q)) as typeof window.matchMedia
    const view = new EditorView({ doc: 'hello', parent: document.body })
    setActiveView(view)
    try {
      const user = userEvent.setup()
      const ui = (row: boolean) => (
        <>
          {row ? <button type="button">Note row</button> : null}
          <Toaster />
        </>
      )
      const { rerender } = render(ui(true))
      act(() => screen.getByRole('button', { name: 'Note row' }).focus())
      act(() => void toast('Moved “x” to Trash', { action: { label: 'Undo', run: () => {} } }))
      await user.tab()
      rerender(ui(false))
      await user.keyboard('{Enter}')
      expect(view.hasFocus).toBe(true)
    } finally {
      releaseActiveView(view)
      view.destroy()
      media.restore()
    }
  })
})

describe('toasts with a key', () => {
  it('one at a time: a new one takes its place, and dismissByKey takes it away', () => {
    render(<Toaster />)
    let first = 0
    act(() => void (first = toast('Storage is full', { tone: 'error', key: 'why' })))
    act(() => void toast('Copied'))
    let again = 0
    act(() => void (again = toast('Storage is full', { tone: 'error', key: 'why' })))
    expect(again).toBe(first)
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual(['Storage is full', 'Copied'])
    act(() => dismissByKey('why'))
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual(['Copied'])
  })

  it('what’s said until saved: one of each at a time, all gone once saving works again', () => {
    const msgs = () => toastStore.getState().toasts.map((t) => t.msg)
    const locked = 'Note locked here, but the locked copy isn’t saved yet.'
    toastUntilSaved('locked-copy', locked, { tone: 'warn', durationMs: 0 })
    toastUntilSaved('locked-copy', locked, { tone: 'warn', durationMs: 0 })
    toastUntilSaved('save-error', 'Couldn’t save to browser storage.', { durationMs: 0 })
    toast('Copied')
    expect(msgs()).toEqual([locked, 'Couldn’t save to browser storage.', 'Copied'])
    savingWorksAgain()
    expect(msgs()).toEqual(['Copied'])
  })

  it('its time starts again when it shows again', () => {
    vi.useFakeTimers()
    try {
      render(<Toaster />)
      act(() => void toast('Storage is full', { tone: 'error', key: 'why' }))
      act(() => vi.advanceTimersByTime(3000))
      act(() => void toast('Storage is full', { tone: 'error', key: 'why' }))
      expect(toastStore.getState().toasts).toHaveLength(1)
      act(() => vi.advanceTimersByTime(3000))
      expect(toastStore.getState().toasts).toHaveLength(1)
      act(() => vi.advanceTimersByTime(1000))
      expect(toastStore.getState().toasts).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Toaster while a dialog is open', () => {
  it('moves from the corner to the bottom middle, clear of the dialog’s edge', async () => {
    render(<Toaster />)
    act(() => void toast('Backup sent'))
    expect(toaster()).toHaveAttribute('data-place', 'corner')
    const dialog = document.createElement('div')
    dialog.setAttribute('data-surface', 'dialog')
    dialog.setAttribute('data-state', 'open')
    act(() => document.body.append(dialog))
    await waitFor(() => expect(toaster()).toHaveAttribute('data-place', 'middle'))
    act(() => dialog.remove())
    await waitFor(() => expect(toaster()).toHaveAttribute('data-place', 'corner'))
  })
})
