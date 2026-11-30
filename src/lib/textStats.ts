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

/**
 * Text Intl.Segmenter splits by simple rules (UAX #29) that a regular expression can follow, many
 * times faster: ASCII, Latin letters with their accents, and typographic punctuation (curly
 * quotes, dashes, …). Each of these characters is one character on screen.
 */
const SIMPLE =
  '\\t\\n\\r\\x20-\\x7E\\u00A0-\\u00AC\\u00AE-\\u00B6\\u00B9-\\u024F\\u2010-\\u2023\\u2025\\u2026\\u2030-\\u203E\\u20AC\\u2122'
const NOT_SIMPLE = new RegExp(`[^${SIMPLE}]`, 'g')
/** Where a stretch of 100 simple characters starts, after a line break, space or tab. */
const SIMPLE_AGAIN = new RegExp(`(?:\\n|[ \\t](?=[\\x00-\\x7F]))(?=[${SIMPLE}]{100})`, 'g')

/**
 * Whether a new character and a new word always start at `at`, whatever comes before: after a
 * line break, or after a space or tab followed by ASCII (not, say, an accent that joins it).
 */
function startsAfresh(text: string, at: number): boolean {
  const before = text[at - 1]
  return before === '\n' || ((before === ' ' || before === '\t') && text.charCodeAt(at) < 0x80)
}

/**
 * `text` in parts, in order: `simple` gets the stretches of simple text, `other` the rest, for
 * Intl.Segmenter. Parts start and end where words and characters start afresh, so they split as
 * the whole text would, and a curly quote or an emoji in a long note costs only its own part.
 */
function eachPart(
  text: string,
  simple: (part: string, at: number) => void,
  other: (part: string, at: number) => void,
): void {
  let at = 0
  NOT_SIMPLE.lastIndex = 0
  for (let m = NOT_SIMPLE.exec(text); m; m = NOT_SIMPLE.exec(text)) {
    let from = m.index
    while (from > at && !startsAfresh(text, from)) from--
    SIMPLE_AGAIN.lastIndex = m.index + 1
    const end = SIMPLE_AGAIN.exec(text)
    const to = end ? end.index + 1 : text.length
    if (from > at) simple(text.slice(at, from), at)
    other(text.slice(from, to), from)
    at = NOT_SIMPLE.lastIndex = to
  }
  if (at < text.length) simple(text.slice(at), at)
}

/** Characters as people see them: an emoji or a letter with its accent counts once. */
function countChars(text: string): number {
  let n = 0
  eachPart(
    text,
    (part) => {
      n += part.length
      // A Windows line break (\r\n) is one character, as the segmenter counts it.
      for (let i = part.indexOf('\r\n'); i !== -1; i = part.indexOf('\r\n', i + 2)) n--
    },
    (part) => {
      if (!graphemes) n += Array.from(part).length
      else for (const _ of graphemes.segment(part)) n++
    },
  )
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

/** The letters of simple text: A–Z, and Latin letters with accents (ª, º and µ too). */
const LATIN = 'A-Za-z\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F'
/**
 * Intl.Segmenter's words in simple text: letters, digits and _, and between two letters : . or
 * an apostrophe (' ‘ ’), between two digits . , ; or an apostrophe (a lone _ isn't a word).
 */
const SIMPLE_WORD = new RegExp(
  `[${LATIN}0-9_]+(?:(?:(?<=[${LATIN}])[:.'\\u2018\\u2019](?=[${LATIN}])|(?<=[0-9])[.,;'\\u2018\\u2019](?=[0-9]))[${LATIN}0-9_]+)*`,
  'g',
)
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u

/**
 * Each word of `text` and where it starts, as Intl.Segmenter finds them, so languages written
 * without spaces (Chinese, Japanese, Thai) count too. Browsers without it count what's between
 * spaces, if it holds a letter or number.
 */
export function eachWord(text: string, visit: (word: string, at: number) => void): void {
  const segments = wordSegments
  if (!segments) {
    for (const m of text.matchAll(/\S+/g)) if (LETTER_OR_NUMBER.test(m[0])) visit(m[0], m.index)
    return
  }
  eachPart(
    text,
    (part, at) => {
      for (const m of part.matchAll(SIMPLE_WORD)) if (m[0] !== '_') visit(m[0], at + m.index)
    },
    (part, at) => {
      for (const s of segments.segment(part)) if (s.isWordLike) visit(s.segment, at + s.index)
    },
  )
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
