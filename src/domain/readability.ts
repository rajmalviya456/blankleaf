/**
 * How easy a note is to read: Flesch–Kincaid grade and reading ease, sentences over 25 words, and
 * the words used most. Code, links and Markdown marks don't count; headings, list items and table
 * rows are sentences of their own. Words are counted as the status bar counts them.
 */
import { eachWord, withoutMarks } from '../lib/textStats'

export interface Readability {
  words: number
  sentences: number
  /** US school grade; 0 for very simple text. */
  grade: number
  /** Flesch reading ease, 0–100 (higher is easier). */
  ease: number
  label: string
  /** The grade and ease formulas are for English; for other text only the counts mean much. */
  english: boolean
  /** Where sentences longer than LONG_SENTENCE words are, in the original text. */
  longSentences: { from: number; to: number; words: number }[]
  /** Words used at least three times, most first (little common words left out). */
  overused: { word: string; count: number }[]
}

export const LONG_SENTENCE = 25
const OVERUSED_MIN = 3
const OVERUSED_MAX = 5

const STOPWORDS = new Set(
  `a about above after again all also am an and any are as at be because been before being below
between both but by can could did do does doing down during each few for from further had has
have having he her here hers him his how i if in into is it its itself just me more most my no nor
not now of off on once only or other our ours out over own same she should so some such than that
the their them then there these they this those through to too under until up very was we were
what when where which while who whom why will with would you your yours it's i'm don't can't
won't isn't that's let's`.split(/\s+/),
)

