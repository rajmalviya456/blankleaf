import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { indentOnInput, indentUnit } from '@codemirror/language'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { EditorState, type Extension } from '@codemirror/state'
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { useMemo } from 'react'
import { editorFontStack } from '../../domain/defaults'
import type { Settings } from '../../domain/types'
import { findInNote } from './findPanel'
import { newlineKeepingIndent } from './keepIndent'
import { lineDirection } from './textDirection'

interface Options {
  wrap: boolean
  /** Very large document: drop per-line decorations to stay responsive. */
  large?: boolean
  settings: Pick<
    Settings,
    | 'lineNumbers'
    | 'highlightActiveLine'
    | 'tabSize'
    | 'editorFontSize'
    | 'lineHeight'
    | 'editorFont'
  >
  /**
   * A live pad note's collaborative editing (features/pad/padEditor), passed in so this file
   * imports nothing of Yjs. Takes the place of CodeMirror's own undo history and its keys.
   */
  collab?: Extension | null
}

export function useEditorExtensions({
  wrap,
  settings,
  large = false,
  collab = null,
}: Options): Extension[] {
  const {
    lineNumbers: showNumbers,
    highlightActiveLine: activeLine,
    tabSize,
    editorFontSize,
    lineHeight,
    editorFont,
  } = settings
  return useMemo(() => {
    const ext: Extension[] = [
      collab ?? history(),
      drawSelection(),
      // drawSelection hides the browser's own caret, so text dragged over the note needs this
      // one to show where it will land.
      dropCursor(),
      findInNote,
      // Hebrew or Arabic lines from the right, English ones from the left.
      lineDirection,
      EditorState.allowMultipleSelections.of(true),
      EditorState.tabSize.of(tabSize),
      indentUnit.of(' '.repeat(tabSize)),
      // A typed `}` (or the language's other closers) moves back to its opening line's indent.
      indentOnInput(),
      // Escape arms "Tab leaves the note" (Keyboard shortcuts: Esc then Tab) even when it also
      // collapses a selection: CodeMirror only arms it for an Escape nothing else used.
      EditorView.domEventObservers({
        keydown: (e, view) => {
          if (e.key === 'Escape') view.setTabFocusMode(2000)
        },
      }),
      keymap.of([
        { key: 'Enter', run: newlineKeepingIndent },
        ...defaultKeymap,
        ...(collab ? [] : historyKeymap),
        ...searchKeymap,
        indentWithTab,
      ]),
      // A dropped file opens as a note of its own (DropZone, on the window): CodeMirror would
      // also paste its text in here. Dropped text (not files) still lands at the drop point.
      EditorView.domEventHandlers({ drop: (e) => !!e.dataTransfer?.files.length }),
      EditorView.contentAttributes.of({
        'aria-label': 'Note text',
        // Blankleaf checks spelling itself (features/spell): the browser's check lags behind the
        // editor's redraws, misses older words and flags code, so it stays off.
        spellcheck: 'false',
        autocorrect: 'off',
      }),
    ]
    if (showNumbers) ext.push(lineNumbers(), highlightActiveLineGutter())
    if (activeLine && !large) ext.push(highlightActiveLine())
    if (!large) ext.push(highlightSelectionMatches())
    if (wrap) ext.push(EditorView.lineWrapping)
    // Typography lives in a theme extension (not only CSS vars) so a change reconfigures
    // the view and CodeMirror re-measures line heights; otherwise the gutter drifts.
    ext.push(
      EditorView.theme({
        '.cm-scroller': {
          fontSize: `${editorFontSize}px`,
          lineHeight: String(lineHeight),
          fontFamily: editorFontStack(editorFont),
        },
      }),
    )
    return ext
  }, [
    wrap,
    showNumbers,
    activeLine,
    tabSize,
    large,
    editorFontSize,
    lineHeight,
    editorFont,
    collab,
  ])
}
