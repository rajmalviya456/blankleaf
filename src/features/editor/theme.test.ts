import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { calmEditorTheme } from './theme'

const views: EditorView[] = []
function editor() {
  const view = new EditorView({
    state: EditorState.create({ extensions: calmEditorTheme }),
    parent: document.body,
  })
  views.push(view)
  return view
}
afterEach(() => {
  views.splice(0).forEach((v) => v.destroy())
  delete document.documentElement.dataset.theme
})

// CodeMirror's own parts (tooltips, folded code, the compare view) draw light or dark by this.
describe('the editor theme', () => {
  it('tells CodeMirror the app is dark in the dark theme', () => {
    document.documentElement.dataset.theme = 'dark'
    expect(editor().state.facet(EditorView.darkTheme)).toBe(true)
  })

  it('follows the theme when it changes', async () => {
    document.documentElement.dataset.theme = 'light'
    const view = editor()
    expect(view.state.facet(EditorView.darkTheme)).toBe(false)
    document.documentElement.dataset.theme = 'dark'
    await waitFor(() => expect(view.state.facet(EditorView.darkTheme)).toBe(true))
    document.documentElement.dataset.theme = 'light'
    await waitFor(() => expect(view.state.facet(EditorView.darkTheme)).toBe(false))
  })
})
