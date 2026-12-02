import * as ContextMenu from '@radix-ui/react-context-menu'
import { useRef, useState, type ReactNode } from 'react'
import type { Note } from '../../domain/types'
import { getStore } from '../../store/store'
import { refocus } from '../../ui/refocus'
import { getActiveView, keepFocusOnTab } from '../editor/activeView'
import { NoteMenuItems } from '../tabs/NoteMenuItems'
import { noteMenuClass, openOnMenuKey } from '../tabs/noteMenu'
import { requestCloseTab } from '../tabs/requestCloseTab'
import { moveTabBy } from '../tabs/tabDragA11y'
import { keepMovedFocus } from '../toolbar/toolbarStyles'
import { trashWithUndo } from './trashWithUndo'

/** Right-click on a note's row: the menu its tab has (touch screens have ⋯ instead). */
export function NoteRowContextMenu({
  note,
  focusAfterTrash,
  children,
}: {
  note: Note
  /** What takes focus once Move to Trash takes the row away. */
  focusAfterTrash(): HTMLElement | null
  /** The row: one element. */
  children: ReactNode
}) {
  const s = () => getStore().getState()
  const row = useRef<HTMLElement>(null)
  /** What had focus as a press began: a right-click focuses the row on its way to the menu. */
  const pressed = useRef<Element | null>(null)
  /** Where the menu was opened from, for focus to go back to. */
  const opener = useRef<Element | null>(null)
  /** Whether the menu is open now, for a key's handler that runs before React redraws. */
  const isOpen = useRef(false)
  /** Runs once the menu, which keeps focus inside itself, has closed. */
  const afterClose = useRef<(() => void) | null>(null)
  const [open, setOpen] = useState(false)

  /** Back where the menu was opened from, else the row, else the note now showing. */
  const returnFocus = () => {
    if (refocus(opener.current) || refocus(row.current?.querySelector('button') ?? null)) return
    getActiveView()?.focus()
  }

  return (
    <ContextMenu.Root
      open={open}
      onOpenChange={(next) => {
        if (next && !isOpen.current) opener.current = pressed.current ?? document.activeElement
        pressed.current = null
        isOpen.current = next
        setOpen(next)
      }}
    >
      <ContextMenu.Trigger
        asChild
        ref={row}
        onPointerDown={() => (pressed.current = document.activeElement)}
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
              // The box floats over the note's tab, so a note with none gets one first.
              afterClose.current = () => {
                if (!s().session.openTabIds.includes(note.id)) s().openNote(note.id)
                s().setUi({ renamingId: note.id })
              }
            }}
            onMove={(by) => {
              moveTabBy(note.id, by)
              afterClose.current = returnFocus
            }}
            onClose={() => requestCloseTab(note.id)}
            onTrash={() => {
              // Opened from somewhere else (the note being written, say): focus goes back there.
              const from = opener.current
              const inList = !!from && !!row.current?.closest('ul')?.contains(from)
              const next = inList ? focusAfterTrash() : null
              afterClose.current = () => {
                keepFocusOnTab(next)
                trashWithUndo(note.id)
                if (next) next.focus()
                else returnFocus()
              }
            }}
          />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
