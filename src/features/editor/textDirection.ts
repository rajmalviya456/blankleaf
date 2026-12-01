/**
 * Right-to-left writing (Arabic, Hebrew, Persian, Urdu): each line of a note, and each block of
 * its preview, runs in the direction of its own first letters, so a Hebrew line starts at the
 * right and its punctuation lands where it belongs, while an English line beside it doesn't move.
 */
import { RangeSetBuilder, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import type { Element, Root, RootContent } from 'hast'

const auto = Decoration.line({ attributes: { dir: 'auto' } })

function autoLines(view: EditorView): DecorationSet {
  const lines = new RangeSetBuilder<Decoration>()
  for (const { from, to } of view.visibleRanges) {
    for (let at = from; at <= to;) {
      const line = view.state.doc.lineAt(at)
      lines.add(line.from, line.from, auto)
      at = line.to + 1
    }
  }
  return lines.finish()
}

/** Each line in the direction of its own text; arrow keys and selections follow it. */
export const lineDirection: Extension = [
  EditorView.perLineTextDirection.of(true),
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = autoLines(view)
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.decorations = autoLines(u.view)
      }
    },
    { decorations: (p) => p.decorations },
  ),
]

/** Blocks of text that take their direction from what they say. */
const BLOCKS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'th',
  'td',
  'dt',
  'dd',
  'summary',
  'figcaption',
])

function direct(node: Root | Element) {
  for (const child of node.children as RootContent[]) {
    if (child.type !== 'element') continue
    // A direction the note's own HTML gives is kept.
    if (child.properties.dir === undefined) {
      if (BLOCKS.has(child.tagName)) child.properties.dir = 'auto'
      // Code reads left to right, whatever the text around it.
      else if (child.tagName === 'pre') child.properties.dir = 'ltr'
    }
    direct(child)
  }
}

/** The preview's blocks in the direction of their own text (rehype plugin). */
export function rehypeAutoDir() {
  return (tree: Root) => direct(tree)
}
