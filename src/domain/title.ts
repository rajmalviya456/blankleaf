import { clip, hasWords, shownLines, type ShownLine } from './plainText'
import type { Note } from './types'

export const TITLE_MAX = 40
export const UNTITLED = 'Untitled'
/** Lines read for a title: enough to get past front matter or a code fence. */
const TITLE_LINES = 50

type Titled = Pick<Note, 'title' | 'content'> & Partial<Pick<Note, 'language'>>

/** The line an untitled note is named after: its first line with words. */
export function titleLine(note: Pick<Note, 'content'> & Partial<Pick<Note, 'language'>>) {
  let read = 0
  for (const line of shownLines(note)) {
    if (hasWords(line.text)) return line
    if (++read >= TITLE_LINES) break
  }
  return undefined
}

/** A line's words as a title. Code keeps its text, though not a comment's heading-like `#`. */
export function titleText(line: ShownLine): string {
  const text = line.code ? line.text.replace(/^#{1,6}\s+/, '') || line.text : line.text
  return clip(text, TITLE_MAX)
}

/** Each note's title from its text, once per version of it (notes are replaced, not edited). */
const derived = new WeakMap<object, string>()

/**
 * Name shown for a note: explicit title, else its first line with words, as the preview shows it
 * ("- [ ] **Call** Sam" is "Call Sam"), else the first line as typed, else "Untitled".
 */
export function displayTitle(note: Titled): string {
  const explicit = note.title?.trim()
  // A name of invisible marks only (a zero-width space) is no name.
  if (explicit && explicit.replace(/\p{Cf}/gu, '').trim()) return explicit
  let title = derived.get(note)
  if (title === undefined) derived.set(note, (title = fromText(note)))
  return title
}

function fromText(note: Titled): string {
  const line = titleLine(note)
  if (line) return titleText(line)
  // Marks alone (a code fence, "- [ ]") still name the note.
  const first = note.content.split('\n', TITLE_LINES).find((l) => l.trim())
  return first ? clip(first.trim(), TITLE_MAX) : UNTITLED
}

/** The title for a file or printed page: without the first line's Markdown heading marks. */
export function documentTitle(note: Titled): string {
  return (
    displayTitle(note)
      .replace(/^#{1,6}\s+/, '')
      .trim() || displayTitle(note)
  )
}
