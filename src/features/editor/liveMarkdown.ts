/**
 * "Formatted while you type" for Markdown notes. The note's text never changes: decorations
 * hide the Markdown marks (`**`, `#`, `>`, a link's address…) on every line except the ones
 * being edited, grow headings, draw bullets and rules, and turn `- [ ]` into a checkbox.
 * Only the lines on screen are decorated. Loaded lazily with the Markdown language.
 */
import { syntaxTree } from '@codemirror/language'
import { Prec, type EditorState, type Range, type Text } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view'
import { platform } from '../../lib/platform'

/** A link address safe to open from a click: web and mail only (never `javascript:`). */
export function safeLinkUrl(raw: string): string | null {
  try {
    const url = new URL(raw)
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-md-bullet'
    span.textContent = '•'
    return span
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-md-hr'
    span.setAttribute('aria-hidden', 'true')
    return span
  }
}

class CheckWidget extends WidgetType {
  readonly checked: boolean
  constructor(checked: boolean) {
    super()
    this.checked = checked
  }
  eq(other: CheckWidget) {
    return other.checked === this.checked
  }
  toDOM() {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'cm-md-check'
    box.checked = this.checked
    box.setAttribute('aria-label', this.checked ? 'Done' : 'Not done')
    return box
  }
  ignoreEvent() {
    // The plugin's mousedown handler toggles it.
    return false
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() })
const rule = Decoration.replace({ widget: new RuleWidget() })
const hide = Decoration.replace({})
const code = Decoration.mark({ class: 'cm-md-code' })

/** Lines that have a cursor or selection on them: their marks stay visible for editing. */
function activeLines(state: EditorState): Set<number> {
  const out = new Set<number>()
  for (const r of state.selection.ranges) {
    const first = state.doc.lineAt(r.from).number
    const last = state.doc.lineAt(r.to).number
    for (let n = first; n <= last; n++) out.add(n)
  }
  return out
}

