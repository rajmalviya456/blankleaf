/**
 * Word-style formatting keys for Markdown notes. They write Markdown (`**bold**`, `## `…), so the
 * note stays plain text; each is one undo step. Loaded with the Markdown language.
 */
import { syntaxTree } from '@codemirror/language'
import { countColumn, Prec, type EditorState, type Line } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { platform } from '../../lib/platform'
import { insertLink, setHeading, toggleInline, toggleLinePrefix } from '../toolbar/editCommands'

export interface MarkdownShortcut {
  /** CodeMirror key name (`Mod` is ⌘ on a Mac, Ctrl elsewhere). */
  key: string
  label: string
  run(view: EditorView): boolean
}

export const MARKDOWN_SHORTCUTS: readonly MarkdownShortcut[] = [
  { key: 'Mod-b', label: 'Bold', run: (v) => toggleInline(v, '**') },
  { key: 'Mod-i', label: 'Italic', run: (v) => toggleInline(v, '_') },
  { key: 'Mod-Shift-x', label: 'Strikethrough', run: (v) => toggleInline(v, '~~') },
  { key: 'Mod-e', label: 'Inline code', run: (v) => toggleInline(v, '`') },
  // Mod-K is the command palette, so links take Shift as well.
  { key: 'Mod-Shift-k', label: 'Link', run: insertLink },
  { key: 'Mod-Alt-1', label: 'Heading 1', run: (v) => setHeading(v, 1) },
  { key: 'Mod-Alt-2', label: 'Heading 2', run: (v) => setHeading(v, 2) },
  { key: 'Mod-Alt-3', label: 'Heading 3', run: (v) => setHeading(v, 3) },
  { key: 'Mod-Alt-0', label: 'Normal text', run: (v) => setHeading(v, 0) },
  { key: 'Mod-Shift-7', label: 'Numbered list', run: (v) => toggleLinePrefix(v, '1. ') },
  { key: 'Mod-Shift-8', label: 'Bulleted list', run: (v) => toggleLinePrefix(v, '- ') },
  { key: 'Mod-Shift-9', label: 'Checklist', run: (v) => toggleLinePrefix(v, '- [ ] ') },
  // As in Obsidian. Off a task, Mod-Enter still adds a line below.
  { key: 'Mod-Enter', label: 'Tick or untick a task', run: toggleTasks },
]

/** How a shortcut reads to people: `⌘⇧K` on a Mac, `Ctrl+Shift+K` elsewhere. */
export function shortcutText(key: string, mac: boolean): string {
  const parts = key.split('-')
  const name = parts.pop()!
  // A letter in capitals, a named key as it's spelled (`Enter`).
  const last = name.length === 1 ? name.toUpperCase() : name
  if (mac) {
    const sym: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧' }
    return parts.map((p) => sym[p] ?? p).join('') + last
  }
  const word: Record<string, string> = { Mod: 'Ctrl', Alt: 'Alt', Shift: 'Shift' }
  return [...parts.map((p) => word[p] ?? p), last].join('+')
}

/** Shortcut text for a toolbar button's tooltip, by its label (undefined when it has none). */
export function shortcutFor(label: string, mac: boolean): string | undefined {
  const s = MARKDOWN_SHORTCUTS.find((x) => x.label === label)
  return s && shortcutText(s.key, mac)
}

/**
 * Tick the task on the cursor's line, or every task the selection covers: if any is open they
 * all get ticked, if all are done they all open again. One undo step. Off a task it returns
 * false.
 */
function toggleTasks({ state, dispatch }: EditorView): boolean {
  if (state.readOnly) return false
  const { doc } = state
  const boxes = new Set<number>()
  for (const r of state.selection.ranges) {
    const from = doc.lineAt(r.from).from
    // As in CodeMirror, a selection that ends at the very start of a line leaves that line out.
    const to = doc.lineAt(!r.empty && doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to).to
    // Tasks as Markdown reads them (none in a code block). One can run on over several
    // lines; its box is where it starts.
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === 'Task') boxes.add(node.from)
      },
    })
  }
  if (!boxes.size) return false
  const open = [...boxes].filter((pos) => doc.sliceString(pos + 1, pos + 2) === ' ')
  const insert = open.length ? 'x' : ' '
  dispatch(
    state.update({
      changes: (open.length ? open : [...boxes]).map((pos) => ({
        from: pos + 1,
        to: pos + 2,
        insert,
      })),
      userEvent: 'input.toggle',
    }),
  )
  return true
}

/** A list item's start: indent, marker (`-`, `*`, `+`, `1.`, `1)`), and the spaces after it. */
const ITEM = /^(\s*)([-*+]|\d+[.)])( +)/

