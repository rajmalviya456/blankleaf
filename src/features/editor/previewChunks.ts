import { outline } from '../../domain/outline'

/**
 * A big note's preview is drawn in chunks of whole paragraphs, so an edit redraws only its own
 * chunk and React can pause between chunks instead of freezing the page.
 */
export interface Chunk {
  text: string
  /** Where the chunk starts in the note (to tick checklist boxes in the right place). */
  offset: number
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const TARGET_CHARS = 4000

/** A line that surely starts a new top-level block: not indented, not a list or quote line. */
const FRESH_START = /^(?![-*+]\s|\d+[.)]\s|>|\|)\S/
/**
 * A `$$` block's fence, read as the preview reads it: `$$` (or more) with no other `$` after it
 * opens a block (`$$E = mc^2$$` is a formula in a paragraph), and as many `$` or more, alone on
 * the line, close it.
 */
const MATH = /^ {0,3}(\${2,})(.*)/
/**
 * HTML that runs on past blank lines, as the preview reads it: a comment until `-->`, and
 * <pre>, <script>, <style> or <textarea> until any of their end tags.
 */
const RAW_HTML = /^ {0,3}<(?:(!--)|(?:pre|script|style|textarea)(?=[\s>]|$))/i
/** A comment's end: `-->`, or `--!>`, which browsers take as one too. */
const COMMENT_END = /--!?>/
const TAG_END = /<\/(?:pre|script|style|textarea)>/i
/**
 * Elements whose start and end tags join the Markdown between them (`<details>…</details>`),
 * read along a line with the code spans and comments that hide them (their tags are text).
 */
const LINE_TOKENS = /`+[^`]*`+|<!--|<(\/?)(?:details|div|table|blockquote|figure)\b/gi

/**
 * Chunks of about `target` characters, cut only at a blank line outside code, math, HTML
 * comments and HTML blocks (<pre>, <details>…), where the next line starts a new top-level
 * block (so lists and indented parts stay whole). The chunks joined back together are exactly
 * the note.
 */
export function previewChunks(text: string, target = TARGET_CHARS): Chunk[] {
  if (text.length <= target) return [{ text, offset: 0 }]
  const chunks: Chunk[] = []
  const lines = text.split('\n')
  let start = 0
  let at = 0
  let fence: string | null = null
  let math = 0 // the open $$ block's fence length
  let elements = 0 // <details>, <div>… open around the line
  let html: RegExp | null = null // what ends the open comment or <pre>-like block
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const end = at + line.length + 1 // past this line's newline
    const f = FENCE.exec(line)
    const m = MATH.exec(line)
    const h = RAW_HTML.exec(line)
    if (fence) {
      // Only a bare fence closes the block: "```js" inside it is code.
      if (
        f &&
        f[1][0] === fence[0] &&
        f[1].length >= fence.length &&
        !line.slice(f[0].length).trim()
      )
        fence = null
    } else if (math) {
      if (m && m[1].length >= math && !m[2].trim()) math = 0
    } else if (html) {
      if (html.test(line)) html = null
    } else if (f) {
      fence = f[1]
    } else if (m && !m[2].includes('$')) {
      math = m[1].length
    } else if (h && !(h[1] ? COMMENT_END : TAG_END).test(line)) {
      html = h[1] ? COMMENT_END : TAG_END
    } else {
      // Tags in `code` or in a comment are text, not HTML: count the rest.
      for (const t of line.matchAll(LINE_TOKENS)) {
        if (t[0] === '<!--') {
          // A comment that ends on this line: carry on after it; one that doesn't hides the rest.
          const close = COMMENT_END.exec(line.slice((t.index ?? 0) + 4))
          if (!close) break
          LINE_TOKENS.lastIndex = (t.index ?? 0) + 4 + close.index + close[0].length
        } else if (t[0][0] === '<') elements += t[1] ? -1 : 1
      }
      if (elements < 0) elements = 0
      if (
        !line.trim() &&
        !elements &&
        end - start >= target &&
        end < text.length &&
        FRESH_START.test(lines[i + 1] ?? '')
      ) {
        chunks.push({ text: text.slice(start, end), offset: start })
        start = end
      }
    }
    at = end
  }
  if (start < text.length) chunks.push({ text: text.slice(start), offset: start })
  return chunks
}

/**
 * For each chunk, the headings in the chunks before it, one per line: each chunk gives its
 * headings ids that go on from those (a second "Notes" is #notes-1), as the whole note would.
 */
export function headingsBefore(chunks: readonly Chunk[]): string[] {
  let seen = ''
  return chunks.map((c) => {
    const before = seen
    for (const h of outline(c.text)) seen += `${h.text}\n`
    return before
  })
}

/** Footnotes and reference-style links join distant parts of a note: draw those notes whole. */
export function canChunk(text: string): boolean {
  return !/^ {0,3}\[[^\]\n]+\]:/m.test(text)
}
