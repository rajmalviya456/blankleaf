import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../domain/defaults'
import { useEditorExtensions } from './useEditorExtensions'

let view: EditorView | undefined
afterEach(() => view?.destroy())

/** Presses `key` in the note, the way a keyboard would: returns whether the editor took it. */
function press(key: string, keyCode: number): boolean {
  const e = new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true })
  view!.contentDOM.dispatchEvent(e)
  return e.defaultPrevented
}

// Tab indents inside a note; Esc then Tab is the way out (Keyboard shortcuts). Escape also
// collapses a selection, and that mustn't use the key up so Tab indents the line after all.
it.each([
  ['with nothing selected', 3, 3],
  ['with text selected', 0, 5],
])('Esc then Tab leaves the note %s', (_, anchor, head) => {
  const { result } = renderHook(() =>
    useEditorExtensions({ wrap: false, settings: DEFAULT_SETTINGS }),
  )
  view = new EditorView({
    state: EditorState.create({
      doc: 'hello world',
      selection: { anchor, head },
      extensions: result.current,
    }),
    parent: document.body,
  })
  view.focus()
  press('Escape', 27)
  expect(press('Tab', 9), 'Tab taken by the editor').toBe(false)
  expect(view.state.doc.toString()).toBe('hello world')
})
