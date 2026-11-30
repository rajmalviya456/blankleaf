import { backlinks, linkKeys } from '../../domain/links'
import type { Note } from '../../domain/types'
import { getStore, useAppStore, type AppState } from '../../store/store'

/**
 * The notes that could link anywhere: not in Trash, not locked, with a link in their text. Found
 * once per change to the notes (each note's links are read once per version of it), so the
 * backlinks of a note are looked for among these few, not every note, and not as the cursor moves.
 */
const linkingCache = new WeakMap<AppState['notes'], AppState['notes']>()
function linking(notes: AppState['notes']): AppState['notes'] {
  let found = linkingCache.get(notes)
  if (!found) {
    found = {}
    for (const id in notes) {
      const n = notes[id]
      if (n.deletedAt === null && !n.locked && linkKeys(n).size) found[id] = n
    }
    linkingCache.set(notes, found)
  }
  return found
}

/** Each note's backlinks, kept while the notes with links stay the same. */
const linkedCache = new WeakMap<Note, { from: AppState['notes']; ids: string }>()

/** Ids of the notes linking to this one, as one string so the selector only re-renders on change. */
export function useLinkedFrom(noteId: string): Note[] {
  const ids = useAppStore((s) => {
    const target = s.notes[noteId]
    if (!target) return ''
    const from = linking(s.notes)
    let linked = linkedCache.get(target)
    if (linked?.from !== from) {
      const among = from[noteId] === target ? from : { ...from, [noteId]: target }
      const ids = backlinks(among, noteId)
        .map((n) => n.id)
        .join(' ')
      linkedCache.set(target, (linked = { from, ids }))
    }
    return linked.ids
  })
  const notes = getStore().getState().notes
  return ids ? ids.split(' ').flatMap((id) => (notes[id] ? [notes[id]] : [])) : []
}
