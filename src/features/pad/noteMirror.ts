/**
 * Keeps a pad note in the store in step with its Yjs document (spec §7.1, §7.5): the pad is the
 * source of truth, the note mirrors it so search, export, preview and the rest work on a plain
 * `Note`.
 *
 * - Yjs → store: text, title, language and mode, after every change.
 * - Store → Yjs: title, language and mode changed in the app. Never the text: the editor binding
 *   edits the Yjs text itself.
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

  const toPad = (n: Note) => {
    const snap = snapshotOf(doc)
    const title = titleOf(n)
    if (title === snap.title.trim() && n.language === snap.language && n.mode === snap.mode) return
    doc.transact(() => {
      if (title !== snap.title.trim()) meta.set('title', title)
      if (n.language !== snap.language) meta.set('language', n.language)
      if (n.mode !== snap.mode) meta.set('mode', n.mode)
    }, ORIGIN)
  }

  const onText = () => toStore({ text: true })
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
    else toPad(n)
  })

  toStore({ text: true, meta: true })

  return () => {
    text.unobserve(onText)
    meta.unobserve(onMeta)
    unsubscribe()
  }
}
