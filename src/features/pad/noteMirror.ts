/**
 * Keeps a pad note in the store in step with its Yjs document (spec §7.1, §7.5): the pad is the
 * source of truth, the note mirrors it so search, export, preview and the rest work on a plain
 * `Note`.
 *
 * - Yjs → store: text, title, language and mode, after every change.
 * - Store → Yjs: title, language and mode changed in the app, and text changed outside the editor
 *   (a box ticked in the preview, a version restored, an import), as the smallest edit, so the
 *   rest of the text and everyone's cursors stay put. The editor's own typing reaches the pad
 *   through its binding and comes back here already equal.
 * - A note whose `rev` moved was reloaded from storage (another window's save), not changed here:
 *   it takes the pad's values back rather than giving older ones to the pad. So does a note that
 *   only now arrives in the store.
 */
import type { StoreApi } from 'zustand'
import type * as Y from 'yjs'
import type { Note } from '../../domain/types'
import type { AppStore } from '../../store/store'
import { padMeta, padText, snapshotOf } from './doc'

/** Marks the mirror's own Yjs transactions. */
const ORIGIN = { mirror: true }

const titleOf = (n: Note) => n.title?.trim() ?? ''

/** Makes `text` read `next` by changing only what lies between their shared start and end. */
function editInto(text: Y.Text, next: string) {
  const cur = text.toString()
  const most = Math.min(cur.length, next.length)
  let start = 0
  while (start < most && cur.charCodeAt(start) === next.charCodeAt(start)) start++
  let end = 0
  while (
    end < most - start &&
    cur.charCodeAt(cur.length - 1 - end) === next.charCodeAt(next.length - 1 - end)
  )
    end++
  const removed = cur.length - start - end
  if (removed > 0) text.delete(start, removed)
  const added = next.slice(start, next.length - end)
  if (added) text.insert(start, added)
}

export function mirrorPad(doc: Y.Doc, store: StoreApi<AppStore>, noteId: string): () => void {
  const text = padText(doc)
  const meta = padMeta(doc)
  let applying = false

  const note = () => store.getState().notes[noteId]

  const toStore = (what: { text?: boolean; meta?: boolean }) => {
    const n = note()
    if (!n) return
    const snap = snapshotOf(doc)
    const s = store.getState()
    applying = true
    try {
      if (what.text && n.content !== snap.content) s.updateContent(noteId, snap.content)
      if (!what.meta) return
      if (titleOf(n) !== snap.title.trim()) s.renameNote(noteId, snap.title)
      if (note()?.language !== snap.language) s.setLanguage(noteId, snap.language)
      if (note()?.mode !== snap.mode) s.setNoteMode(noteId, snap.mode)
    } finally {
      applying = false
    }
  }

  const toPad = (n: Note, before: Note) => {
    // A locked note's content is empty: never take that for its text (a live pad can't be
    // locked; this guards anything that would lock it anyway, as an import could).
    if (n.locked) return
    const snap = snapshotOf(doc)
    const title = titleOf(n)
    // Only text the note changed itself: one the pad wrote is equal already.
    const textChanged = n.content !== before.content && n.content !== snap.content
    if (
      !textChanged &&
      title === snap.title.trim() &&
      n.language === snap.language &&
      n.mode === snap.mode
    )
      return
    doc.transact(() => {
      if (textChanged) editInto(text, n.content)
      if (title !== snap.title.trim()) meta.set('title', title)
      if (n.language !== snap.language) meta.set('language', n.language)
      if (n.mode !== snap.mode) meta.set('mode', n.mode)
    }, ORIGIN)
  }

  const onText = (_e: Y.YTextEvent, tr: Y.Transaction) => {
    if (tr.origin !== ORIGIN) toStore({ text: true })
  }
  const onMeta = (_e: Y.YMapEvent<string>, tr: Y.Transaction) => {
    if (tr.origin !== ORIGIN) toStore({ meta: true })
  }
  text.observe(onText)
  meta.observe(onMeta)

  const unsubscribe = store.subscribe((next, prev) => {
    if (applying) return
    const n = next.notes[noteId]
    const before = prev.notes[noteId]
    if (!n || n === before) return
    // Arrived (made here or loaded) or reloaded from storage: the pad's values win.
    if (!before || n.rev !== before.rev) toStore({ text: true, meta: true })
    else toPad(n, before)
  })

  toStore({ text: true, meta: true })

  return () => {
    text.unobserve(onText)
    meta.unobserve(onMeta)
    unsubscribe()
  }
}
