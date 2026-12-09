import * as Dialog from '@radix-ui/react-dialog'
import { fireEvent, render, screen } from '@testing-library/react'
import { DialogCloseButton, DialogHeader, DialogOverlay } from './DialogChrome'

function Open({
  children,
  onOpenChange,
}: {
  children: React.ReactNode
  onOpenChange?: (o: boolean) => void
}) {
  return (
    <Dialog.Root open onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <DialogOverlay />
        <Dialog.Content aria-describedby={undefined}>{children}</Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

describe('dialog chrome', () => {
  it('draws the shared overlay', () => {
    render(<Open>{<Dialog.Title>T</Dialog.Title>}</Open>)
    expect(document.querySelector('.np-overlay')?.className).toBe('np-overlay fixed inset-0 z-40')
  })

  it('renders the header: title, then a labelled close button', () => {
    const onOpenChange = vi.fn()
    render(
      <Open onOpenChange={onOpenChange}>
        <DialogHeader closeLabel="Close settings">Settings</DialogHeader>
      </Open>,
    )
    const title = screen.getByRole('heading', { name: 'Settings' })
    expect(title.className).toBe('text-sm font-medium text-fg')
    expect(title.parentElement!.className).toBe(
      'flex items-center justify-between border-b border-border px-4 py-3',
    )
    const close = screen.getByRole('button', { name: 'Close settings' })
    expect(close.className).toBe(
      'grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg',
    )
    expect(close.querySelector('svg')).not.toBeNull()
    fireEvent.click(close)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('takes the title classes and defaults the close label', () => {
    render(
      <Open>
        <DialogHeader titleClassName="truncate pr-4 text-sm font-medium text-fg">
          Share “x”
        </DialogHeader>
      </Open>,
    )
    expect(screen.getByRole('heading', { name: 'Share “x”' }).className).toBe(
      'truncate pr-4 text-sm font-medium text-fg',
    )
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('offers the close button alone, for headers laid out differently', () => {
    render(
      <Open>
        <Dialog.Title>T</Dialog.Title>
        <DialogCloseButton />
      </Open>,
    )
    expect(screen.getByRole('button', { name: 'Close' }).tagName).toBe('BUTTON')
  })
})
