/**
 * How a comparison is drawn and read. A change shows by its shape as well as its colour: a "−"
 * beside lines taken out and a "+" beside lines put in, removed words struck through and added
 * ones underlined, all in colours that stand out (3:1) from the page in either theme, and still
 * marked in forced colours. Each side can be reached, read and scrolled from the keyboard, and
 * its "unchanged lines" bars are buttons.
 */
import { getChunks, type Chunk, type DiffConfig } from '@codemirror/merge'
import { RangeSet, RangeSetBuilder, type EditorState, type Extension } from '@codemirror/state'
import {
  BlockType,
  EditorView,
  gutter,
  GutterMarker,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'

/**
 * How hard the diff looks. The library's default gives up once the text between the first and
 * last edit passes about 16,000 characters a side, and marks all of it as one change. This keeps
 * looking for up to 300ms (a 1 MB note with 50 edits takes about 200ms) before settling for a
 * rougher answer.
 */
export const diffConfig: DiffConfig = { scanLimit: 1e9, timeout: 300 }

// In place of the library's own marks (a 3px bar and a see-through underline, below 3:1 and gone
// in forced colours), in the app's colours. Its rules come first and are no more specific.
const theme = EditorView.theme({
  // The note's editor theme hides the outline; keyboard focus on a side must still show.
  '&:has(.cm-content:focus-visible)': {
    outline: '2px solid var(--accent)',
    outlineOffset: '-2px',
  },
  // A "−" or "+" beside each changed line, and a bar.
  '& .cm-changeGutter': { width: '1.25em', paddingLeft: '0' },
  '&.cm-merge-a .cm-gutter .cm-changedLineGutter, & .cm-gutter .cm-deletedLineGutter': {
    background: 'none',
    color: 'var(--danger)',
    borderInlineStart: '2px solid var(--danger)',
    textAlign: 'center',
  },
  '&.cm-merge-b .cm-gutter .cm-changedLineGutter': {
    background: 'none',
    color: 'var(--ok)',
    borderInlineStart: '2px solid var(--ok)',
    textAlign: 'center',
  },
  // Removed words struck through, added ones underlined.
  '&.cm-merge-a .cm-line .cm-changedText, & .cm-deletedChunk .cm-deletedLine .cm-deletedText': {
    background: 'none',
    textDecorationLine: 'line-through',
    textDecorationColor: 'var(--danger)',
    textDecorationThickness: '2px',
  },
  '&.cm-merge-b .cm-line .cm-changedText': {
    background: 'none',
    textDecorationLine: 'underline',
    textDecorationColor: 'var(--ok)',
    textDecorationThickness: '2px',
    textUnderlineOffset: '3px',
  },
  // Removed lines shown in place start where the lines around them do, so a struck-out word sits
  // above the one that replaced it.
  '& .cm-deletedChunk': { padding: '0 18px 0 14px' },
  // Forced colours drop every fill and tint. The lines through and under words take the
  // highlight colour, and a block of removed lines gets an edge. (No `&` in here: the library
  // that writes these rules can't put it inside a media query.)
  '@media (forced-colors: active)': {
    '.cm-content .cm-line .cm-changedText, .cm-deletedChunk .cm-deletedLine .cm-deletedText': {
      textDecorationColor: 'Highlight',
    },
    '.cm-deletedChunk:not(:empty)': { outline: '1px solid CanvasText', outlineOffset: '-1px' },
  },
})

/** A "−" or "+" in the gutter. */
class Sign extends GutterMarker {
  readonly sign: string
  constructor(sign: string, elementClass: string) {
    super()
    this.sign = sign
    this.elementClass = elementClass
  }
  toDOM() {
    return document.createTextNode(this.sign)
  }
}

/**
 * Beside each changed line of the earlier text and of the text now, and beside each block of
 * lines taken out that the combined view shows in place.
 */
const takenOut = new Sign('−', 'cm-changedLineGutter')
const putIn = new Sign('+', 'cm-changedLineGutter')
const takenOutHere = new Sign('−', 'cm-deletedLineGutter')

/** This side's changed lines, and where the combined view shows the lines taken out. */
const changedLines = ViewPlugin.fromClass(
  class {
    chunks: readonly Chunk[] | undefined
    signs: RangeSet<GutterMarker> = RangeSet.empty
    takenOutAt = new Set<number>()
    constructor(view: EditorView) {
      this.read(view.state)
    }
    update(update: ViewUpdate) {
      if (getChunks(update.state)?.chunks !== this.chunks) this.read(update.state)
    }
    read(state: EditorState) {
      const found = getChunks(state)
      const earlier = found?.side === 'a'
      const marks = new RangeSetBuilder<GutterMarker>()
      this.chunks = found?.chunks
      this.takenOutAt = new Set()
      for (const chunk of found?.chunks ?? []) {
        const [from, to] = earlier ? [chunk.fromA, chunk.toA] : [chunk.fromB, chunk.toB]
        // Each of its lines: `to` is one past the last, and can be past the end of the text.
        const end = Math.min(to, state.doc.length + 1)
        for (let pos = from; pos < end; pos = state.doc.lineAt(pos).to + 1)
          marks.add(pos, pos, earlier ? takenOut : putIn)
        if (chunk.fromA < chunk.toA) this.takenOutAt.add(chunk.fromB)
      }
      this.signs = marks.finish()
    }
  },
)

const signGutter = (combined: boolean) =>
  gutter({
    class: 'cm-changeGutter',
    markers: (view) => view.plugin(changedLines)?.signs ?? RangeSet.empty,
    // The combined view shows lines taken out as a block above the ones that replaced them.
    widgetMarker: (view, _widget, block) =>
      combined &&
      block.type === BlockType.WidgetBefore &&
      view.plugin(changedLines)?.takenOutAt.has(block.from)
        ? takenOutHere
        : null,
  })

/**
 * The "12 unchanged lines" bars as buttons: Tab reaches them, and Enter or Space shows the lines
 * (the library's bars only take a click). The bar goes once they show, so focus goes to that
 * side's text instead of nowhere.
 */
const unchangedBars = ViewPlugin.define((view) => {
  const asButtons = () => {
    // The library gives the bars a button role itself (since @codemirror/merge 6.13), so a bar
    // without a tab stop is the one still to do.
    for (const bar of view.contentDOM.querySelectorAll<HTMLElement>(
      '.cm-collapsedLines:not([tabindex])',
    )) {
      bar.setAttribute('role', 'button')
      bar.tabIndex = 0
      bar.setAttribute('aria-label', `Show ${bar.textContent}`)
      bar.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        bar.click()
      })
      bar.addEventListener('click', () => view.focus())
    }
  }
  // The first bars are drawn just after this; more as they scroll into view.
  view.requestMeasure({ read: () => null, write: asButtons })
  return { docViewUpdate: asButtons }
})

/**
 * One side of a comparison (or the combined view): named for screen readers, and focusable though
 * not editable, so it can be reached and scrolled from the keyboard.
 */
export function compareSide(name: string, combined = false): Extension {
  return [
    EditorView.contentAttributes.of({ 'aria-label': name, tabindex: '0' }),
    theme,
    changedLines,
    signGutter(combined),
    unchangedBars,
  ]
}