const CODE_FENCE = /^[ \t]*(`{3,}|~{3,})/
/** `$$` (or more) with no other `$` after it opens a `$$` block; as many or more, alone, close it. */
const MATH_FENCE = /^[ \t]*(\${2,})(.*)/
/** One `>` of a quote, at the start of a line. */
const QUOTE = / {0,3}>[ \t]?/y
const TICKS = /`+/g

/** Where a line's text starts, past up to `max` quote marks, and how many it had. */
function pastQuotes(line: string, max: number): [number, number] {
  let at = 0
  let n = 0
  QUOTE.lastIndex = 0
  while (n < max && QUOTE.exec(line)) {
    at = QUOTE.lastIndex
    n++
  }
  return [at, n]
}

const runOf = (s: string, i: number, ch: string) => {
  let j = i
  while (s[j] === ch) j++
  return j - i
}

const formulaCache = new WeakMap<Text, number[]>()

/**
 * The note's formulas, as from/to pairs in order, a pair for each line: `$$…$$` in a paragraph,
 * and `$$` blocks. The Markdown grammar here has no math, so they're found the way the preview
 * finds them (where a single `$` is plain text, for prices). Once for each version of the text.
 */
function formulas(doc: Text): number[] {
  const cached = formulaCache.get(doc)
  if (cached) return cached
  const out: number[] = []
  let pos = 0
  let code: string | null = null // the open code block's fence
  let block = 0 // the open $$ block's fence length
  let depth = 0 // and how many quotes deep it is
  let open: number[] | null = null // a `$$` not closed yet in this paragraph: its lines so far
  let size = 0 // its number of `$`
  for (const line of doc.iterLines()) {
    const end = pos + line.length
    const [at, quotes] = pastQuotes(line, block ? depth : Infinity)
    const text = line.slice(at)
    const fence = MATH_FENCE.exec(text)
    const codeFence = CODE_FENCE.exec(text)
    if (code) {
      if (codeFence && codeFence[1][0] === code[0] && codeFence[1].length >= code.length)
        code = null
    } else if (block) {
      out.push(pos + at, end)
      if (fence && fence[1].length >= block && !fence[2].trim()) block = 0
    } else if (codeFence) {
      code = codeFence[1]
      open = null
    } else if (fence && !fence[2].includes('$')) {
      block = fence[1].length
      depth = quotes
      open = null
      out.push(pos + at, end)
    } else if (!text.trim()) {
      open = null
    } else {
      let from = pos + at
      for (let i = at; i < line.length; i++) {
        const ch = line[i]
        if (open) {
          // It ends at the same number of `$` (a backslash doesn't stop that, in math).
          if (ch !== '$') continue
          const n = runOf(line, i, '$')
          if (n === size) {
            out.push(...open, from, pos + i + n)
            open = null
          }
          i += n - 1
        } else if (ch === '\\') {
          i++
        } else if (ch === '`') {
          // Code, whose `$` are plain text: up to the same number of backticks.
          const n = runOf(line, i, '`')
          TICKS.lastIndex = i + n
          let close = TICKS.exec(line)
          while (close && close[0].length !== n) close = TICKS.exec(line)
          i = (close ? close.index + n : i + n) - 1
        } else if (ch === '$') {
          const n = runOf(line, i, '$')
          if (n >= 2) {
            open = []
            size = n
            from = pos + i
          }
          i += n - 1
        }
      }
      if (open) open.push(from, end)
    }
    pos = end + 1
  }
  formulaCache.set(doc, out)
  return out
}

/** What the plugin draws, and the task boxes in it. */
interface Built {
  decorations: DecorationSet
  /** Each box with the space after it: the cursor steps over them as one character. */
  boxes: DecorationSet
}

function build(view: EditorView): Built {
  const { state } = view
  const { doc } = state
  const active = activeLines(state)
  const isActive = (pos: number) => active.has(doc.lineAt(pos).number)
  const marks: Range<Decoration>[] = []
  const boxes: Range<Decoration>[] = []
  const lineClasses = new Map<number, Set<string>>()
  const addLine = (pos: number, cls: string) => {
    const from = doc.lineAt(pos).from
    const set = lineClasses.get(from) ?? new Set<string>()
    set.add(cls)
    lineClasses.set(from, set)
  }
  /** Hide `from..to`, plus one following space when `withSpace`, on lines not being edited. */
  const hideMark = (from: number, to: number, withSpace = false) => {
    if (isActive(from)) return
    if (withSpace && doc.sliceString(to, to + 1) === ' ') to++
    // A plugin may not hide a line break (a link's title can sit on the next line).
    to = Math.min(to, doc.lineAt(from).to)
    if (to > from) marks.push(hide.range(from, to))
  }
  const math = formulas(doc)
  /** Whether `from..to` is within a formula (on one line of it). */
  const inMath = (from: number, to: number) => {
    let lo = 0
    let hi = math.length / 2
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (math[mid * 2] <= from) lo = mid + 1
      else hi = mid
    }
    return lo > 0 && to <= math[lo * 2 - 1]
  }

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name
        if (name === 'FencedCode' || name === 'CodeBlock' || name === 'HTMLBlock') return false
        // A formula stays as typed: a `*` or `_` in it is math, not emphasis.
        if (inMath(node.from, node.to)) return false
        const heading = /^ATXHeading([1-6])$/.exec(name)
        if (heading) {
          addLine(node.from, `cm-md-h${heading[1]}`)
          return
        }
        switch (name) {
          case 'HeaderMark':
            if (node.node.parent?.name.startsWith('ATXHeading')) hideMark(node.from, node.to, true)
            return
          case 'EmphasisMark':
          case 'StrikethroughMark':
            hideMark(node.from, node.to)
            return
          case 'InlineCode':
            marks.push(code.range(node.from, node.to))
            return
          case 'CodeMark':
            if (node.node.parent?.name === 'InlineCode') hideMark(node.from, node.to)
            return
          case 'Blockquote':
            for (let p = node.from; p <= node.to;) {
              const line = doc.lineAt(p)
              addLine(line.from, 'cm-md-quote')
              p = line.to + 1
            }
            return
          case 'QuoteMark':
            hideMark(node.from, node.to, true)
            return
          case 'HorizontalRule':
            if (!isActive(node.from)) marks.push(rule.range(node.from, node.to))
            return
          case 'ListMark': {
            const item = node.node.parent
            if (item?.parent?.name !== 'BulletList') return
            const task = item.getChild('Task')
            if (task) hideMark(node.from, node.to, true)
            else if (!isActive(node.from)) marks.push(bullet.range(node.from, node.to))
            return
          }
          case 'TaskMarker': {
            const checked = /x/i.test(doc.sliceString(node.from, node.to))
            const box = Decoration.replace({ widget: new CheckWidget(checked) })
            marks.push(box.range(node.from, node.to))
            // The space after the box (Markdown needs one there) goes with it: deleting the box
            // leaves `- milk`, and the cursor past it lands where the task's text starts.
            const end = /[ \t]/.test(doc.sliceString(node.to, node.to + 1)) ? node.to + 1 : node.to
            boxes.push(box.range(node.from, end))
            if (checked) addLine(node.from, 'cm-md-done')
            return
          }
          case 'Link': {
            const url = node.node.getChild('URL')
            // `[text]` with no address (and `[[note links]]`) stays as typed.
            if (!url) return
            const linkMarks = node.node.getChildren('LinkMark')
            const open = linkMarks[0]
            const close = linkMarks[1]
            if (!open || !close) return
            const href = doc.sliceString(url.from, url.to)
            if (close.from > open.to)
              marks.push(
                Decoration.mark({
                  class: 'cm-md-link',
                  attributes: { 'data-href': href },
                }).range(open.to, close.from),
              )
            hideMark(open.from, open.to)
            hideMark(close.from, node.to)
            return false
          }
        }
      },
    })
  }
  for (const [from, classes] of lineClasses)
    marks.push(Decoration.line({ class: [...classes].join(' ') }).range(from))
  return { decorations: Decoration.set(marks, true), boxes: Decoration.set(boxes, true) }
}

