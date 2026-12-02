import { useDndMonitor } from '@dnd-kit/core'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { useRef, useState, type ReactNode } from 'react'
import type { Note } from '../../domain/types'
import { canCloseOthers, canCloseToRight, tabMoveRange } from '../../store/selectors'
import { getStore } from '../../store/store'
import { useIsWide } from '../../lib/media'
import { exportNote } from '../backup/backupActions'
import { getActiveView } from '../editor/activeView'
import { exportNoteAs } from '../export/exportNote'
import { historyStore } from '../history/historyStore'
import { printStore } from '../print/printStore'
import { tagsStore } from '../tags/tagsStore'
import { lockStore } from '../lock/lockStore'
import { shareStore } from '../share/shareStore'
import { PAD_ACTION_LABELS, padActionFor, padStore } from '../pad/padStore'
import { trashWithUndo } from '../sidebar/trashWithUndo'
import { copyAllText, keepMovedFocus } from '../toolbar/toolbarStyles'
import { refocus } from '../../ui/refocus'
import { moveTabBy } from './tabDragA11y'

interface Props {
  note: Note
  onClose(id: string): void
  children: ReactNode
}

/** A menu row; its highlighted text colour is added where it's used (normal or danger). */
const itemBase =
  'flex cursor-default select-none items-center rounded px-2 py-1.5 text-ui-12.5 text-fg outline-none data-[disabled]:text-fg-faint data-[highlighted]:bg-accent-soft'
const itemClass = `${itemBase} data-[highlighted]:text-fg`

/** A finger that stays within this many pixels of where it came down is holding still. */
export const STILL_PX = 5

