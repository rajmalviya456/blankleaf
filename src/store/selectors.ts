import { lastEdited } from '../domain/edited'
import { displayTitle } from '../domain/title'
import type { Note, NotesSort } from '../domain/types'
import type { AppState } from './store'

/** Open tabs in display order (session order is already pinned-first). */
export function orderedTabs(s: AppState): Note[] {
  return s.session.openTabIds.map((id) => s.notes[id]).filter((n): n is Note => Boolean(n))
}

export function activeNote(s: AppState): Note | null {
  const id = s.session.activeTabId
  return (id && s.notes[id]) || null
}

/** The note being edited: the side note while it has the cursor, else the active tab's. */
export function editingNote(s: AppState): Note | null {
  const side = s.ui.sideFocused ? s.session.splitNoteId : null
  return (side && s.notes[side]) || activeNote(s)
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const ORDER: Record<NotesSort, (a: Note, b: Note) => number> = {
  edited: (a, b) => lastEdited(b) - lastEdited(a),
  created: (a, b) => b.createdAt - a.createdAt,
  title: (a, b) => byName.compare(displayTitle(a), displayTitle(b)),
}

/** Non-trashed notes: pinned first, then in the order chosen for the notes list. */
export function liveNotesSorted(s: AppState): Note[] {
  const order = ORDER[s.settings.notesSort] ?? ORDER.edited
  return Object.values(s.notes)
    .filter((n) => n.deletedAt === null)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || order(a, b))
}

/** Trashed notes, most recently trashed first. */
export function trashedNotes(s: AppState): Note[] {
  return Object.values(s.notes)
    .filter((n) => n.deletedAt !== null)
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
}

/** Whether "Close others" would close anything: pinned tabs stay open. */
export function canCloseOthers(s: AppState, id: string): boolean {
  return s.session.openTabIds.some((x) => x !== id && !s.notes[x]?.pinned)
}

/** Whether closing the tabs after `id` would close anything: pinned tabs stay open. */
export function canCloseToRight(s: AppState, id: string): boolean {
  const ids = s.session.openTabIds
  const at = ids.indexOf(id)
  return at >= 0 && ids.slice(at + 1).some((x) => !s.notes[x]?.pinned)
}

/** Where tab `id` can move to: pinned tabs stay among the pinned ones, the rest after them. */
export function tabMoveRange(s: AppState, id: string): [first: number, last: number] {
  const ids = s.session.openTabIds
  const pinned = ids.filter((x) => s.notes[x]?.pinned).length
  return s.notes[id]?.pinned ? [0, pinned - 1] : [pinned, ids.length - 1]
}