/** How wide a run of leading whitespace is, with tabs at the note's tab size. */
const columns = (state: EditorState, ws: string) => countColumn(ws, state.tabSize)

/** The nearest list item above `line` whose indent (in columns) passes `fits`, if any. */
function itemAbove(state: EditorState, line: Line, fits: (indent: number) => boolean) {
  for (let n = line.number - 1; n >= 1; n--) {
    const text = state.doc.line(n).text
    if (!text.trim()) continue
    const m = ITEM.exec(text)
    if (m && fits(columns(state, m[1]))) return m
    // An unindented line that isn't an item ends the list; indented ones continue an item.
    if (!m && !/^\s/.test(text)) return null
  }
  return null
}

/** The list item the cursor is on, with one cursor on one line (several go to plain Tab). */
function currentItem(state: EditorState) {
  const { main, ranges } = state.selection
  if (ranges.length > 1) return null
  const line = state.doc.lineAt(main.head)
  if (state.doc.lineAt(main.anchor).number !== line.number) return null
  const m = ITEM.exec(line.text)
  return m && { line, m }
}

/**
 * Tab on a list item nests it under the item above, indented to that item's text: three
 * spaces under `1. `, two under `- ` (after the parent's own indent, tabs and all). A plain
 * indent of two spaces doesn't nest a numbered item (Markdown needs the width of its marker).
 * A nested numbered item starts its own list at 1.
 */
export const nestListItem = ({ state, dispatch }: EditorView): boolean => {
  const at = currentItem(state)
  if (!at) return false
  const { line, m } = at
  const own = columns(state, m[1])
  const parent = itemAbove(state, line, (indent) => indent <= own)
  if (!parent) return false
  // The parent's indent as written, then spaces for its marker: its text starts there.
  const indent = parent[1] + ' '.repeat(parent[2].length + parent[3].length)
  if (columns(state, indent) <= own) return false
  const marker = /\d/.test(m[2]) ? `1${m[2].slice(-1)}` : m[2]
  dispatch(
    state.update({
      changes: {
        from: line.from,
        to: line.from + m[1].length + m[2].length,
        insert: indent + marker,
      },
      scrollIntoView: true,
      userEvent: 'input.indent',
    }),
  )
  return true
}

/** Shift+Tab on a nested list item moves it out to its parent's level. */
export const unnestListItem = ({ state, dispatch }: EditorView): boolean => {
  const at = currentItem(state)
  if (!at || !at.m[1].length) return false
  const { line, m } = at
  const own = columns(state, m[1])
  const parent = itemAbove(state, line, (indent) => indent < own)
  dispatch(
    state.update({
      changes: { from: line.from, to: line.from + m[1].length, insert: parent ? parent[1] : '' },
      scrollIntoView: true,
      userEvent: 'delete.dedent',
    }),
  )
  return true
}

/**
 * A key's command that writes into the note. In a read-only view (a shared note's source) it
 * does nothing and returns false: the text stays as the sender wrote it, and Tab moves on.
 */
export function unlessReadOnly<T extends { state: EditorState }>(run: (target: T) => boolean) {
  return (target: T): boolean => !target.state.readOnly && run(target)
}

/**
 * Which of the shortcuts on the digit keys a key press is, going by the key's place: German and
 * other layouts type "/" with Shift+7, which CodeMirror would read as Mod-/ (comment the line).
 * Away from a Mac, Ctrl+Alt is AltGr: where it types a character (German ² and }, French ~),
 * that's typing, not a heading.
 */
export function digitShortcut(e: KeyboardEvent, mac: boolean): MarkdownShortcut | undefined {
  const digit = /^Digit(\d)$/.exec(e.code)?.[1]
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (!digit || !mod || e.shiftKey === e.altKey) return undefined
  if (e.altKey && !mac && e.key !== digit) return undefined
  return MARKDOWN_SHORTCUTS.find((s) => s.key === `Mod-${e.shiftKey ? 'Shift' : 'Alt'}-${digit}`)
}

export const markdownKeys = [
  Prec.high(
    keymap.of([
      ...MARKDOWN_SHORTCUTS.map(({ key, run }) => ({
        key,
        run: unlessReadOnly(run),
        preventDefault: true,
      })),
      // Off a list item these return false, and Tab indents (or tidies a table) as usual.
      { key: 'Tab', run: unlessReadOnly(nestListItem), shift: unlessReadOnly(unnestListItem) },
    ]),
  ),
  // Ahead of the keymaps, which go by the character typed.
  Prec.high(
    EditorView.domEventHandlers({
      keydown(e, view) {
        const shortcut = digitShortcut(e, platform() === 'mac')
        if (!shortcut) return false
        unlessReadOnly(shortcut.run)(view)
        return true
      },
    }),
  ),
]
