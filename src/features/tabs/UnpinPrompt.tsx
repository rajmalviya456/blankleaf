import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { useRef } from 'react'
import { displayTitle } from '../../domain/title'
import { getStore, useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'

/**
 * Where focus goes once the tab has closed, when the prompt was opened from its row in the
 * phone's Tabs sheet: as with ✕ on any tab, the next row's Close, or the one before it, or else
 * the sheet's first control. None from anywhere else.
 */
function focusAfterClose(from: Element | null): HTMLElement | null {
  const row = from?.closest('li')
  if (!row?.querySelector('[data-action="close"]')) return null
  const near = row.nextElementSibling ?? row.previousElementSibling
  const close = near?.querySelector<HTMLElement>('[data-action="close"]')
  if (close) return close
  const sheet = row.closest('[role="dialog"]')
  const controls = [...(sheet?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
  return controls.find((b) => !row.contains(b)) ?? null
}

/** "Unpin and close?" — shown when closing a pinned tab. */
export function UnpinPrompt() {
  const unpinId = useAppStore((s) => s.ui.unpinPromptId)
  const note = useAppStore((s) => (unpinId ? s.notes[unpinId] : null))
  const s = () => getStore().getState()
  const setUnpinId = (id: string | null) => s().setUi({ unpinPromptId: id })
  // What had focus as the prompt opened (the tab's ✕), and where focus goes if that goes too.
  const opener = useRef<Element | null>(null)
  const after = useRef<HTMLElement | null>(null)

  return (
    <AlertDialog.Root open={unpinId !== null} onOpenChange={(o) => !o && setUnpinId(null)}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="np-overlay fixed inset-0 z-40" />
        <DialogSurface
          kind="alert"
          onOpenAutoFocus={() => (opener.current = document.activeElement)}
          onCloseAutoFocus={(e) => {
            const to = after.current
            after.current = null
            // Not to the sheet as a whole when the ✕ it was opened from went with the tab.
            if (!to?.isConnected || opener.current?.isConnected) return
            e.preventDefault()
            to.focus()
          }}
          className="fixed left-1/2 top-1/3 z-50 w-80 -translate-x-1/2 rounded-lg border border-border bg-bg-elev p-4 shadow-xl"
        >
          <AlertDialog.Title className="text-sm font-medium text-fg">
            Unpin “{note ? displayTitle(note) : ''}”?
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-1.5 text-ui-12.5 text-fg-muted">
            Pinned notes always stay open. Unpin it to close the tab — the note itself is kept.
          </AlertDialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel className="max-sm:min-h-11 rounded-md px-3 py-1.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover">
              Cancel
            </AlertDialog.Cancel>
            <AlertDialog.Action
              className="max-sm:min-h-11 rounded-md bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg"
              onClick={() => {
                if (!unpinId) return
                after.current = focusAfterClose(opener.current)
                s().togglePin(unpinId)
                s().closeTab(unpinId)
              }}
            >
              Unpin and close
            </AlertDialog.Action>
          </div>
        </DialogSurface>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
