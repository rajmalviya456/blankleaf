/**
 * A note's words as the Markdown preview shows them, for titles, the notes list and search
 * results: "- [ ] **Call** Sam" reads "Call Sam". Only Markdown's own marks go; text that isn't
 * Markdown (snake_case, 2 * 3, #tags, C:\Users) stays as typed, and so does code.
 */
import { languageMeta } from './languages'
import type { Note } from './types'

type NoteText = Pick<Note, 'content'> & Partial<Pick<Note, 'language'>>

/** One line of a note: as typed, the words it shows, and where it starts in the note. */
export interface ShownLine {
  raw: string
  text: string
  from: number
  /** Code (a code note's, or inside a fence): its text is as typed. */
  code: boolean
}

/**
 * Anything but spaces, ASCII punctuation and invisible marks (zero-width spaces, direction
 * marks, soft hyphens): "---", "| --- |", "```" or a pasted direction mark show no words.
 */
const WORD = /[^\s\p{Cf}\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/u
export const hasWords = (text: string): boolean => WORD.test(text)

const graphemes =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

/** Up to `max` characters, never ending on part of a character (a flag, 👨‍👩‍👧, 1️⃣, é). */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  if (graphemes) {
    let end = 0
    for (const { index, segment } of graphemes.segment(text)) {
      if (index + segment.length > max) break
      end = index + segment.length
    }
    return text.slice(0, end)
  }
  const cut = text.slice(0, max)
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

/** Quote markers and list or number markers at the start of a line; they nest ("> - item"). */
const BLOCK = /^(?:>[ \t]?|[-*+](?:[ \t]+|$)|\d{1,9}[.)](?:[ \t]+|$))/
const TASK = /^\[[ xX]\](?:[ \t]+|$)/
const HEADING = /^#{1,6}(?:[ \t]+|$)/
const CLOSING_HASHES = /(?:^|[ \t]+)#+[ \t]*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
/** A comment that goes on past its first line. */
/** A line that opens or closes a code fence. */
const FENCE_LINE = /^ {0,3}(?:`{3,}|~{3,})/
const COMMENT_START = /^ {0,3}<!--(?!.*--!?>)/

/** A line of Markdown as plain words (a line on its own: see shownLines for code blocks). */
export function plainLine(line: string): string {
  let text = line.trim()
  // A table row: its cells' words ("| Name | Age |" is "Name Age").
  if (text.startsWith('|'))
    text = text
      .replace(/^\||(?<!\\)\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim())
      .filter(Boolean)
      .join(' ')
  let item = false
  for (let m = BLOCK.exec(text); m; m = BLOCK.exec(text)) {
    item ||= m[0][0] !== '>'
    text = text.slice(m[0].length)
  }
  if (item) text = text.replace(TASK, '')
  if (HEADING.test(text)) text = text.replace(HEADING, '').replace(CLOSING_HASHES, '')
  return inline(text).trim()
}

/** Marks Markdown can make inside a line; a line with none of these has nothing to drop. */
const MARKS = /[`\\*_~[<]/
/** A backslash-escaped mark, or a code span (`` `code` ``): taken as they are. */
const CODE_OR_ESCAPE = /\\([\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e])|(?<!`)(`+)(?!`)(.*?[^`])\2(?!`)/g
const NOTE_LINK = /\[\[([^[\]\n]+)\]\]/g
/** [text](url "title") and ![alt](src): their text. */
const LINK =
  /!?\[([^\]]*)\]\((?:<[^>]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/g
const AUTOLINK = /<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/g
/** HTML elements a note may use: only these are taken for tags (`Vec<String>` stays as typed). */
const TAGS =
  'a|abbr|b|bdi|bdo|blockquote|br|caption|center|cite|code|col|colgroup|dd|del|details|dfn|div|dl|dt|em|figcaption|figure|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|picture|pre|q|rp|rt|ruby|s|samp|small|source|span|strike|strong|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|tt|u|ul|var|wbr'
/** HTML the preview draws: a tag goes and its text stays (`<b>Hi</b>` is "Hi"); a comment goes. */
const HTML = new RegExp(
  `<!--.*?-->|<\\/?(?:${TAGS})(?=[\\s/>])(?:\\s+[a-zA-Z_:][\\w.:-]*(?:\\s*=\\s*(?:[^\\s"'=<>\`]+|'[^']*'|"[^"]*"))?)*\\s*\\/?>`,
  'gi',
)
/** Stand-ins for text set aside (code, escapes), from Unicode's private use area. */
const KEPT = 0xe000
const KEPT_MAX = 0xf8ff - KEPT

function inline(line: string): string {
  if (!MARKS.test(line)) return line
  // A line with stand-in characters of its own can't be told apart from ours: leave it be.
  if (/[\uE000-\uF8FF]/.test(line)) return line
  const kept: string[] = []
  const keep = (s: string) =>
    kept.length < KEPT_MAX ? String.fromCharCode(KEPT + kept.push(s) - 1) : s
  const text = line
    .replace(CODE_OR_ESCAPE, (_, escaped: string | undefined, _ticks, code: string) =>
      keep(escaped ?? (/^ .*[^ ].* $/.test(code) ? code.slice(1, -1) : code)),
    )
    .replace(NOTE_LINK, (_, title: string) => title.trim())
    .replace(LINK, '$1')
    .replace(AUTOLINK, (_, url: string) => keep(url))
    .replace(HTML, '')
  return dropDelimiters(text).replace(/[\uE000-\uF8FF]/g, (c) => kept[c.charCodeAt(0) - KEPT])
}

interface Run {
  at: number
  len: number
  /** Delimiters not yet paired; they're used up from the side facing the text. */
  left: number
  ch: string
  open: boolean
  close: boolean
}

const SPACE = /\s/
const PUNCT = /[\p{P}\p{S}]/u

/** The character before `i`, a whole emoji if it's one (line edges count as spaces). */
function before(text: string, i: number): string {
  if (i === 0) return ' '
  const low = text.charCodeAt(i - 1)
  return low >= 0xdc00 && low <= 0xdfff && i > 1 ? text.slice(i - 2, i) : text[i - 1]
}

/**
 * Emphasis (`*`, `_`) and strikethrough (`~`) marks dropped, paired as CommonMark pairs them: an
 * underscore inside a word (snake_case) neither opens nor closes, a mark with spaces on both
 * sides is just a character, and `~` pairs only with the same number of `~`.
 */
function dropDelimiters(text: string): string {
  const runs: Run[] = []
  for (const m of text.matchAll(/\*+|_+|~+/g)) {
    const b = before(text, m.index)
    const a = String.fromCodePoint(text.codePointAt(m.index + m[0].length) ?? 32)
    const left = !SPACE.test(a) && (!PUNCT.test(a) || SPACE.test(b) || PUNCT.test(b))
    const right = !SPACE.test(b) && (!PUNCT.test(b) || SPACE.test(a) || PUNCT.test(a))
    const ch = m[0][0]
    runs.push({
      at: m.index,
      len: m[0].length,
      left: m[0].length,
      ch,
      open: ch === '_' ? left && (!right || PUNCT.test(b)) : left,
      close: ch === '_' ? right && (!left || PUNCT.test(a)) : right,
    })
  }
  const pairs = (o: Run, c: Run) =>
    o.ch === c.ch &&
    (c.ch === '~'
      ? o.len === c.len && o.left === o.len && c.left === c.len && c.len <= 2
      : // CommonMark's "rule of 3", so `*a**b**c*` pairs the way the preview does.
        !((o.open && o.close) || (c.open && c.close)) ||
        (o.len + c.len) % 3 !== 0 ||
        (o.len % 3 === 0 && c.len % 3 === 0))
  const dropped: [number, number][] = []
  const openers: Run[] = []
  for (const c of runs) {
    while (c.close && c.left > 0) {
      let i = openers.length - 1
      while (i >= 0 && !pairs(openers[i], c)) i--
      if (i < 0) break
      const o = openers[i]
      const n = Math.min(o.left, c.left)
      dropped.push(
        [o.at + o.left - n, o.at + o.left],
        [c.at + c.len - c.left, c.at + c.len - c.left + n],
      )
      o.left -= n
      c.left -= n
      // Marks between the pair can't pair with anything after it.
      openers.length = o.left > 0 ? i + 1 : i
    }
    if (c.open && c.left > 0) openers.push(c)
  }
  if (!dropped.length) return text
  dropped.sort((x, y) => x[0] - y[0])
  let out = ''
  let last = 0
  for (const [from, to] of dropped) {
    out += text.slice(last, from)
    last = to
  }
  return out + text.slice(last)
}

/** Reads a note's lines in order, keeping track of fenced code blocks and HTML comments. */
function lineReader(code: boolean): (raw: string) => { text: string; code: boolean } {
  let fence: string | null = null
  let comment = false
  return (raw) => {
    if (code) return { text: raw.trim(), code }
    if (comment) {
      // The preview shows nothing of a comment, but does show what follows it on its last line.
      const end = /--!?>/.exec(raw)
      if (end) comment = false
      return { text: end ? plainLine(raw.slice(end.index + end[0].length)) : '', code: false }
    }
    const f = FENCE.exec(raw)
    if (fence) {
      const closes =
        f && f[1][0] === fence[0] && f[1].length >= fence.length && !raw.slice(f[0].length).trim()
      if (!closes) return { text: raw.trim(), code: true }
      fence = null
      return { text: '', code: false }
    }
    if (f) {
      fence = f[1]
      return { text: '', code: false }
    }
    if (COMMENT_START.test(raw)) {
      comment = true
      return { text: '', code: false }
    }
    return { text: plainLine(raw), code: false }
  }
}

/** Notes in a code format (or a log) aren't Markdown: their text stays as typed. */
const isCode = (note: NoteText) => !!note.language && languageMeta(note.language).kind !== 'text'

/** How much of a line is read for its words: plenty for a title, and a pasted file stays quick. */
const LINE_READ = 1000

/**
 * A note's lines, each with the words it shows: Markdown marks dropped, fence lines empty and
 * the code between them as typed. Lazy, so reading the first few lines of a long note is quick.
 */
export function* shownLines(note: NoteText): Generator<ShownLine> {
  const { content } = note
  const read = lineReader(isCode(note))
  for (let from = 0; from <= content.length;) {
    const end = content.indexOf('\n', from)
    const to = end < 0 ? content.length : end
    const raw = content.slice(from, to)
    yield { raw, from, ...read(raw.length > LINE_READ ? raw.slice(0, LINE_READ) : raw) }
    from = to + 1
  }
}

const isLow = (text: string, i: number) => /[\uDC00-\uDFFF]/.test(text[i] ?? '')
const isHigh = (text: string, i: number) => /[\uD800-\uDBFF]/.test(text[i] ?? '')

/**
 * About `size` characters of a note around a match (`at`, `length` long in its text), as the
 * preview shows them and on one line: "…" marks text left out, and no character is cut in two.
 */
export function plainExcerpt(note: NoteText, at: number, length: number, size: number): string {
  const { content } = note
  const code = isCode(note)
  // Whole lines around the match, so no Markdown is cut in half; a very long line is cut short.
  const lineStart = (i: number) => content.lastIndexOf('\n', i - 1) + 1
  const lineEnd = (i: number) => {
    const end = content.indexOf('\n', i)
    return end < 0 ? content.length : end
  }
  let from = Math.max(lineStart(Math.max(0, at - size)), at - 2 * size)
  let to = Math.min(lineEnd(Math.min(content.length, at + length + size)), at + length + 2 * size)
  if (isLow(content, from)) from--
  if (isHigh(content, to - 1)) to++
  const read = lineReader(code)
  // Fences and comments before the window say whether it starts inside code or a comment.
  if (!code)
    for (const line of content.slice(0, from).split('\n'))
      if (FENCE_LINE.test(line) || line.includes('<!--') || /--!?>/.test(line)) read(line)
  let text = ''
  let pos = 0
  for (let start = from; start <= to;) {
    const end = Math.min(lineEnd(start), to)
    const raw = content.slice(start, end)
    const line = read(raw).text.replace(/\s/g, ' ')
    if (at >= start && at <= end) {
      // Where the match shows: found in the line's words, else as far along as in the text.
      const found = line.indexOf(content.slice(at, at + length).replace(/\s/g, ' '))
      const along = raw.length ? Math.round(((at - start) / raw.length) * line.length) : 0
      pos = (text && hasWords(line) ? text.length + 1 : text.length) + (found >= 0 ? found : along)
    }
    if (hasWords(line)) text += (text ? ' ' : '') + line
    start = end + 1
  }
  let start = Math.max(0, pos - Math.floor((size - length) / 2))
  let end = Math.min(text.length, start + size)
  if (start > 0 && isLow(text, start)) start--
  if (end < text.length && isHigh(text, end - 1)) end++
  const cutBefore = start > 0 || hasWords(content.slice(0, from))
  const cutAfter = end < text.length || hasWords(content.slice(to))
  return (cutBefore ? '…' : '') + text.slice(start, end) + (cutAfter ? '…' : '')
}
