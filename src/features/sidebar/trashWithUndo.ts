/**
 * Move a note to Trash from anywhere (toolbar, tab menu, notes list, palette, phone menus) and
 * offer an Undo that puts everything back as it was: the note, its pin, and its tab, in the
 * same place, shown as it was, active again if it was the one being worked on, with the note
 * that was beside it.
 */
import { displayTitle } from '../../domain/title'
import type { TabViewState } from '../../domain/types'
import { getStore } from '../../store/store'
import { toast } from '../../ui/toast'

/** How things were before the note went to Trash. */
interface Before {
  /** Its place among the tabs (-1: it had none). */
  at: number
  active: string | null
  pinned: boolean
  /** How its tab showed it: Edit, Split or Preview, scrolled and selected where. */
  view: TabViewState | undefined
  /** The note beside the active one, and what the move to Trash left there. */
  side: string | null
  sideLeft: string | null
}

/** The key of the toast with a trashed note's Undo: while it shows, the Undo window is open. */
export const trashUndoKey = (id: string): string => `trash-undo:${id}`

export function trashWithUndo(id: string): void {
  const s = getStore().getState()
  const note = s.notes[id]
  if (!note || note.deletedAt !== null) return
  const { openTabIds, activeTabId, perTab, splitNoteId } = s.session
  s.trashNote(id)
  const before: Before = {
    at: openTabIds.indexOf(id),
    active: activeTabId,
    pinned: note.pinned,
    view: perTab[id],
    side: splitNoteId ?? null,
    sideLeft: getStore().getState().session.splitNoteId ?? null,
  }
  toast(`Moved “${displayTitle(note)}” to Trash`, {
    action: { label: 'Undo', run: () => undoTrash(id, before) },
    key: trashUndoKey(id),
  })
}

function undoTrash(id: string, before: Before) {
  const s = () => getStore().getState()
  // Deleted for good meanwhile, or already restored: nothing to undo.
  if (s().notes[id]?.deletedAt == null) return
  // The tab you're on now: a note trashed from the background shouldn't take you away from it.
  const current = s().session.activeTabId
  s().restoreNote(id)
  if (before.view) s().setViewState(id, before.view)
  // Trash unpins; a pinned note always has its tab, so pinning it again reopens that too.
  if (before.pinned) s().togglePin(id)
  if (before.at >= 0) {
    s().openNote(id)
    const now = s().session.openTabIds.indexOf(id)
    if (now >= 0 && now !== before.at) s().moveTab(now, before.at)
    if (before.active !== id && current && s().session.openTabIds.includes(current))
      s().setActive(current)
  }
  // The note beside comes back beside, unless another note has been put there since.
  const { side } = before
  const { activeTabId, splitNoteId } = s().session
  if (
    side &&
    side !== activeTabId &&
    splitNoteId === before.sideLeft &&
    s().notes[side]?.deletedAt === null
  )
    s().setSplitNote(side)
}