/** Code, links and Markdown marks blanked out with spaces, so positions stay the same. */
function proseOnly(text: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ')
  return (
    withoutMarks(text)
      .replace(/^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*|(?![\s\S]))/gm, blank)
      .replace(/`[^`\n]+`/g, blank)
      // Not a stop, comma or quote at its end: that's the sentence's.
      .replace(/\b(?:https?:\/\/|www\.)[^\s<>()]*[^\s<>().,;:!?'"’”*_~]/g, blank)
      .replace(/^(\s*)(#{1,6}\s|[-*+]\s|>\s?)/gm, (m) => blank(m))
  )
}

const HEADING = /^ {0,3}(?:>[ \t]?)*#{1,6}(?:[ \t]|$)/
const LIST_ITEM = /^[ \t]*(?:>[ \t]?)*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/
const QUOTE = /^[ \t]*>/
const TABLE_ROW = /^[ \t]*\|/
const TABLE_RULE = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
const isTableRule = (line: string) => line.includes('|') && TABLE_RULE.test(line)
const HAS_WORD = /[\p{L}\p{N}_]/u

/** The line of `text` that starts at `from`. */
function lineFrom(text: string, from: number): string {
  const end = text.indexOf('\n', from)
  return text.slice(from, end < 0 ? text.length : end)
}

/**
 * The parts of the text a sentence can't run across, as [from, to) ranges: paragraphs, and
 * each heading, list item (however it's indented) and table row. A quote's lines are one
 * paragraph. A line with no words (blank, code, a rule) comes between paragraphs.
 */
function blocks(prose: string, text: string): [number, number][] {
  const found: [number, number][] = []
  /** Where the paragraph or list item being read started, or -1 between them. */
  let open = -1
  let quoted = false
  let inTable = false
  const close = (at: number) => {
    if (open >= 0) found.push([open, at])
    open = -1
  }
  for (let from = 0; ;) {
    const newline = text.indexOf('\n', from)
    const to = newline < 0 ? text.length : newline
    const line = text.slice(from, to)
    const quote = QUOTE.test(line)
    // A row: a line starting with |, or with a | in it in a table or just above its rule.
    inTable =
      line.includes('|') &&
      (inTable ||
        TABLE_ROW.test(line) ||
        isTableRule(line) ||
        (newline >= 0 && isTableRule(lineFrom(text, newline + 1))))
    if (!HAS_WORD.test(prose.slice(from, to))) close(from)
    else if (inTable || HEADING.test(line)) {
      close(from)
      found.push([from, to])
    } else if (LIST_ITEM.test(line) || (quote && !quoted) || open < 0) {
      close(from)
      open = from
      quoted = quote
    }
    if (newline < 0) break
    from = newline + 1
  }
  close(text.length)
  return found
}

/** A stop, and any quotes or brackets that close with it. */
const STOP = /[.!?]+[)\]"'”’»›]*(?=\s|$)|[。！？]+[」』）】〕》〉"'”’)]*/g
/** Abbreviations whose dot never ends a sentence: titles, e.g., i.e., vs. and initials (J. K.). */
const NEVER_ENDS = /^(?:Mrs?|Ms|Dr|Prof|St|Jr|Sr|vs|[Ee]\.g|[Ii]\.e|[A-HJ-Z])$/
/** These end a sentence only before a capital: etc., a.m., p.m., U.S., U.K. */
const ENDS_BEFORE_CAPITAL = /^(?:etc|(?:\p{L}\.)+\p{L})$/u
const NEXT_CAPITAL = /\s*[("'“‘«[]*\p{Lu}/uy
const IN_ABBREVIATION = /[\p{L}\p{M}\p{N}.]/u

/** Whether the stop at `at` in `part` ends a sentence: not when it's an abbreviation's dot. */
function endsSentence(part: string, at: number, stop: string): boolean {
  if (stop[0] !== '.' || stop[1] === '.') return true
  let start = at
  while (start > 0 && IN_ABBREVIATION.test(part[start - 1])) start--
  const word = part.slice(start, at)
  if (NEVER_ENDS.test(word)) return false
  if (!ENDS_BEFORE_CAPITAL.test(word)) return true
  NEXT_CAPITAL.lastIndex = at + stop.length
  return NEXT_CAPITAL.test(part)
}

/** Sentences, as [from, to) ranges: split at . ! ? (not an abbreviation's) and between blocks. */
function sentenceRanges(prose: string, text: string): [number, number][] {
  const ranges: [number, number][] = []
  for (const [from, to] of blocks(prose, text)) {
    const part = prose.slice(from, to)
    let s = 0
    for (const m of part.matchAll(STOP)) {
      if (!endsSentence(part, m.index, m[0])) continue
      ranges.push([from + s, from + m.index + m[0].length])
      s = m.index + m[0].length
    }
    if (s < part.length) ranges.push([from + s, to])
  }
  // Trim whitespace at both ends.
  return ranges
    .map(([a, b]): [number, number] => {
      while (a < b && /\s/.test(prose[a])) a++
      while (b > a && /\s/.test(prose[b - 1])) b--
      return [a, b]
    })
    .filter(([a, b]) => b > a)
}

/** Letters without accents: café → cafe (a final é is said, so it stays a vowel). */
const unaccented = (word: string) =>
  word.toLowerCase().replace(/é$/, 'ee').normalize('NFD').replace(/\p{M}/gu, '')

export function syllables(word: string): number {
  let w = unaccented(word).replace(/[^a-z]/g, '')
  if (w.length <= 3) return 1
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '')
  return Math.max(1, w.match(/[aeiouy]{1,3}/g)?.length ?? 0)
}

function label(ease: number): string {
  if (ease >= 80) return 'Easy'
  if (ease >= 60) return 'Plain English'
  if (ease >= 50) return 'Fairly hard'
  if (ease >= 30) return 'Hard'
  return 'Very hard'
}

/** The text last scored, and its score: the panel and the long-sentence marks score the same text. */
let last: { text: string; result: Readability } | undefined

export function readability(text: string): Readability {
  if (last?.text === text) return last.result
  last = { text, result: score(text) }
  return last.result
}

/** How often a word is used (whatever its case), and the order words were first used in. */
type Uses = { count: number; first: number }

/** What one word adds to the score: the same each time it's used, so worked out once. */
interface WordFacts {
  syllables: number
  /** A letter other than a–z (accents aside) isn't Latin; a number has no letters at all. */
  nonLatin: boolean
  common: boolean
  /** Null for words that don't count as used a lot: numbers, U.S., snake_case, little words. */
  uses: Uses | null
}

function score(text: string): Readability {
  const prose = proseOnly(text)
  const ranges = sentenceRanges(prose, text)
  const known = new Map<string, WordFacts>()
  const counts = new Map<string, Uses>()
  const factsOf = (word: string): WordFacts => {
    let facts = known.get(word)
    if (facts) return facts
    const key = word.toLowerCase().replace(/’/g, "'")
    const common = STOPWORDS.has(key)
    let uses: Uses | null = null
    // Used a lot: words of letters only, not numbers, U.S. or snake_case.
    if (key.length >= 3 && !common && /^[\p{L}\p{M}']+$/u.test(key)) {
      uses = counts.get(key) ?? null
      if (!uses) counts.set(key, (uses = { count: 0, first: counts.size }))
    }
    facts = {
      syllables: syllables(word),
      nonLatin: /[^a-z\P{L}]/u.test(unaccented(key)),
      common,
      uses,
    }
    known.set(word, facts)
    return facts
  }
  let words = 0
  let sentences = 0
  let syl = 0
  let nonLatin = 0
  let common = 0
  const longSentences: Readability['longSentences'] = []
  // Each sentence's words, counted in one pass over the note.
  let r = 0
  let inSentence = 0
  const endSentence = () => {
    if (!inSentence) return
    sentences++
    const [from, to] = ranges[r]
    if (inSentence > LONG_SENTENCE) longSentences.push({ from, to, words: inSentence })
    inSentence = 0
  }
  eachWord(prose, (word, at) => {
    while (r < ranges.length && at >= ranges[r][1]) {
      endSentence()
      r++
    }
    if (r === ranges.length || at < ranges[r][0]) return
    inSentence++
    words++
    const facts = factsOf(word)
    syl += facts.syllables
    if (facts.nonLatin) nonLatin++
    if (facts.common) common++
    if (facts.uses) facts.uses.count++
  })
  endSentence()
  if (!words)
    return {
      words: 0,
      sentences: 0,
      grade: 0,
      ease: 0,
      label: '',
      english: true,
      longSentences,
      overused: [],
    }
  const perSentence = words / sentences
  const perWord = syl / words
  const grade = Math.max(0, Math.round((0.39 * perSentence + 11.8 * perWord - 15.59) * 10) / 10)
  const ease = Math.max(
    0,
    Math.min(100, Math.round(206.835 - 1.015 * perSentence - 84.6 * perWord)),
  )
  const overused = [...counts]
    .filter(([, v]) => v.count >= OVERUSED_MIN)
    .sort((a, b) => b[1].count - a[1].count || a[1].first - b[1].first)
    .slice(0, OVERUSED_MAX)
    .map(([word, v]) => ({ word, count: v.count }))
  // English text is in Latin letters and full of little words like "the", "and", "of".
  const english = nonLatin / words <= 0.2 && (words < 8 || common / words >= 0.15)
  return { words, sentences, grade, ease, label: label(ease), english, longSentences, overused }
}
