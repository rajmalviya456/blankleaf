import * as ContextMenu from '@radix-ui/react-context-menu'
import type { ReactNode } from 'react'
import type { Note } from '../../domain/types'
import { getStore } from '../../store/store'
import { keepFocusOnTab } from '../editor/activeView'
import { NoteMenuItems } from '../tabs/NoteMenuItems'
import { noteMenuClass } from '../tabs/noteMenu'
import { requestCloseTab } from '../tabs/requestCloseTab'
import { moveTabBy } from '../tabs/tabDragA11y'
import { useContextMenuFocus } from '../tabs/useContextMenuFocus'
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
  // Focus goes back where the menu was opened from, else the row, else the note now showing.
  const menu = useContextMenuFocus('button')
  const { trigger: row, returnFocus } = menu

  return (
    <ContextMenu.Root open={menu.open} onOpenChange={menu.onOpenChange}>
      <ContextMenu.Trigger
        asChild
        ref={row}
        onPointerDown={menu.onPointerDown}
        onKeyDown={menu.onKeyDown}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={noteMenuClass} onCloseAutoFocus={menu.onCloseAutoFocus}>
          <NoteMenuItems
            note={note}
            onRename={() => {
              // The box floats over the note's tab, so a note with none gets one first.
              menu.afterClose(() => {
                if (!s().session.openTabIds.includes(note.id)) s().openNote(note.id)
                s().setUi({ renamingId: note.id })
              })
            }}
            onMove={(by) => {
              moveTabBy(note.id, by)
              menu.afterClose(returnFocus)
            }}
            onClose={() => requestCloseTab(note.id)}
            onTrash={() => {
              // Opened from somewhere else (the note being written, say): focus goes back there.
              const from = menu.openedFrom()
              const inList = !!from && !!row.current?.closest('ul')?.contains(from)
              const next = inList ? focusAfterTrash() : null
              menu.afterClose(() => {
                keepFocusOnTab(next)
                trashWithUndo(note.id)
                if (next) next.focus()
                else returnFocus()
              })
            }}
          />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
