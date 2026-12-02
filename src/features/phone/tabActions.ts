import {
  ArrowDown,
  ArrowUp,
  Copy,
  CopyPlus,
  Download,
  Pencil,
  Pin,
  PinOff,
  Share2,
  Trash2,
  X,
  XCircle,
  Users,
} from 'lucide-react'
import { exportNote } from '../backup/actions'
import { shareStore } from '../share/shareStore'
import { PAD_ACTION_LABELS, padActionFor, padStore, type PadDialogMode } from '../pad/padStore'
import { trashWithUndo } from '../sidebar/trashWithUndo'
import { requestCloseTab } from '../tabs/requestCloseTab'
import { moveTabBy } from '../tabs/tabDragA11y'
import { canCloseOthers, canCloseToRight, tabMoveRange } from '../../store/selectors'
import { getStore } from '../../store/store'
import { toast } from '../../ui/toast'
import type { ActionItem } from './ActionSheet'

/** Start, stop or leave the note's live pad, by what it is (nothing for a locked note). */
function padItems(noteId: string, action: PadDialogMode | null): ActionItem[] {
  if (!action) return []
  return [
    {
      label: PAD_ACTION_LABELS[action],
      icon: Users,
      onSelect: () => padStore.getState().open(noteId, action),
    },
  ]
}

/** Everything the laptop's tab context menu offers, plus Move up/down for reordering by tap. */
export function tabActionItems(noteId: string): ActionItem[] {
  const s = getStore().getState()
  const note = s.notes[noteId]
  if (!note) return []
  const ids = s.session.openTabIds
  const at = ids.indexOf(noteId)
  const [first, last] = tabMoveRange(s, noteId)
  return [
    { label: 'Rename', icon: Pencil, onSelect: () => s.setUi({ renamingId: noteId }) },
    {
      label: note.pinned ? 'Unpin' : 'Pin',
      icon: note.pinned ? PinOff : Pin,
      onSelect: () => getStore().getState().togglePin(noteId),
    },
    ...(note.locked
      ? []
      : [
          {
            label: 'Duplicate',
            icon: CopyPlus,
            onSelect: () => getStore().getState().duplicateNote(noteId),
          },
        ]),
    ...(note.locked
      ? []
      : [
          {
            label: 'Share via link…',
            icon: Share2,
            onSelect: () => shareStore.getState().open(noteId),
          },
        ]),
    ...padItems(noteId, padActionFor(note)),
    ...(note.locked
      ? []
      : [
          {
            label: 'Copy all text',
            icon: Copy,
            onSelect: () =>
              void navigator.clipboard
                ?.writeText(note.content)
                .then(() => toast('Copied note text'))
                .catch(() =>
                  toast('Couldn’t copy — your browser blocked clipboard access.', { tone: 'warn' }),
                ),
          },
        ]),
    ...(note.locked
      ? []
      : [{ label: 'Download', icon: Download, onSelect: () => exportNote(noteId) }]),
    { label: 'Close', icon: X, onSelect: () => requestCloseTab(noteId) },
    {
      label: 'Close others',
      icon: XCircle,
      disabled: !canCloseOthers(s, noteId),
      onSelect: () => getStore().getState().closeOthers(noteId),
    },
    {
      label: 'Close tabs below',
      icon: XCircle,
      disabled: !canCloseToRight(s, noteId),
      onSelect: () => getStore().getState().closeToRight(noteId),
    },
    {
      label: 'Move up',
      icon: ArrowUp,
      // Pinned tabs stay before the rest. Where it is now is said, as on a laptop.
      disabled: at <= first,
      onSelect: () => moveTabBy(noteId, -1),
    },
    {
      label: 'Move down',
      icon: ArrowDown,
      disabled: at >= last,
      onSelect: () => moveTabBy(noteId, 1),
    },
    {
      label: 'Move to Trash',
      icon: Trash2,
      danger: true,
      onSelect: () => trashWithUndo(noteId),
    },
  ]
}