/** Toggle the `[ ]` / `[x]` that starts at `pos`. */
function toggleTask(view: EditorView, pos: number): boolean {
  const marker = view.state.sliceDoc(pos, pos + 3)
  if (!/^\[[ xX]\]$/.test(marker)) return false
  view.dispatch({
    changes: { from: pos + 1, to: pos + 2, insert: marker[1] === ' ' ? 'x' : ' ' },
    userEvent: 'input.toggle',
  })
  return true
}

const plugin = ViewPlugin.fromClass(
  class {
    built: Built
    constructor(view: EditorView) {
      this.built = build(view)
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        syntaxTree(u.startState) !== syntaxTree(u.state)
      )
        this.built = build(u.view)
    }
  },
  {
    decorations: (p) => p.built.decorations,
    // Arrow keys and clicks step over a box instead of into the hidden `[ ]`, and Delete
    // before it takes the whole box.
    provide: (p) =>
      EditorView.atomicRanges.of((view) => view.plugin(p)?.built.boxes ?? Decoration.none),
    eventHandlers: {
      // The text decides the box's state (it redraws after the change): never let a click flip it.
      click(e) {
        if ((e.target as HTMLElement).classList?.contains('cm-md-check')) e.preventDefault()
        return false
      },
      mousedown(e, view) {
        const target = e.target as HTMLElement
        if (target instanceof HTMLInputElement && target.classList.contains('cm-md-check')) {
          // Only the main button ticks it: a right-click (Ctrl+click on a Mac) opens the menu.
          if (e.button !== 0 || (e.ctrlKey && platform() === 'mac')) return false
          e.preventDefault()
          return toggleTask(view, view.posAtDOM(target))
        }
        const link = target.closest<HTMLElement>('.cm-md-link')
        if (link && (e.metaKey || e.ctrlKey)) {
          const url = safeLinkUrl(link.dataset.href ?? '')
          if (!url) return false
          e.preventDefault()
          window.open(url, '_blank', 'noopener')
          return true
        }
        return false
      },
    },
  },
)

/**
 * Backspace just after a task box takes the box away and leaves a plain list item: `- [ ] milk`
 * becomes `- milk`. (Markdown's own Backspace there would take the whole `- [ ] `.)
 */
function deleteBox(view: EditorView): boolean {
  const { main, ranges } = view.state.selection
  const boxes = view.plugin(plugin)?.built.boxes
  if (!boxes || ranges.length > 1 || !main.empty) return false
  const at = main.head
  const hit: { from: number; to: number }[] = []
  boxes.between(at, at, (from, to) => {
    if (from < at && at <= to) hit.push({ from, to })
  })
  if (!hit.length) return false
  view.dispatch({
    changes: hit[0],
    selection: { anchor: hit[0].from },
    scrollIntoView: true,
    userEvent: 'delete.backward',
  })
  return true
}

const theme = EditorView.baseTheme({
  '.cm-md-h1, .cm-md-h2, .cm-md-h3, .cm-md-h4, .cm-md-h5, .cm-md-h6': { fontWeight: '650' },
  '.cm-md-h1': { fontSize: '1.6em', lineHeight: '1.3' },
  '.cm-md-h2': { fontSize: '1.35em', lineHeight: '1.35' },
  '.cm-md-h3': { fontSize: '1.17em' },
  '.cm-md-bullet': { color: 'var(--fg-muted)', padding: '0 0.15em' },
  '.cm-md-check': {
    margin: '0 0.1em 0 0',
    verticalAlign: '-0.1em',
    cursor: 'pointer',
    accentColor: 'var(--accent)',
  },
  '.cm-md-done': { color: 'var(--fg-faint)', textDecoration: 'line-through' },
  '.cm-md-quote': { borderLeft: '3px solid var(--border)', paddingLeft: '11px !important' },
  '.cm-md-code': {
    backgroundColor: 'var(--bg-sunken)',
    borderRadius: '3px',
    padding: '0 0.2em',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.92em',
  },
  '.cm-md-link': { color: 'var(--accent)', textDecoration: 'underline', cursor: 'text' },
  '.cm-md-hr': {
    display: 'inline-block',
    width: '100%',
    height: '0',
    borderTop: '1px solid var(--border)',
    verticalAlign: 'middle',
  },
})

export const liveMarkdown = [
  plugin,
  theme,
  // Ahead of the Markdown keys, whose Backspace runs first otherwise.
  Prec.highest(keymap.of([{ key: 'Backspace', run: deleteBox }])),
]
