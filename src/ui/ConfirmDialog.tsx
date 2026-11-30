import * as AlertDialog from '@radix-ui/react-alert-dialog'
import type { ReactNode } from 'react'
import { DialogSurface } from './DialogSurface'
import { useIsTouch } from '../lib/media'
import { useBackStackEntry } from '../features/phone/useBackStackEntry'

interface Props {
  open: boolean
  onOpenChange(open: boolean): void
  title: ReactNode
  description: ReactNode
  confirmLabel: string
  onConfirm(): void
  danger?: boolean
  /** Where focus goes once it closes (call preventDefault to move it yourself). */
  onCloseAutoFocus?(e: Event): void
}

/** Small yes/no dialog for destructive or surprising actions. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  danger = false,
  onCloseAutoFocus,
}: Props) {
  useBackStackEntry(open, () => onOpenChange(false))
  const touch = useIsTouch()
  // A finger needs 44px, on a tablet as on a phone; a mouse pointer, much less.
  const size = `max-sm:min-h-11 rounded-md px-3 py-1.5 text-ui-12.5${touch ? ' min-h-11' : ''}`
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="np-overlay fixed inset-0 z-40" />
        <DialogSurface
          kind="alert"
          onCloseAutoFocus={onCloseAutoFocus}
          className="fixed left-1/2 top-1/3 z-50 w-[min(340px,calc(100vw-32px))] -translate-x-1/2 rounded-lg border border-border bg-bg-elev p-4 shadow-xl"
        >
          <AlertDialog.Title className="text-sm font-medium text-fg">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-1.5 text-ui-12.5 leading-snug text-fg-muted">
            {description}
          </AlertDialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel className={`${size} text-fg-muted hover:bg-bg-hover`}>
              Cancel
            </AlertDialog.Cancel>
            <AlertDialog.Action
              onClick={onConfirm}
              className={[
                size,
                danger ? 'bg-danger text-danger-fg' : 'bg-accent text-accent-fg',
              ].join(' ')}
            >
              {confirmLabel}
            </AlertDialog.Action>
          </div>
        </DialogSurface>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
