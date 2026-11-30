import { lastEdited } from '../../domain/edited'
import { plainExcerpt } from '../../domain/plainText'
import { displayTitle } from '../../domain/title'
import type { Note } from '../../domain/types'

export interface SearchResult {
  id: string
  title: string
  snippet: string
  /** [from, to) offsets inside `snippet`. */
  matchRanges: [number, number][]
  /** Offset of the first content match in the note (-1 if only the title matched). */
  firstMatch: number
  /** Where that match ends: as written in the note it can be longer than the query (café). */
  firstMatchEnd: number
  count: number
  score: number
}

const SNIPPET = 120
/** Find in a note stops counting here too, and shows "9999+". */
export const MAX_COUNT = 9999

/** Accents, once split from their letters (é is e and U+0301). */
const ACCENTS = /[\u0300-\u036f]/g
/** A mark that sits on the letter before it: an accent, a dakuten… */
const MARK = /^\p{M}/u

/**
 * Text as search compares it: lowercase, without accents and in one Unicode form, so "cafe"
 * finds "café" however it was typed. Its length can differ from the text's (ﬁ folds to "fi"):
 * `findMatches` gives positions in the text itself.
 */
export function fold(text: string): string {
  return text.normalize('NFKD').replace(ACCENTS, '').toLowerCase()
}

/** Long strides through the text first, then shorter ones, then letter by letter. */
const STRIDES = [1024, 32, 1]

/**
 * Positions in `fold(text)` back to positions in `text`, moving forward only. Any piece of the
 * text folds to as many characters on its own as it does in place, so this folds the text a
 * stride at a time and counts.
 */
function textOffsets(text: string) {
  let i = 0
  /** How many folded characters the walk has passed. */
  let passed = 0
  const walk = (stride: number, more: (length: number, piece: string) => boolean) => {
    while (i < text.length) {
      let end = Math.min(text.length, i + stride)
      // A letter written as two UTF-16 units (an emoji) stays whole.
      const unit = text.charCodeAt(end - 1)
      if (end < text.length && unit >= 0xd800 && unit <= 0xdbff) end++
      const piece = text.slice(i, end)
      const length = fold(piece).length
      if (!more(length, piece)) return
      passed += length
      i = end
    }
  }
  return {
    /** Where the letter that folds to character `k` starts. */
    start(k: number) {
      for (const stride of STRIDES) walk(stride, (length) => passed + length <= k)
      return i
    },
    /** Just past the letter that folds to character `k - 1`, and past any accent on it. */
    end(k: number) {
      for (const stride of STRIDES) walk(stride, (length) => passed + length < k)
      walk(1, () => passed < k)
      walk(1, (_, piece) => MARK.test(piece))
      return i
    },
  }
}

/**
 * Where `q` (already folded) is in `text`, as [from, to) offsets in `text`: at most `limit` of
 * them, none overlapping (as Find in a note counts them). `folded` saves folding `text` again.
 */
export function findMatches(
  text: string,
  q: string,
  limit = Infinity,
  folded = fold(text),
): [number, number][] {
  const found: [number, number][] = []
  if (!q) return found
  const at = textOffsets(text)
  for (let i = folded.indexOf(q); i !== -1 && found.length < limit;) {
    const from = at.start(i)
    const to = at.end(i + q.length)
    // Two matches inside one letter (ﬃ holds "f" twice) are one place in the text.
    if (from >= (found.at(-1)?.[1] ?? 0)) found.push([from, to])
    i = folded.indexOf(q, i + q.length)
  }
  return found
}

/** Matches that don't overlap, as Find counts them ("--" is in "----" twice), up to the cap. */
export function countMatches(hay: string, needle: string): number {
  let count = 0
  for (let i = hay.indexOf(needle); i !== -1 && count < MAX_COUNT;) {
    count++
    i = hay.indexOf(needle, i + needle.length)
  }
  return count
}

/**
 * Each note's title and text as search compares them, while the note is unchanged: folding
 * accented text takes a while, so a note typed in is the only one folded again.
 */
const foldedNotes = new WeakMap<Note, { title: string; content: string }>()

function foldedNote(note: Note): { title: string; content: string } {
  let found = foldedNotes.get(note)
  if (!found)
    foldedNotes.set(
      note,
      (found = { title: fold(displayTitle(note)), content: fold(note.content) }),
    )
  return found
}

/** The best `limit` matches, and how many notes matched in all. */
export function searchAll(
  notes: Note[],
  query: string,
  limit = 50,
): { results: SearchResult[]; total: number } {
  const all = rank(notes, query)
  return { results: all.slice(0, limit), total: all.length }
}

/** Search over titles, tags and content of non-trashed notes, ignoring case and accents. */
export function searchNotes(notes: Note[], query: string, limit = 50): SearchResult[] {
  return rank(notes, query).slice(0, limit)
}

function rank(notes: Note[], query: string): SearchResult[] {
  const q = fold(query.trim())
  if (!q) return []
  const results: SearchResult[] = []

  for (const note of notes) {
    if (note.deletedAt !== null) continue
    const title = displayTitle(note)
    const text = foldedNote(note)
    const titleHit = text.title.includes(q)
    const [first, firstMatchEnd] = findMatches(note.content, q, 1, text.content)[0] ?? [-1, -1]
    const tag = q.replace(/^#+/, '')
    const tagHit = !!tag && (note.tags ?? []).some((t) => fold(t).includes(tag))
    if (!titleHit && !tagHit && first === -1) continue

    let snippet = first === -1 && tagHit ? note.tags!.map((t) => `#${t}`).join(' ') : ''
    const matchRanges: [number, number][] = []
    if (first !== -1) {
      // The words around the match as the preview shows them, not the Markdown.
      snippet = plainExcerpt(note, first, firstMatchEnd - first, SNIPPET)
      matchRanges.push(...findMatches(snippet, q))
    }
    const count = first === -1 ? 0 : countMatches(text.content, q)
    const score =
      (titleHit ? 1000 : 0) +
      (tagHit ? 500 : 0) +
      Math.min(count, 50) +
      (note.pinned ? 5 : 0) +
      lastEdited(note) / 1e13
    results.push({
      id: note.id,
      title,
      snippet,
      matchRanges,
      firstMatch: first,
      firstMatchEnd,
      count,
      score,
    })
  }

  return results.sort((a, b) => b.score - a.score)
}
