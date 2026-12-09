/** The pieces most dialogs draw the same way: the dimmed backdrop and the title bar's close button. */
import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'

/** The dimmed backdrop behind a dialog. */
export function DialogOverlay() {
  return <Dialog.Overlay className="np-overlay fixed inset-0 z-40" />
}

/** The ✕ at the end of a dialog's title bar. */
export function DialogCloseButton({ label = 'Close' }: { label?: string }) {
  return (
    <Dialog.Close
      aria-label={label}
      className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg"
    >
      <X size={15} />
    </Dialog.Close>
  )
}

/** A dialog's title bar: its title, then the close button. */
export function DialogHeader({
  children,
  closeLabel,
  titleClassName = 'text-sm font-medium text-fg',
}: {
  children: ReactNode
  closeLabel?: string
  titleClassName?: string
}) {
  return (
    <div className="flex items-center justify-between border-b border-border px-4 py-3">
      <Dialog.Title className={titleClassName}>{children}</Dialog.Title>
      <DialogCloseButton label={closeLabel} />
    </div>
  )
}
