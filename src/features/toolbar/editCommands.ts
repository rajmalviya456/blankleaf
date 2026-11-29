/**
 * Toolbar edits. Each is one CodeMirror transaction, so ⌘Z undoes it in one step.
 * Inline/line commands act on the selection; with none they act at the cursor
 * (inline, case) or on the whole note (line tools).
 */
import {
  countColumn,
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type Line,
  type SelectionRange,
} from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

function done(view: EditorView) {
  view.focus()
  return true
}

const HEADING = /^#{1,6} /
/** A line's indent and quote markers, then its list marker if it has one. */
const LIST = /^((?:[ \t]*>[ \t]?)*[ \t]*)([-*+] \[[ xX]\] |[-*+] |\d+\. )?/
const QUOTE = /^([ \t]*)> ?/
/** A line with nothing on it but spaces and quote markers. */
const BLANK = /^[ \t>]*$/

/** Where a line's heading marker goes, after any quote or list marker, and its length now. */
function headingAt(text: string): [at: number, length: number] {
  const at = LIST.exec(text)![0].length
  return [at, HEADING.exec(text.slice(at))?.[0].length ?? 0]
}

type Span = { from: number; to: number }

/**
 * The text a selection covers on each of its lines: after the line's list, quote or heading
 * marker, without the space at either end or the line break. Lines with no text are left out.
 */
function textSpans(state: EditorState, r: SelectionRange): Span[] {
  const { doc } = state
  const spans: Span[] = []
  const last = doc.lineAt(r.to).number
  for (let n = doc.lineAt(r.from).number; n <= last; n++) {
    const line = doc.line(n)
    const [at, heading] = headingAt(line.text)
    const from = Math.max(r.from, line.from + at + heading)
    const to = Math.min(r.to, line.to)
    const text = from < to ? doc.sliceString(from, to) : ''
    if (text.trim())
      spans.push({
        from: from + text.length - text.trimStart().length,
        to: to - (text.length - text.trimEnd().length),
      })
  }
  return spans
}

/**
 * Wrap or unwrap each selection in `mark` (e.g. `**` for bold). On each line it covers, the
 * marks go around the text, after any list, quote or heading marker; the space and line break
 * at its ends stay outside them.
 */
export function toggleInline(view: EditorView, mark: string): boolean {
  const n = mark.length
  const { state } = view
  const isMark = (from: number, to: number) => state.sliceDoc(Math.max(0, from), to) === mark
  const tr = state.changeByRange((r) => {
    const spans = textSpans(state, r)
    // Only space selected, or nothing: the selection as it is.
    if (!spans.length) spans.push(r)
    // Where each span's marks are already, as [open, close]: just outside it, or just inside
    // (lines done together stay selected, marks and all).
    const marks = spans.map(({ from, to }): [number, number] | undefined =>
      isMark(from - n, from) && isMark(to, to + n)
        ? [from - n, to]
        : to - from >= 2 * n && isMark(from, from + n) && isMark(to - n, to)
          ? [from, to - n]
          : undefined,
    )
    const off = marks.every(Boolean)
    const changes = spans.flatMap(({ from, to }, i): ChangeSpec[] => {
      const at = marks[i]
      if (off)
        return [
          { from: at![0], to: at![0] + n },
          { from: at![1], to: at![1] + n },
        ]
      // A line marked already, among some that are not, stays as it is.
      return at
        ? []
        : [
            { from, insert: mark },
            { from: to, insert: mark },
          ]
    })
    const set = state.changes(changes)
    if (spans.length > 1)
      // The lines stay selected, marks and all, so doing it again takes them off.
      return {
        changes: set,
        range: EditorSelection.range(set.mapPos(r.from, -1), set.mapPos(r.to, 1)),
      }
    // The text stays selected; at a cursor, it goes between the new marks.
    const [{ from, to }] = spans
    return {
      changes: set,
      range:
        r.empty && !off
          ? EditorSelection.cursor(from + n)
          : EditorSelection.range(set.mapPos(from, 1), set.mapPos(to, -1)),
    }
  })
  view.dispatch(tr, { userEvent: 'input.format' })
  return done(view)
}

/**
 * Lines touched by the selection ranges, as runs of adjacent lines, each line once. As in
 * CodeMirror, a range that ends at the very start of a line leaves that line out.
 */
