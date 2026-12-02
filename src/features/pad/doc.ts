import * as Y from 'yjs'
import { LANGUAGES } from '../../domain/languages'
import { textEdit } from '../editor/smallestEdit'
import type { LanguageId, NoteMode } from '../../domain/types'
import { MAX_PAD_BYTES } from './limits'

export { MAX_PAD_BYTES } from './limits'

export interface PadSnapshot {
  content: string
  title: string
  language: LanguageId
  mode: NoteMode
}

const LANGUAGE_IDS = new Set<string>(['auto', ...LANGUAGES.map((l) => l.id)])

/** A new pad document holding `initial`. */
export function createPadDoc(initial: PadSnapshot): Y.Doc {
  const doc = new Y.Doc()
  doc.transact(() => {
    padText(doc).insert(0, initial.content)
    const meta = padMeta(doc)
    meta.set('title', initial.title)
    meta.set('language', initial.language)
    meta.set('mode', initial.mode)
  })
  return doc
}

/** A pad document restored from an encoded state or update. */
export function loadPadDoc(state: Uint8Array): Y.Doc {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, state)
  return doc
}

export function padText(doc: Y.Doc): Y.Text {
  return doc.getText('content')
}

export function padMeta(doc: Y.Doc): Y.Map<string> {
  return doc.getMap<string>('meta')
}

export function snapshotOf(doc: Y.Doc): PadSnapshot {
  const meta = padMeta(doc)
  // Values come from other browsers: anything that isn't a string falls back.
  const title: unknown = meta.get('title')
  const language = meta.get('language')
  const mode = meta.get('mode')
  return {
    content: padText(doc).toString(),
    title: typeof title === 'string' ? title : '',
    language:
      language !== undefined && LANGUAGE_IDS.has(language) ? (language as LanguageId) : 'auto',
    mode: mode === 'markdown' ? 'markdown' : 'plain',
  }
}

/** Bytes of the pad's encoded Yjs state. */
export function encodedSize(doc: Y.Doc): number {
  return Y.encodeStateAsUpdate(doc).byteLength
}

/** True if applying `update` would take the pad past the size cap. The pad itself is left untouched. */
export function wouldExceed(doc: Y.Doc, update: Uint8Array): boolean {
  const clone = loadPadDoc(Y.encodeStateAsUpdate(doc))
  try {
    Y.applyUpdate(clone, update)
    return encodedSize(clone) > MAX_PAD_BYTES
  } finally {
    clone.destroy()
  }
}

/**
 * Makes `text` read `next` with the smallest edit (what lies between their shared start and end),
 * so the rest of the text and everyone's cursors stay put.
 */
export function editInto(text: Y.Text, next: string): void {
  const e = textEdit(text.toString(), next)
  if (!e) return
  if (e.to > e.from) text.delete(e.from, e.to - e.from)
  if (e.insert) text.insert(e.from, e.insert)
}
