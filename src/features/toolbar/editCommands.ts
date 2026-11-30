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
const LIST = /^((?:[ \t]*>[ \t]?)*[ \t]*)([-*+] \[[ xX]\] |[-*+] |\d+[.)] )?/
const QUOTE = /^([ \t]*)> ?/
/** A line with nothing on it but spaces and quote markers. */
const BLANK = /^[ \t>]*$/

/** Where a line's heading marker goes, after any quote or list marker, and its length now. */
function headingAt(text: string): [at: number, length: number] {
  const at = LIST.exec(text)![0].length
  return [at, HEADING.exec(text.slice(at))?.[0].length ?? 0]
}

export type Span = { from: number; to: number }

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
 * A word, or an `_` in one, just before or after the text (past an italic `*`). `_` doesn't
 * work as a mark inside a word, so italic there is `*`: my_*var*_name, __*init*__.
 */
const WORD_BEFORE = /(?:[\p{L}\p{M}\p{N}_]_|[\p{L}\p{M}\p{N}])\*?$/u
const WORD_AFTER = /^\*?(?:_[\p{L}\p{M}\p{N}_]|[\p{L}\p{M}\p{N}])/u

/**
 * Wrap or unwrap each selection in `mark` (e.g. `**` for bold). On each line it covers, the
 * marks go around the text, after any list, quote or heading marker; the space and line break
 * at its ends stay outside them. Marks inside come out, so it all reads as one.
 */
export function toggleInline(view: EditorView, mark: string): boolean {
  const { state } = view
  const tr = state.changeByRange((r) => {
    const spans = textSpans(state, r)
    // Only space selected, or nothing: the selection as it is.
    if (!spans.length) spans.push(r)
    const plans = spans.map(({ from, to }) => {
      // Italic in a word, or on one that starts or ends with __ (a double-click on __init__): `*`.
      const m =
        mark === '_' &&
        (WORD_BEFORE.test(state.sliceDoc(from - 3, from)) ||
          WORD_AFTER.test(state.sliceDoc(to, to + 3)) ||
          /^__|__$/.test(state.sliceDoc(from, to)))
          ? '*'
          : mark
      const n = m.length
      // A mark, not just its characters: not between spaces (2 * 3), part of a longer one (`*`
      // of `**`) or an `_` inside a word. Around a cursor, any.
      const isMark = (at: number) => {
        const near = state.sliceDoc(at - 1, at) + state.sliceDoc(at + n, at + n + 1)
        return (
          state.sliceDoc(at, at + n) === m &&
          (from === to ||
            (/\S/.test(near) &&
              !near.includes(m) &&
              !(m === '_' && /^[\p{L}\p{M}\p{N}]{2}$/u.test(near))))
        )
      }
      const marksIn = (a: number, b: number) => {
        const found: number[] = []
        const text = state.sliceDoc(a, b)
        for (let i = text.indexOf(m); i >= 0; i = text.indexOf(m, i + 1))
          if (isMark(a + i)) {
            found.push(a + i)
            i += n - 1
          }
        return found
      }
      const inner = marksIn(from, to)
      const out = isMark(from - n) && isMark(to)
      // Marked already, as one span: its marks are just outside it, or just inside (lines done
      // together stay selected, marks and all), with none between.
      const off =
        out && !inner.length
          ? [from - n, to]
          : to - from >= 2 * n &&
              isMark(from) &&
              isMark(to - n) &&
              !marksIn(from + n, to - n).length
            ? [from, to - n]
            : undefined
      // If not, the marks inside come out and one pair goes around it all (or the pair already
      // around it stays). Where an old mark comes out at the start, the new one goes in first,
      // so the text stays selected inside the marks.
      const on: ChangeSpec[] = inner.map((at) => ({ from: at, to: at + n }))
      if (!out) {
        on.unshift({ from, insert: m })
        on.push({ from: to, insert: m })
      }
      return { m, off, on }
    })
    const off = plans.every((p) => p.off)
    const changes = plans.flatMap(({ m, off: at, on }): ChangeSpec[] =>
      off
        ? at!.map((pos) => ({ from: pos, to: pos + m.length }))
        : // A line marked already, among some that are not, stays as it is.
          at
          ? []
          : on,
    )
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
          ? EditorSelection.cursor(from + plans[0].m.length)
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
export function lineBlocks(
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
    // Blank lines don't count: a quote with one in it still comes off.
    const remove = blocks.flatMap(withText).every((l) => QUOTE.test(l.text))
    for (const line of lines) {
      const m = QUOTE.exec(line.text)
      if (remove && m) changes.push({ from: line.from + m[1].length, to: line.from + m[0].length })
      else if (!remove && !m) changes.push({ from: line.from, insert: prefix })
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