function lineBlocks(
  state: EditorState,
  ranges: readonly SelectionRange[] = state.selection.ranges,
): Line[][] {
  const { doc } = state
  const blocks: Line[][] = []
  let upto = 0
  for (const r of ranges) {
    const first = doc.lineAt(r.from).number
    const last = doc.lineAt(!r.empty && doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to).number
    if (!blocks.length || first > upto + 1) blocks.push([])
    for (let n = Math.max(first, upto + 1); n <= last; n++) blocks.at(-1)!.push(doc.line(n))
    upto = Math.max(upto, last)
  }
  return blocks
}

/** Make the line changes; a cursor where a marker goes in ends up after it, ready to type. */
function changeLines(view: EditorView, changes: ChangeSpec[]): boolean {
  const set = view.state.changes(changes)
  view.dispatch({
    changes: set,
    selection: view.state.selection.map(set, 1),
    userEvent: 'input.format',
  })
  return done(view)
}

/** A run's lines that have text, so blank ones stay blank; all of them on an empty line. */
const withText = (block: Line[]) => {
  const text = block.filter((l) => !BLANK.test(l.text))
  return text.length ? text : block
}

/**
 * Set the current lines to heading `level` (0 clears it). The heading goes after any quote or
 * list marker: "> # Title", "- ## item".
 */
export function setHeading(view: EditorView, level: number): boolean {
  const changes: ChangeSpec[] = lineBlocks(view.state)
    .flatMap(withText)
    .map((line) => {
      const [at, old] = headingAt(line.text)
      return {
        from: line.from + at,
        to: line.from + at + old,
        insert: level > 0 ? '#'.repeat(level) + ' ' : '',
      }
    })
  return changeLines(view, changes)
}

const kindOf = (marker = '') =>
  marker.includes('[') ? 'check' : /\d/.test(marker) ? 'number' : marker ? 'bullet' : ''

/**
 * Number a run of lines as a list, level by level: each indent level counts from 1, and a
 * nested level sits under its parent's text (three spaces under "1. ", four under "10. "),
 * which Markdown needs for it to nest.
 */
function numberLevels(state: EditorState, block: Line[]): ChangeSpec[] {
  const levels: { indent: number; n: number; width: number; lead: string }[] = []
  return block.map((line) => {
    const [, lead, marker = ''] = LIST.exec(line.text)!
    const quote = /^(?:[ \t]*>[ \t]?)*/.exec(lead)![0]
    const ws = lead.slice(quote.length)
    const indent = countColumn(ws, state.tabSize)
    while (levels.length && levels.at(-1)!.indent > indent) levels.pop()
    let level = levels.at(-1)
    if (!level || level.indent < indent) {
      const parent = level
      level = { indent, n: 0, width: 0, lead: parent ? parent.lead + ' '.repeat(parent.width) : ws }
      levels.push(level)
    }
    level.n++
    const number = `${level.n}. `
    level.width = number.length
    return {
      from: line.from + quote.length,
      to: line.from + lead.length + marker.length,
      insert: level.lead + number,
    }
  })
}

/**
 * The lines of a run that a list command marks: not blank lines, nor the indented lines under
 * an item that carry on its text.
 */
function listLines(state: EditorState, block: Line[]): Line[] {
  let list = Infinity // indent of the list the lines are in, if they are in one
  return withText(block).filter((line) => {
    const [, lead, marker] = LIST.exec(line.text)!
    const indent = countColumn(lead.replace(/^(?:[ \t]*>[ \t]?)*/, ''), state.tabSize)
    if (marker) list = Math.min(list, indent)
    else if (indent > list) return false
    else list = Infinity
    return true
  })
}

/**
 * Toggle a line prefix ('- ', '1. ', '- [ ] ', '> ') on the selected lines. If every line
 * already has it, remove it; otherwise replace any other list marker with it. A quote goes
 * around the whole line, list marker and all.
 */
export function toggleLinePrefix(view: EditorView, prefix: string): boolean {
  const blocks = lineBlocks(view.state)
  const lines = blocks.flat()
  const changes: ChangeSpec[] = []
  if (prefix === '> ') {
    const remove = lines.every((l) => QUOTE.test(l.text))
    for (const line of lines) {
      const m = QUOTE.exec(line.text)
      if (remove) changes.push({ from: line.from + m![1].length, to: line.from + m![0].length })
      else if (!m) changes.push({ from: line.from, insert: prefix })
    }
  } else {
    const kind = kindOf(prefix)
    const items = blocks.map((block) => listLines(view.state, block))
    const remove = items.flat().every((l) => kindOf(LIST.exec(l.text)![2]) === kind)
    if (kind === 'number' && !remove) {
      for (const block of items) changes.push(...numberLevels(view.state, block))
      return changeLines(view, changes)
    }
    for (const block of items)
      block.forEach((line, i) => {
        const [, lead, marker = ''] = LIST.exec(line.text)!
        // A box that is already there stays as it is, ticked or not.
        const keep = kind === 'check' && kindOf(marker) === 'check'
        changes.push({
          from: line.from + lead.length,
          to: line.from + lead.length + marker.length,
          insert: remove ? '' : kind === 'number' ? `${i + 1}. ` : keep ? marker : prefix,
        })
      })
  }
  return changeLines(view, changes)
}

