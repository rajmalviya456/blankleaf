import { useDndMonitor } from '@dnd-kit/core'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { useRef, useState, type ReactNode } from 'react'
import type { Note } from '../../domain/types'
import { getStore } from '../../store/store'
import { getActiveView } from '../editor/activeView'
import { trashWithUndo } from '../sidebar/trashWithUndo'
import { keepMovedFocus } from '../toolbar/toolbarStyles'
import { refocus } from '../../ui/refocus'
import { NoteMenuItems } from './NoteMenuItems'
import { noteMenuClass, openOnMenuKey } from './noteMenu'
import { moveTabBy } from './tabDragA11y'

interface Props {
  note: Note
  onClose(id: string): void
  children: ReactNode
}

/** A finger that stays within this many pixels of where it came down is holding still. */
export const STILL_PX = 5

export function TabContextMenu({ note, onClose, children }: Props) {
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
          openOnMenuKey(e, () => isOpen.current)
        }}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={noteMenuClass}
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
          <NoteMenuItems
            note={note}
            onRename={() => {
              afterClose.current = () => s().setUi({ renamingId: note.id })
            }}
            onMove={move}
            onClose={() => onClose(note.id)}
            onTrash={() => trashWithUndo(note.id)}
          />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
