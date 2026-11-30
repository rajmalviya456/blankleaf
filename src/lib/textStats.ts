const segmenter = (granularity: 'grapheme' | 'word') =>
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity })
    : null
const graphemes = segmenter('grapheme')
const wordSegments = segmenter('word')

/** Above this size, skip word counting so typing stays smooth: only characters are counted. */
export const WORD_COUNT_LIMIT = 2_000_000

/** "1 word", "2 words", "1,500 words" */
export const plural = (n: number, unit: string) =>
  `${n.toLocaleString()} ${unit}${n === 1 ? '' : 's'}`

/** Characters as people see them: an emoji or a letter with its accent counts once. */
function countChars(text: string): number {
  // Plain ASCII needs no segmenting; one code unit is one character.
  if (!/[^\t\n\r\x20-\x7E]/.test(text)) return text.length
  if (!graphemes) return Array.from(text).length
  let n = 0
  for (const _ of graphemes.segment(text)) n++
  return n
}

/**
 * Markdown's marks that would pass for words: a numbered item's "1." and a task's "[x]" (also in
 * a quote), a rule of underscores, and the address of a [link](address). Its other marks (#, -,
 * *, >, |, ---) hold no letter or number, so they aren't words anyway.
 */
const MARKS =
  /^[ \t]*(?:>[ \t]?)*(?:(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)(?:[ \t]+\[[ xX]\](?=[ \t]|$))?|_(?:[ \t]*_){2,}[ \t]*$)|\]\([^)\s]*\)/gm

/** `text` with Markdown's marks blanked out by spaces, so every word stays where it was. */
export const withoutMarks = (text: string) => text.replace(MARKS, (m) => ' '.repeat(m.length))

/**
 * Intl.Segmenter's rules (UAX #29) for plain ASCII text: letters, digits and _, and between two
 * letters : . or ', between two digits . , ; or ' (a lone _ isn't a word). The same words,
 * several times faster.
 */
const ASCII_WORD =
  /[A-Za-z0-9_]+(?:(?:(?<=[A-Za-z])[:.'](?=[A-Za-z])|(?<=[0-9])[.,;'](?=[0-9]))[A-Za-z0-9_]+)*/g
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u

/**
 * Each word of `text` and where it starts, as Intl.Segmenter finds them, so languages written
 * without spaces (Chinese, Japanese, Thai) count too. Browsers without it count what's between
 * spaces, if it holds a letter or number.
 */
export function eachWord(text: string, visit: (word: string, at: number) => void): void {
  if (!wordSegments) {
    for (const m of text.matchAll(/\S+/g)) if (LETTER_OR_NUMBER.test(m[0])) visit(m[0], m.index)
  } else if (!/[\u0080-\uffff]/.test(text)) {
    for (const m of text.matchAll(ASCII_WORD)) if (m[0] !== '_') visit(m[0], m.index)
  } else {
    for (const s of wordSegments.segment(text)) if (s.isWordLike) visit(s.segment, s.index)
  }
}

export function textStats(text: string): { words: number; chars: number } {
  let words = 0
  eachWord(withoutMarks(text), () => words++)
  return { words, chars: countChars(text) }
}

/** Minutes to read this many words, at 200 words a minute. */
export const readingMinutes = (words: number) => Math.ceil(words / 200)

/** 1-based line and column of `pos` in `text` (pos is clamped to the text). */
export function lineColAt(text: string, pos: number): { line: number; col: number } {
  const p = Math.max(0, Math.min(pos, text.length))
  let line = 1
  let lineStart = 0
  for (let i = text.indexOf('\n'); i !== -1 && i < p; i = text.indexOf('\n', i + 1)) {
    line++
    lineStart = i + 1
  }
  return { line, col: p - lineStart + 1 }
}

/** What's selected, counted: `words` is null above WORD_COUNT_LIMIT (as for a whole note). */
export type SelectionStats = { words: number | null; chars: number }

/**
 * Word and character counts of the selection (each of its ranges, as [anchor, head]), or null if
 * nothing is selected. Above WORD_COUNT_LIMIT only characters are counted, so selecting a big
 * note stays quick.
 */
export function selectionStats(
  text: string,
  ranges: readonly (readonly [number, number])[],
): SelectionStats | null {
  const clamp = (n: number) => Math.max(0, Math.min(n, text.length))
  const spans = ranges
    .map(([a, b]) => [clamp(Math.min(a, b)), clamp(Math.max(a, b))])
    .filter(([from, to]) => to > from)
  if (!spans.length) return null
  const length = spans.reduce((n, [from, to]) => n + to - from, 0)
  if (length > WORD_COUNT_LIMIT) return { words: null, chars: length }
  return spans.reduce(
    (sum, [from, to]) => {
      const s = textStats(text.slice(from, to))
      return { words: sum.words + s.words, chars: sum.chars + s.chars }
    },
    { words: 0, chars: 0 },
  )
}

/** "2 words, 7 chars selected"; above the size limit, "2,100,000 chars selected". */
export const selectionLabel = (s: SelectionStats) =>
  `${s.words === null ? '' : `${plural(s.words, 'word')}, `}${plural(s.chars, 'char')} selected`