/** Fence the selection (or an empty block) in ``` on its own lines. */
export function insertCodeBlock(view: EditorView): boolean {
  const { doc } = view.state
  const r = view.state.selection.main
  // Ending at the very start of a line: the newline before it stays outside the fence.
  const to = !r.empty && doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to
  const body = doc.sliceString(r.from, to)
  const lead = r.from > 0 && doc.sliceString(r.from - 1, r.from) !== '\n' ? '\n' : ''
  const tail = to < doc.length && doc.sliceString(to, to + 1) !== '\n' ? '\n' : ''
  const open = `${lead}\`\`\`\n`
  const insert = `${open}${body}\n\`\`\`${tail}`
  const start = r.from + open.length
  view.dispatch({
    changes: { from: r.from, to, insert },
    selection: EditorSelection.range(start, start + body.length),
    userEvent: 'input.format',
  })
  return done(view)
}

/** Turn the selection into `[text](https://)` with the URL selected for typing. */
export function insertLink(view: EditorView): boolean {
  const main = view.state.selection.main
  // Its text only, as for bold: not the space, line break or list marker at its ends.
  const spans = textSpans(view.state, main)
  const r = spans.length ? { from: spans[0].from, to: spans.at(-1)!.to } : main
  const label = view.state.sliceDoc(r.from, r.to) || 'link'
  const insert = `[${label}](https://)`
  const urlFrom = r.from + label.length + 3
  view.dispatch({
    changes: { from: r.from, to: r.to, insert },
    selection: EditorSelection.range(urlFrom, urlFrom + 'https://'.length),
    userEvent: 'input.format',
  })
  return done(view)
}

export function insertText(view: EditorView, text: string): boolean {
  view.dispatch(view.state.replaceSelection(text), { userEvent: 'input' })
  return done(view)
}

export type CaseKind = 'upper' | 'lower' | 'title'

const recase = (s: string, kind: CaseKind) =>
  kind === 'upper'
    ? s.toUpperCase()
    : kind === 'lower'
      ? s.toLowerCase()
      : s
          .toLowerCase()
          .replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())

/** Change case of each selection, or of the word at the cursor. */
export function changeCase(view: EditorView, kind: CaseKind): boolean {
  const tr = view.state.changeByRange((r) => {
    const span = r.empty ? (view.state.wordAt(r.head) ?? r) : r
    const insert = recase(view.state.sliceDoc(span.from, span.to), kind)
    return {
      changes: { from: span.from, to: span.to, insert },
      range: r.empty ? r : EditorSelection.range(span.from, span.from + insert.length),
    }
  })
  view.dispatch(tr, { userEvent: 'input.format' })
  return done(view)
}

/** Rewrite each run of selected lines (whole note when nothing is selected) through `fn`. */
function mapLines(view: EditorView, fn: (lines: string[]) => string[]): boolean {
  const { state } = view
  const picked = state.selection.ranges.filter((r) => !r.empty)
  // The whole note as one range, so a final newline is left out and stays at the end.
  const whole = [EditorSelection.range(0, state.doc.length)]
  const changes: ChangeSpec[] = []
  let shift = 0
  const ranges = lineBlocks(state, picked.length ? picked : whole).map((lines) => {
    const { from } = lines[0]
    const { to } = lines.at(-1)!
    const insert = fn(lines.map((l) => l.text)).join('\n')
    if (insert !== state.sliceDoc(from, to)) changes.push({ from, to, insert })
    const range = EditorSelection.range(from + shift, from + shift + insert.length)
    shift += insert.length - (to - from)
    return range
  })
  if (!changes.length) return done(view)
  view.dispatch({
    changes,
    selection: picked.length ? EditorSelection.create(ranges) : undefined,
    userEvent: 'input.format',
  })
  return done(view)
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export const sortLines = (view: EditorView) =>
  mapLines(view, (ls) => [...ls].sort(collator.compare))
export const dedupeLines = (view: EditorView) => mapLines(view, (ls) => [...new Set(ls)])
/** Remove trailing spaces and tabs (indentation is kept). */
export const trimLines = (view: EditorView) =>
  mapLines(view, (ls) => ls.map((l) => l.replace(/[ \t]+$/, '')))
