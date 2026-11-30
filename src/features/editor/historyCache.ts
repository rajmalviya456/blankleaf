/**
 * Keeps each note's undo history and collapsed sections when its editor unmounts (switching tabs, or the layout
 * switching between phone and laptop when a phone rotates or a window is resized), so Undo
 * still works when the editor comes back. Only reused while the note's text is unchanged, or
 * changed through rememberChange (below).
 *
 * The latest state is remembered on every update (a reference, no copying): the new editor
 * renders before the old one unmounts, so saving on unmount would be too late.
 */
import { historyField, isolateHistory } from '@codemirror/commands'
import { foldState } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

const LIMIT = 30 // notes
const cache = new Map<string, EditorState>()
// A field the note's editor doesn't have (folds outside Markdown) is simply left out.
const fields = { history: historyField, fold: foldState }

export function rememberState(noteId: string, state: EditorState): void {
  if (cache.get(noteId) === state) return
  cache.delete(noteId)
  cache.set(noteId, state)
  while (cache.size > LIMIT) cache.delete(cache.keys().next().value!)
}

/** The saved state for `noteId` (as CodeMirror's initialState), if its text is still `content`. */
export function restoreHistory(
  noteId: string,
  content: string,
): { json: unknown; fields: typeof fields } | undefined {
  const saved = cache.get(noteId)
  if (!saved || saved.doc.toString() !== content) return undefined
  return { json: saved.toJSON(fields), fields }
}

/**
 * A change made to the note from outside its editor (a box ticked in the preview), made to the
 * saved state too: the history carries on through it, and Undo takes it back first, on its own.
 */
export function rememberChange(noteId: string, before: string, after: string): void {
  const saved = cache.get(noteId)
  if (!saved || saved.doc.toString() !== before) return
  // Just the part that changed, so the cursor stays with the words around it.
  let from = 0
  while (from < before.length && before[from] === after[from]) from++
  let end = 0
  const most = Math.min(before.length, after.length) - from
  while (end < most && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  const changes = { from, to: before.length - end, insert: after.slice(from, after.length - end) }
  rememberState(noteId, saved.update({ changes, annotations: isolateHistory.of('full') }).state)
}

/** Drop what's remembered for a note (its text must not linger once it's locked). */
export const forgetState = (noteId: string) => void cache.delete(noteId)
