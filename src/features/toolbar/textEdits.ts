/**
 * Change case and the line tools (sort, remove duplicates, trim): menu commands only, so their
 * code downloads the first time one is used rather than at start-up. Each is one transaction,
 * so ⌘Z undoes it in one step.
 */
import { EditorSelection, type ChangeSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { lineBlocks, type Span } from './editCommands'

function done(view: EditorView) {
  view.focus()
  return true
}

export type CaseKind = 'upper' | 'lower' | 'title'

function recase(s: string, kind: CaseKind) {
  // In the browser's language: in Turkish, i is İ in capitals.
  const lang = navigator.language || undefined
  return kind === 'upper'
    ? s.toLocaleUpperCase(lang)
    : kind === 'lower'
      ? s.toLocaleLowerCase(lang)
      : // A word starts after anything but a letter, accent, digit or apostrophe.
        s
          .toLocaleLowerCase(lang)
          .replace(
            /(^|[^\p{L}\p{M}\p{N}'’])(\p{L})/gu,
            (_, a: string, b: string) => a + b.toLocaleUpperCase(lang),
          )
}

/** Change case of each selection, or of the word at the cursor. */
export function changeCase(view: EditorView, kind: CaseKind): boolean {
  const { state } = view
  // A word with two cursors in it, or a cursor and a selection, changes once.
  const spans: Span[] = []
  for (const { from, to } of state.selection.ranges
    .map((r) => (r.empty ? (state.wordAt(r.head) ?? r) : r))
    .sort((a, b) => a.from - b.from)) {
    const last = spans.at(-1)
    if (last && from <= last.to) last.to = Math.max(last.to, to)
    else spans.push({ from, to })
  }
  const changes = state.changes(
    spans.map(({ from, to }) => ({ from, to, insert: recase(state.sliceDoc(from, to), kind) })),
  )
  // Cursors and selections keep their place in the text, though ß before them becomes SS.
  const map = (pos: number) => {
    const s = spans.find((x) => x.from <= pos && pos <= x.to)
    return s
      ? changes.mapPos(s.from, -1) + recase(state.sliceDoc(s.from, pos), kind).length
      : changes.mapPos(pos)
  }
  view.dispatch({
    changes,
    selection: EditorSelection.create(
      state.selection.ranges.map((r) => EditorSelection.range(map(r.anchor), map(r.head))),
      state.selection.mainIndex,
    ),
    userEvent: 'input.format',
  })
  return done(view)
}

/** The change from `old` (at `from`) to `text`, leaving out the start and end they share. */
function edit(from: number, old: string, text: string): ChangeSpec {
  let a = 0
  while (a < old.length && old[a] === text[a]) a++
  let b = 0
  while (b < old.length - a && b < text.length - a && old.at(-1 - b) === text.at(-1 - b)) b++
  return { from: from + a, to: from + old.length - b, insert: text.slice(a, text.length - b) }
}

/**
 * Rewrite each run of selected lines (whole note when nothing is selected) through `fn`, and
 * say what happened (`done`, or `unchanged` when nothing did) for screen readers.
 */
function mapLines(
  view: EditorView,
  fn: (lines: string[]) => string[],
  said: { done: string; unchanged: string },
): boolean {
  const { state } = view
  const picked = state.selection.ranges.filter((r) => !r.empty)
  // The whole note as one range, so a final newline is left out and stays at the end.
  const whole = [EditorSelection.range(0, state.doc.length)]
  const changes: ChangeSpec[] = []
  let shift = 0
  const ranges = lineBlocks(state, picked.length ? picked : whole).map((lines) => {
    const { from } = lines[0]
    const { to } = lines.at(-1)!
    const out = fn(lines.map((l) => l.text))
    const insert = out.join('\n')
    // Only what changes: line by line, while there are as many lines.
    if (out.length !== lines.length) changes.push(edit(from, state.sliceDoc(from, to), insert))
    else for (const [i, l] of lines.entries()) changes.push(edit(l.from, l.text, out[i]))
    const range = EditorSelection.range(from + shift, from + shift + insert.length)
    shift += insert.length - (to - from)
    return range
  })
  const set = state.changes(changes)
  if (set.empty) {
    view.dispatch({ effects: EditorView.announce.of(said.unchanged) })
    return done(view)
  }
  // With nothing selected, each cursor stays on its line, as near its column as the line goes.
  const doc = set.apply(state.doc)
  const stay = (pos: number) => {
    const was = state.doc.lineAt(pos)
    const line = doc.line(Math.min(was.number, doc.lines))
    return EditorSelection.cursor(Math.min(line.from + pos - was.from, line.to))
  }
  view.dispatch({
    changes: set,
    selection: picked.length
      ? EditorSelection.create(ranges)
      : EditorSelection.create(
          state.selection.ranges.map((r) => stay(r.head)),
          state.selection.mainIndex,
        ),
    effects: EditorView.announce.of(said.done),
    userEvent: 'input.format',
  })
  return done(view)
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export const sortLines = (view: EditorView) =>
  mapLines(view, (ls) => [...ls].sort(collator.compare), {
    done: 'Lines sorted.',
    unchanged: 'Lines already in order.',
  })
export const dedupeLines = (view: EditorView) =>
  mapLines(view, (ls) => [...new Set(ls)], {
    done: 'Duplicate lines removed.',
    unchanged: 'No duplicate lines.',
  })
/** Remove trailing spaces and tabs (indentation is kept). */
export const trimLines = (view: EditorView) =>
  mapLines(view, (ls) => ls.map((l) => l.replace(/[ \t]+$/, '')), {
    done: 'Trailing spaces removed.',
    unchanged: 'No trailing spaces.',
  })
