import * as AlertDialog from '@radix-ui/react-alert-dialog'
import * as Dialog from '@radix-ui/react-dialog'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useEffect, useRef, useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../tests/media'
import { releaseActiveView, setActiveView } from '../features/editor/activeView'
import { DialogSurface } from './DialogSurface'

let media: ReturnType<typeof stubMedia>
afterEach(() => media?.restore())

function Demo({ alert = false }: { alert?: boolean }) {
  const [open, setOpen] = useState(true)
  if (alert)
    return (
      <AlertDialog.Root open={open} onOpenChange={setOpen}>
        <AlertDialog.Portal>
          <DialogSurface kind="alert" className="fixed left-1/2 top-1/3 w-80 p-4">
            <AlertDialog.Title>Sure?</AlertDialog.Title>
            <AlertDialog.Description>Gone for good.</AlertDialog.Description>
            <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
          </DialogSurface>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    )
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <DialogSurface
          aria-describedby={undefined}
          className="fixed left-1/2 top-[8vh] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 p-4 shadow-2xl"
        >
          <Dialog.Title>Settings</Dialog.Title>
          <p>Body</p>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const drag = (handle: Element, dy: number) => {
  fireEvent.pointerDown(handle, { clientY: 100, pointerId: 1 })
  fireEvent.pointerMove(handle, { clientY: 100 + dy, pointerId: 1 })
  fireEvent.pointerUp(handle, { clientY: 100 + dy, pointerId: 1 })
}

describe('DialogSurface', () => {
  it('is a centred dialog on laptop, with the given classes and no handle', () => {
    media = stubMedia({ phone: false })
    render(<Demo />)
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(dialog).toHaveAttribute('data-surface', 'dialog')
    expect(dialog.className).toContain('top-[8vh]')
    expect(screen.queryByTestId('sheet-handle')).toBeNull()
  })

  it('is a bottom sheet on phone: keeps padding, drops centring, adds a handle', () => {
    media = stubMedia({ phone: true })
    render(<Demo />)
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(dialog).toHaveAttribute('data-surface', 'sheet')
    expect(dialog.className).toContain('p-4')
    expect(dialog.className).not.toMatch(/top-\[8vh\]|left-1\/2|-translate-x-1\/2|w-\[min/)
    expect(dialog.className).toContain('bottom-[var(--kb,0px)]')
    expect(screen.getByTestId('sheet-handle')).toBeInTheDocument()
  })

  it('on a phone its bottom padding is its own plus the safe area (none over the keyboard), never 0', () => {
    media = stubMedia({ phone: true })
    const pad =
      'pb-[max(0.5rem,calc(var(--sheet-pb,0px)+max(0px,env(safe-area-inset-bottom)-var(--kb,0px))))]'
    const { unmount } = render(<Demo />)
    let sheet = screen.getByRole('dialog', { name: 'Settings' })
    // p-4 stays for the sides and top; the bottom is 1rem on top of the home bar's inset.
    expect(sheet.className).toContain(pad)
    expect(sheet.className).toContain('p-4')
    expect(sheet.className).not.toContain('pb-[env(safe-area-inset-bottom)]')
    expect(sheet.style.getPropertyValue('--sheet-pb')).toBe('calc(var(--spacing) * 4)')
    unmount()

    // A pb-… of its own is folded in, not left to fight the sheet's.
    render(
      <Dialog.Root open>
        <Dialog.Portal>
          <DialogSurface aria-describedby={undefined} className="fixed w-80 px-2 pb-3">
            <Dialog.Title>Actions</Dialog.Title>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>,
    )
    sheet = screen.getByRole('dialog', { name: 'Actions' })
    expect(sheet.className).toContain(pad)
    expect(sheet.className.split(' ')).not.toContain('pb-3')
    expect(sheet.style.getPropertyValue('--sheet-pb')).toBe('calc(var(--spacing) * 3)')
  })

  it('a sheet with no bottom padding of its own still gets 0.5rem, or the inset if larger', () => {
    media = stubMedia({ phone: true })
    render(
      <Dialog.Root open>
        <Dialog.Portal>
          <DialogSurface aria-describedby={undefined} className="fixed w-96 px-2">
            <Dialog.Title>Tabs</Dialog.Title>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>,
    )
    const sheet = screen.getByRole('dialog', { name: 'Tabs' })
    expect(sheet.className).toContain(
      'pb-[max(0.5rem,calc(var(--sheet-pb,0px)+max(0px,env(safe-area-inset-bottom)-var(--kb,0px))))]',
    )
    expect(sheet.style.getPropertyValue('--sheet-pb')).toBe('')
  })

  it('the handle sits at the top of the sheet: a p-… of the dialog’s pads only its sides', () => {
    media = stubMedia({ phone: true })
    render(<Demo />)
    const sheet = screen.getByRole('dialog', { name: 'Settings' })
    expect(sheet.className.split(' ')).toContain('pt-0')
    expect(sheet.firstElementChild).toBe(screen.getByTestId('sheet-handle'))
  })

  it('on laptops it sets no sheet padding', () => {
    media = stubMedia({ phone: false })
    render(<Demo />)
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(dialog.className).not.toContain('--sheet-pb')
    expect(dialog.style.getPropertyValue('--sheet-pb')).toBe('')
  })

  it('dragging the handle down 100px closes it; 30px springs back', () => {
    media = stubMedia({ phone: true })
    render(<Demo />)
    drag(screen.getByTestId('sheet-handle'), 30)
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    drag(screen.getByTestId('sheet-handle'), 100)
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  })

  it('works for alert dialogs too', () => {
    media = stubMedia({ phone: true })
    render(<Demo alert />)
    expect(screen.getByRole('alertdialog', { name: 'Sure?' })).toHaveAttribute(
      'data-surface',
      'sheet',
    )
    drag(screen.getByTestId('sheet-handle'), 120)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

/** A field that takes focus once it's on the page, as the tab rename box and search panel do. */
function FindField() {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return <input ref={ref} aria-label="Find" />
}

/**
 * Opened the way the app's dialogs are: from a shortcut or the store, with no Dialog.Trigger
 * for Radix to hand focus back to. ⌘K in the "Note" box opens it; "Find" closes it and shows a
 * field that takes focus (as a palette command can); "Gone" removes the Note box.
 */
function FromStore({
  alert = false,
  onCloseAutoFocus,
}: {
  alert?: boolean
  onCloseAutoFocus?(e: Event): void
}) {
  const [open, setOpen] = useState(false)
  const [finding, setFinding] = useState(false)
  const [gone, setGone] = useState(false)
  const Root = alert ? AlertDialog.Root : Dialog.Root
  const Portal = alert ? AlertDialog.Portal : Dialog.Portal
  const Title = alert ? AlertDialog.Title : Dialog.Title
  return (
    <>
      {!gone && (
        <input aria-label="Note" onKeyDown={(e) => e.key === 'k' && e.metaKey && setOpen(true)} />
      )}
      <button type="button">Elsewhere</button>
      {finding && <FindField />}
      <Root open={open} onOpenChange={setOpen}>
        <Portal>
          <DialogSurface
            kind={alert ? 'alert' : 'dialog'}
            aria-describedby={undefined}
            className="fixed w-80"
            onCloseAutoFocus={onCloseAutoFocus}
          >
            <Title>Palette</Title>
            {alert && <AlertDialog.Description>Pick one.</AlertDialog.Description>}
            <input aria-label="Command" autoFocus />
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                setFinding(true)
              }}
            >
              Find
            </button>
            <button type="button" onClick={() => setGone(true)}>
              Gone
            </button>
          </DialogSurface>
        </Portal>
      </Root>
    </>
  )
}

/**
 * A dialog that stays open (Settings) with a button that opens a second one on top of it, as
 * Set password… does. "Gone" in the second takes that button away (the row swapped it).
 */
function Stacked() {
  const [inner, setInner] = useState(false)
  const [opener, setOpener] = useState(true)
  return (
    <>
      <input aria-label="Note" />
      <Dialog.Root open>
        <Dialog.Portal>
          <DialogSurface aria-describedby={undefined} className="fixed w-80">
            <Dialog.Title>Outer</Dialog.Title>
            {opener && (
              <button type="button" onClick={() => setInner(true)}>
                Open inner
              </button>
            )}
            <button type="button">Stays</button>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={inner} onOpenChange={setInner}>
        <Dialog.Portal>
          <DialogSurface aria-describedby={undefined} className="fixed w-80">
            <Dialog.Title>Inner</Dialog.Title>
            <button type="button" onClick={() => setOpener(false)}>
              Gone
            </button>
          </DialogSurface>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}

describe('focus when a dialog closes', () => {
  const note = () => screen.getByRole('textbox', { name: 'Note' })
  async function openFromNote() {
    const user = userEvent.setup()
    const box = note()
    await user.click(box)
    await user.keyboard('{Meta>}k{/Meta}')
    expect(await screen.findByRole('textbox', { name: 'Command' })).toHaveFocus()
    return { user, box }
  }

  it('goes back to what had focus when it opened (there is no trigger to go back to)', async () => {
    media = stubMedia({ phone: false })
    render(<FromStore />)
    const { user, box } = await openFromNote()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(box).toHaveFocus())
    await user.keyboard('x')
    expect(box).toHaveValue('x')
  })

  it('alert dialogs and sheets do the same', async () => {
    media = stubMedia({ phone: true })
    render(<FromStore alert />)
    const { user, box } = await openFromNote()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(box).toHaveFocus())
  })

  /** A mouse or trackpad, or none (a phone): what `(any-pointer: fine)` answers. */
  function pointer(fine: boolean) {
    const stubbed = window.matchMedia
    window.matchMedia = ((q: string) =>
      q === '(any-pointer: fine)'
        ? ({ matches: fine, media: q } as MediaQueryList)
        : stubbed(q)) as typeof window.matchMedia
    return () => void (window.matchMedia = stubbed)
  }

  async function closeWithOpenerGone(fine: boolean) {
    const view = new EditorView({ doc: 'hello', parent: document.body })
    setActiveView(view)
    const restore = pointer(fine)
    try {
      render(<FromStore />)
      const { user } = await openFromNote()
      await user.click(screen.getByRole('button', { name: 'Gone' }))
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await act(() => new Promise((r) => setTimeout(r, 20)))
      return view.hasFocus
    } finally {
      restore()
      releaseActiveView(view)
      view.destroy()
    }
  }

  it('falls back to the note’s editor when what had focus is gone', async () => {
    media = stubMedia({ phone: false })
    expect(await closeWithOpenerGone(true)).toBe(true)
  })

  it('with a dialog still open under it, it falls back inside that dialog, not to the note', async () => {
    media = stubMedia({ phone: false })
    const view = new EditorView({ doc: 'hello', parent: document.body })
    setActiveView(view)
    const restore = pointer(true)
    try {
      render(<Stacked />)
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: 'Open inner' }))
      const inner = await screen.findByRole('dialog', { name: 'Inner' })
      await user.click(screen.getByRole('button', { name: 'Gone' }))
      await user.keyboard('{Escape}')
      await waitFor(() => expect(inner).not.toBeInTheDocument())
      await act(() => new Promise((r) => setTimeout(r, 20)))
      expect(view.hasFocus).toBe(false)
      expect(screen.getByRole('dialog', { name: 'Outer' })).toContainElement(
        document.activeElement as HTMLElement,
      )
    } finally {
      restore()
      releaseActiveView(view)
      view.destroy()
    }
  })

  it('on a touch-only phone it doesn’t focus the note in its place (no keyboard popping up)', async () => {
    media = stubMedia({ phone: true, touch: true })
    expect(await closeWithOpenerGone(false)).toBe(false)
  })

  it('leaves focus where the dialog’s own handler put it (it called preventDefault)', async () => {
    media = stubMedia({ phone: false })
    render(
      <FromStore
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          screen.getByRole('button', { name: 'Elsewhere' }).focus()
        }}
      />,
    )
    const { user } = await openFromNote()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus())
    // And stays there once the dialog's close has fully run.
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus()
  })

  it('a handler that doesn’t prevent it still runs, and focus still goes back', async () => {
    media = stubMedia({ phone: false })
    const calls: string[] = []
    render(<FromStore onCloseAutoFocus={() => calls.push('closed')} />)
    const { user, box } = await openFromNote()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(box).toHaveFocus())
    expect(calls).toEqual(['closed'])
  })

  it('keeps focus that the closing action moved on (a field that took it)', async () => {
    media = stubMedia({ phone: false })
    render(<FromStore />)
    const { user } = await openFromNote()
    await user.click(screen.getByRole('button', { name: 'Find' }))
    const find = await screen.findByRole('textbox', { name: 'Find' })
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(find).toHaveFocus()
  })

  it('doesn’t pull focus out of a dialog that is still open (StrictMode re-runs effects)', async () => {
    media = stubMedia({ phone: false })
    render(
      <StrictMode>
        <FromStore />
      </StrictMode>,
    )
    const user = userEvent.setup()
    const box = note()
    await user.click(box)
    let focused = 0
    box.addEventListener('focus', () => focused++)
    await user.keyboard('{Meta>}k{/Meta}')
    const command = await screen.findByRole('textbox', { name: 'Command' })
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(command).toHaveFocus()
    expect(focused).toBe(0)
  })
})

describe('Escape while an input method is composing', () => {
  it('only cancels the Japanese or Chinese conversion: the dialog stays open', async () => {
    media = stubMedia({ phone: false })
    render(<FromStore />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('textbox', { name: 'Note' }))
    await user.keyboard('{Meta>}k{/Meta}')
    const field = await screen.findByRole('textbox', { name: 'Command' })
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
    // Safari says so with keyCode 229 instead.
    fireEvent.keyDown(field, { key: 'Escape', keyCode: 229 })
    expect(screen.getByRole('dialog', { name: 'Palette' })).toBeInTheDocument()
    fireEvent.keyDown(field, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
