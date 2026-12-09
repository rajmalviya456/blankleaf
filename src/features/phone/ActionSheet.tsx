import * as Dialog from '@radix-ui/react-dialog'
import type { LucideIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { focusAfterClose } from './focusAfterClose'

export interface ActionItem {
  label: string
  icon?: LucideIcon
  danger?: boolean
  disabled?: boolean
  onSelect(): void
}

const SHEET = 'fixed left-1/2 top-1/3 w-80 -translate-x-1/2 px-2 pb-3'

/** A list of 48px actions in a bottom sheet. Choosing one closes the sheet first. */
export function ActionSheet({
  title,
  items,
  open,
  onClose,
}: {
  title: string
  items: ActionItem[]
  open: boolean
  onClose(): void
}) {
  // What had focus as the sheet opened: a row's ⋯ in the Tabs sheet.
  const [opener] = useState(() => document.activeElement)
  // Where focus goes if that row goes with what was chosen (its tab closed or moved to Trash),
  // as its ✕ sends it: worked out while the row is still there.
  const after = useRef<HTMLElement | null>(null)
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            const target = after.current
            after.current = null
            if (!opener || opener.isConnected || !target?.isConnected) return
            e.preventDefault()
            target.focus()
          }}
          className={SHEET}
        >
          <Dialog.Title
            dir="auto"
            className="truncate px-3 pb-1 pt-1 text-ui-12 font-medium text-fg-muted"
          >
            {title}
          </Dialog.Title>
          <ul>
            {items.map(({ label, icon: Icon, danger, disabled, onSelect }) => (
              <li key={label}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    after.current = opener && focusAfterClose(opener)
                    onClose()
                    onSelect()
                  }}
                  className={[
                    'flex h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-ui-15 active:bg-bg-hover disabled:opacity-40',
                    danger ? 'text-danger' : 'text-fg',
                  ].join(' ')}
                >
                  {Icon && <Icon size={18} className="shrink-0 opacity-80" aria-hidden />}
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
