import * as ContextMenu from '@radix-ui/react-context-menu'
import type { Note } from '../../domain/types'
import { useIsWide } from '../../lib/media'
import { canCloseOthers, canCloseToRight, tabMoveRange } from '../../store/selectors'
import { getStore } from '../../store/store'
import { exportNote } from '../backup/backupActions'
import { exportNoteAs } from '../export/exportNote'
import { historyStore } from '../history/historyStore'
import { lockStore } from '../lock/lockStore'
import { PAD_ACTION_LABELS, padActionFor, padStore } from '../pad/padStore'
import { printStore } from '../print/printStore'
import { shareStore } from '../share/shareStore'
import { tagsStore } from '../tags/tagsStore'
import { copyAllText } from '../toolbar/toolbarStyles'

/** A menu row; its highlighted text colour is added where it's used (normal or danger). */
const itemBase =
  'flex cursor-default select-none items-center rounded px-2 py-1.5 text-ui-12.5 text-fg outline-none data-[disabled]:text-fg-faint data-[highlighted]:bg-accent-soft'
const itemClass = `${itemBase} data-[highlighted]:text-fg`

/**
 * What a right-click on a note offers: the same on its tab and on its row in the notes list. What
 * only a tab can do (move, close) is off for a note with none.
 */
export function NoteMenuItems({
  note,
  onRename,
  onMove,
  onClose,
  onTrash,
}: {
  note: Note
  onRename(): void
  /** Move its tab one place. */
  onMove(by: -1 | 1): void
  /** Close its tab. */
  onClose(): void
  onTrash(): void
}) {
  const wide = useIsWide()
  const padAction = padActionFor(note)
  const s = () => getStore().getState()
  // Says it's copied, or that the browser blocked it, like Copy all text elsewhere.
  const copy = () => void copyAllText(note.id)
  // Moving it without a drag: as far as it can go, among the pinned tabs or after them.
  const at = s().session.openTabIds.indexOf(note.id)
  const inTab = at >= 0
  const [first, last] = tabMoveRange(s(), note.id)

  return (
    <>
      <ContextMenu.Item className={itemClass} onSelect={onRename}>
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
      <ContextMenu.Item className={itemClass} onSelect={() => tagsStore.getState().open(note.id)}>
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
      <ContextMenu.Item
        className={itemClass}
        disabled={!inTab || at <= first}
        onSelect={() => onMove(-1)}
      >
        Move left
      </ContextMenu.Item>
      <ContextMenu.Item
        className={itemClass}
        disabled={!inTab || at >= last}
        onSelect={() => onMove(1)}
      >
        Move right
      </ContextMenu.Item>
      <ContextMenu.Separator className="my-1 h-px bg-border" />
      <ContextMenu.Item className={itemClass} disabled={!inTab} onSelect={onClose}>
        Close
      </ContextMenu.Item>
      <ContextMenu.Item
        className={itemClass}
        disabled={!inTab || !canCloseOthers(s(), note.id)}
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
      <ContextMenu.Item className={`${itemBase} data-[highlighted]:text-danger`} onSelect={onTrash}>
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
    </>
  )
}
