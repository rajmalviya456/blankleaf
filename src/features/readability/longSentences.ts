/**
 * Marks sentences over 25 words in the editor, worked out a moment after typing stops, with the
 * scoring the panel downloaded. A note too long to score gets no marks, and nothing is worked out.
 */
import { type Range } from '@codemirror/state'
import {
  Decoration,
  ViewPlugin,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view'
import { WORD_COUNT_LIMIT } from '../../lib/textStats'
import { scorer } from './scorer'

const mark = Decoration.mark({ class: 'np-long-sentence' })
const DELAY_MS = 300

export const longSentences = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    private timer: ReturnType<typeof setTimeout> | undefined
    private view: EditorView
    constructor(view: EditorView) {
      this.view = view
      this.decorations = this.compute()
    }
    update(u: ViewUpdate) {
      if (!u.docChanged) return
      clearTimeout(this.timer)
      if (u.state.doc.length > WORD_COUNT_LIMIT) {
        this.decorations = Decoration.none
        return
      }
      this.decorations = this.decorations.map(u.changes)
      this.timer = setTimeout(() => {
        this.decorations = this.compute()
        this.view.dispatch({})
      }, DELAY_MS)
    }
    compute(): DecorationSet {
      const score = scorer()
      if (!score || this.view.state.doc.length > WORD_COUNT_LIMIT) return Decoration.none
      const ranges: Range<Decoration>[] = score
        .readability(this.view.state.doc.toString())
        .longSentences.map((s) => mark.range(s.from, s.to))
      return Decoration.set(ranges, true)
    }
    destroy() {
      clearTimeout(this.timer)
    }
  },
  { decorations: (p) => p.decorations },
)
