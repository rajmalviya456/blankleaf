import * as ContextMenu from '@radix-ui/react-context-menu'
import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react'
import { useStore } from 'zustand'
import type { Note } from '../../domain/types'
import { getStore } from '../../store/store'
import { trashWithUndo } from '../sidebar/trashWithUndo'
import { NoteMenuItems } from './NoteMenuItems'
import { noteMenuClass } from './noteMenu'
import { moveTabBy } from './tabDragA11y'
import { STILL_PX, tabDragStore } from './tabDragStore'
import { useContextMenuFocus } from './useContextMenuFocus'

interface Props {
  note: Note
  onClose(id: string): void
  children: ReactNode
}

export function TabContextMenu({ note, onClose, children }: Props) {
  const menu = useContextMenuFocus('[role="tab"]')
  const { trigger, returnFocus, close } = menu
  // A hold that opened the menu and then moved picks the tab up: the menu goes as it lifts.
  const lifted = useStore(tabDragStore, (d) => d.drags[note.id]?.isDragging ?? false)
  const closeMenu = useEffectEvent(close)
  useEffect(() => {
    if (lifted) closeMenu()
  }, [lifted])
  /** Where a finger came down, for its long-press. */
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const s = () => getStore().getState()

  /** Move the tab one place, and keep it in view where the strip scrolls. */
  const move = (by: -1 | 1) => {
    moveTabBy(note.id, by)
    menu.afterClose(() => {
      returnFocus()
      trigger.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    })
  }

  return (
    <ContextMenu.Root open={menu.open} onOpenChange={menu.onOpenChange}>
      <ContextMenu.Trigger
        asChild
        ref={trigger}
        onPointerDown={(e) => {
          menu.onPointerDown()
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
        onKeyDown={menu.onKeyDown}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={noteMenuClass} onCloseAutoFocus={menu.onCloseAutoFocus}>
          <NoteMenuItems
            note={note}
            onRename={() => {
              menu.afterClose(() => s().setUi({ renamingId: note.id }))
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