export function TabContextMenu({ note, onClose, children }: Props) {
  const wide = useIsWide()
  const padAction = padActionFor(note)
  const [open, setOpen] = useState(false)
  // A hold that opened the menu and then moved picks the tab up: the menu goes as it lifts.
  useDndMonitor({
    onDragStart: ({ active }) => {
      if (active.id !== note.id) return
      isOpen.current = false
      setOpen(false)
    },
  })
  /** Where a finger came down, for its long-press. */
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const s = () => getStore().getState()
  // Says it's copied, or that the browser blocked it, like Copy all text elsewhere.
  const copy = () => void copyAllText(note.id)
  const trigger = useRef<HTMLElement>(null)
  /** What had focus as a press began: a right-click focuses the tab on its way to the menu. */
  const pressed = useRef<Element | null>(null)
  /** Where the menu was opened from, for focus to go back to. */
  const opener = useRef<Element | null>(null)
  /** Whether the menu is open now, for a key's handler that runs before React redraws. */
  const isOpen = useRef(false)
  /**
   * Runs once the menu has closed. The rename box takes focus as it appears, which the open
   * menu would take straight back (it keeps focus inside itself), so it opens after.
   */
  const afterClose = useRef<(() => void) | null>(null)

  // Moving it without a drag: as far as it can go, among the pinned tabs or after them.
  const at = s().session.openTabIds.indexOf(note.id)
  const [first, last] = tabMoveRange(s(), note.id)

  /** Back where the menu was opened from, else the tab, else the note now showing. */
  const returnFocus = () => {
    const tab = trigger.current?.querySelector('[role="tab"]') ?? null
    if (refocus(opener.current) || refocus(tab)) return
    getActiveView()?.focus()
  }

  /** Move the tab one place, and keep it in view where the strip scrolls. */
  const move = (by: -1 | 1) => {
    moveTabBy(note.id, by)
    afterClose.current = () => {
      returnFocus()
      trigger.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }
  }

  return (
    <ContextMenu.Root
      open={open}
      onOpenChange={(next) => {
        // Opened again while open (the browser and the tab both opening it from a key): where
        // it was opened from stays as it was.
        if (next && !isOpen.current) opener.current = pressed.current ?? document.activeElement
        pressed.current = null
        isOpen.current = next
        setOpen(next)
      }}
    >
      <ContextMenu.Trigger
        asChild
        ref={trigger}
        onPointerDown={(e) => {
          pressed.current = document.activeElement
          downAt.current = { x: e.clientX, y: e.clientY }
        }}
        // A long-press opens the menu, and Radix lets the finger's first move end it. A finger is
        // never quite still: only one that has moved off where it came down ends it.
        onPointerMove={(e) => {
          const at = downAt.current
          if (e.pointerType === 'mouse' || !at) return
          if (Math.hypot(e.clientX - at.x, e.clientY - at.y) <= STILL_PX) e.preventDefault()
        }}
        // Opened from the keyboard (the menu key or Shift+F10 on the tab): back to the tab.
        onKeyDown={(e) => {
          pressed.current = null
          if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
          // Chrome opens the menu from these keys itself; Safari doesn't, so the tab does when
          // the browser hasn't, below the tab as the browser would.
          const tab = e.target as HTMLElement
          setTimeout(() => {
            if (isOpen.current || !tab.isConnected) return
            const r = tab.getBoundingClientRect()
            tab.dispatchEvent(
              new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: r.left + r.width / 2,
                clientY: r.bottom,
              }),
            )
          })
        }}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          // Fits the space it has and scrolls: all 17 rows don't fit a phone held sideways.
          className="z-50 max-h-[var(--radix-context-menu-content-available-height)] min-w-48 overflow-y-auto rounded-md border border-border bg-bg-elev p-1 shadow-lg"
          onCloseAutoFocus={(e) => {
            const run = afterClose.current
            afterClose.current = null
            if (run) {
              e.preventDefault()
              run()
              return
            }
            // Focus an action moved (into a dialog, say) stays there.
            keepMovedFocus(e)
            if (e.defaultPrevented) return
            e.preventDefault()
            returnFocus()
          }}
        >
          <ContextMenu.Item
            className={itemClass}
            onSelect={() => {
              afterClose.current = () => s().setUi({ renamingId: note.id })
            }}
          >
            Rename
          </ContextMenu.Item>
          <ContextMenu.Item className={itemClass} onSelect={() => s().togglePin(note.id)}>
            {note.pinned ? 'Unpin' : 'Pin'}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!!note.locked}
            onSelect={() => s().duplicateNote(note.id)}
          >
            Duplicate
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            onSelect={() => tagsStore.getState().open(note.id)}
          >
            Tags…
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!wide || s().session.activeTabId === note.id}
            onSelect={() => s().setSplitNote(note.id)}
          >
            Open side by side
          </ContextMenu.Item>
          <ContextMenu.Separator className="my-1 h-px bg-border" />
          <ContextMenu.Item className={itemClass} disabled={at <= first} onSelect={() => move(-1)}>
            Move left
          </ContextMenu.Item>
          <ContextMenu.Item className={itemClass} disabled={at >= last} onSelect={() => move(1)}>
            Move right
          </ContextMenu.Item>
          <ContextMenu.Separator className="my-1 h-px bg-border" />
          <ContextMenu.Item className={itemClass} onSelect={() => onClose(note.id)}>
            Close
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!canCloseOthers(s(), note.id)}
            onSelect={() => s().closeOthers(note.id)}
          >
            Close others
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!canCloseToRight(s(), note.id)}
            onSelect={() => s().closeToRight(note.id)}
          >
            Close tabs to the right
          </ContextMenu.Item>
          <ContextMenu.Separator className="my-1 h-px bg-border" />
          <ContextMenu.Item
            className={`${itemBase} data-[highlighted]:text-danger`}
            onSelect={() => trashWithUndo(note.id)}
          >
            Move to Trash
          </ContextMenu.Item>
          <ContextMenu.Item className={itemClass} disabled={!!note.locked} onSelect={copy}>
            Copy all text
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!!note.locked}
            onSelect={() => exportNote(note.id)}
          >
            Download
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!!note.locked}
            onSelect={() => void exportNoteAs(note.id, 'html')}
          >
            Download as web page (.html)
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!!note.locked}
            onSelect={() => void exportNoteAs(note.id, 'docx')}
          >
            Download as Word (.docx)
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!!note.locked}
            onSelect={() => printStore.getState().open(note.id)}
          >
            Print or save as PDF…
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!!note.locked}
            onSelect={() => shareStore.getState().open(note.id)}
          >
            Share via link…
          </ContextMenu.Item>
          {padAction && (
            <ContextMenu.Item
              className={itemClass}
              onSelect={() => padStore.getState().open(note.id, padAction)}
            >
              {PAD_ACTION_LABELS[padAction]}
            </ContextMenu.Item>
          )}
          <ContextMenu.Item
            className={itemClass}
            disabled={!!note.locked}
            onSelect={() => historyStore.getState().open(note.id)}
          >
            Version history…
          </ContextMenu.Item>
          <ContextMenu.Item
            className={itemClass}
            disabled={!!note.locked}
            onSelect={() => lockStore.getState().open(note.id)}
          >
            Lock with password…
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
