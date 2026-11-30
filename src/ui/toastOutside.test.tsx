import * as Dialog from '@radix-ui/react-dialog'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../tests/media'
import { DialogSurface } from './DialogSurface'
import { toast, toastStore } from './toast'
import { Toaster } from './Toaster'

let media: ReturnType<typeof stubMedia>
afterEach(() => {
  media?.restore()
  act(() => toastStore.setState({ toasts: [] }))
})

function Sheet({ open }: { open?: boolean }) {
  return (
    <Dialog.Root defaultOpen open={open}>
      <Dialog.Portal>
        <Dialog.Overlay data-testid="overlay" className="np-overlay fixed inset-0 z-40" />
        {/* As the app's dialogs are placed on laptops; on phones the sheet sets its own. */}
        <DialogSurface aria-describedby={undefined} className="fixed left-1/2 top-[8vh] z-50 w-96">
          <Dialog.Title>Settings</Dialog.Title>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** The z-index a Tailwind class gives `el` (z-50, z-[60]). */
const zIndex = (el: Element) => Number(/(?:^|\s)z-\[?(\d+)\]?(?=\s|$)/.exec(el.className)?.[1] ?? 0)
/** Whether `a` paints over `b`: a higher z-index, or the same one and later in the page. */
const paintsOver = (a: Element, b: Element) =>
  zIndex(a) > zIndex(b) ||
  (zIndex(a) === zIndex(b) && !!(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING))

describe.each([
  ['laptop', false],
  ['phone', true],
])('toasts over dialogs (%s)', (_, phone) => {
  it('tapping a toast’s Undo keeps the dialog open', async () => {
    media = stubMedia({ phone })
    render(
      <>
        <Sheet />
        <Toaster />
      </>,
    )
    act(() => void toast('Moved to Trash', { action: { label: 'Undo', run: () => {} } }))
    const undo = screen.getByText('Undo')
    await act(() => new Promise((r) => setTimeout(r, 0))) // Radix listens from the next tick
    fireEvent.pointerDown(undo)
    fireEvent.click(undo) // dismisses the toast: the button is gone by the time Radix looks
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  })

  it('a toast shows over an open dialog or sheet, and its Undo still works', async () => {
    media = stubMedia({ phone })
    const run = vi.fn()
    render(
      <>
        <Toaster />
        <Sheet />
      </>,
    )
    act(() => void toast('Moved “alpha” to Trash', { action: { label: 'Undo', run } }))
    const toaster = document.querySelector('[data-toaster]')!
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    // Opened after the app started, the dialog is later in the page: it would paint over a
    // toast with the same z-index.
    expect(paintsOver(toaster, dialog)).toBe(true)
    expect(paintsOver(toaster, screen.getByTestId('overlay'))).toBe(true)
    // A modal dialog turns pointer events off for the rest of the page: toasts turn them back on.
    expect(document.body.style.pointerEvents).toBe('none')
    expect(screen.getByText('Moved “alpha” to Trash').parentElement).toHaveClass(
      'pointer-events-auto',
    )
    const undo = screen.getByRole('button', { name: 'Undo' })
    await act(() => new Promise((r) => setTimeout(r, 0))) // Radix listens from the next tick
    fireEvent.pointerDown(undo)
    fireEvent.click(undo)
    expect(run).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  })

  it('screen readers still reach the toasts while a dialog is open', () => {
    media = stubMedia({ phone })
    render(
      <>
        <Toaster />
        <Sheet />
      </>,
    )
    act(() => void toast('Moved to Trash', { action: { label: 'Undo', run: () => {} } }))
    const toaster = document.querySelector('[data-toaster]')!
    expect(toaster.closest('[aria-hidden="true"]')).toBeNull()
  })
})

it('on phones, toasts show at the top while a sheet is open, clear of its buttons', async () => {
  media = stubMedia({ phone: true })
  const ui = (open: boolean) => (
    <>
      <Toaster />
      <Sheet open={open} />
    </>
  )
  const { rerender } = render(ui(true))
  act(() => void toast('Moved “alpha” to Trash', { action: { label: 'Undo', run: () => {} } }))
  const toaster = document.querySelector('[data-toaster]')!
  const at = () => (/(^|\s)top-/.test(toaster.className) ? 'top' : 'bottom')
  await waitFor(() => expect(at()).toBe('top'))
  expect(toaster.className).not.toMatch(/(^|\s)bottom-/)

  // Closed: back above the toolbar.
  rerender(ui(false))
  await waitFor(() => expect(at()).toBe('bottom'))
  expect(toaster.className).toMatch(/(^|\s)bottom-\[/)
})

it('on laptops, clicking a toast closes an open menu like any outside click', async () => {
  media = stubMedia({ phone: false })
  render(
    <>
      <DropdownMenu.Root defaultOpen modal={false}>
        <DropdownMenu.Trigger>Menu</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content>
            <DropdownMenu.Item>Rename</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Toaster />
    </>,
  )
  act(() => void toast('Saved'))
  expect(screen.getByRole('menu')).toBeTruthy()
  await act(() => new Promise((r) => setTimeout(r, 0))) // Radix listens from the next tick
  fireEvent.pointerDown(screen.getByText('Saved'))
  expect(screen.queryByRole('menu')).toBeNull()
})
