/**
 * Undo and Redo for whichever undo a note's editor has: CodeMirror's own history, or a live pad's
 * undo of one's own edits (features/pad/padEditor registers it through `editorUndoFacet`). For the
 * toolbar and anything else outside the editor's keymap. Imports nothing of the pad chunk.
 */
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { type EditorState, Facet } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

/** An undo that replaces CodeMirror's history in an editor. */
export interface EditorUndo {
  undo(): boolean
  redo(): boolean
  undoDepth(): number
  redoDepth(): number
}

export const editorUndoFacet = Facet.define<EditorUndo, EditorUndo | null>({
  combine: (values) => values[values.length - 1] ?? null,
})

const own = (state: EditorState) => state.facet(editorUndoFacet)

/** Undo the last change. True if something was undone. */
export function editorUndo(view: EditorView): boolean {
  const u = own(view.state)
  return u ? u.undo() : undo(view)
}

/** Redo the last undone change. True if something was redone. */
export function editorRedo(view: EditorView): boolean {
  const u = own(view.state)
  return u ? u.redo() : redo(view)
}

/** How many changes Undo can take back. */
export function editorUndoDepth(view: { state: EditorState }): number {
  const u = own(view.state)
  return u ? u.undoDepth() : undoDepth(view.state)
}

/** How many changes Redo can bring back. */
export function editorRedoDepth(view: { state: EditorState }): number {
  const u = own(view.state)
  return u ? u.redoDepth() : redoDepth(view.state)
}
