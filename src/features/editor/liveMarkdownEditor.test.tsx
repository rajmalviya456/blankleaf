import { act, render, waitFor } from '@testing-library/react'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { createAppStore, initStore } from '../../store/store'
import { Editor } from './Editor'

function setup(language: 'markdown' | 'plaintext', live: boolean | 'default' = true) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  if (live !== 'default') s().updateSettings({ liveMarkdown: live })
  const id = s().newNote()
  s().updateContent(id, '**bold** text\n\nend')
  s().setLanguage(id, language)
  s().setViewState(id, { anchor: 18, head: 18 })
  const utils = render(<Editor noteId={id} />)
  const view = EditorView.findFromDOM(utils.container.querySelector('.cm-editor') as HTMLElement)!
  const first = () => view.contentDOM.querySelector('.cm-line')?.textContent
  return { s, view, first }
}

describe('Editor: formatted while you type', () => {
  it('Markdown notes hide the marks once loaded', async () => {
    const { first } = setup('markdown')
    await waitFor(() => expect(first()).toBe('bold text'))
  })

  it('is off until turned on', async () => {
    const { first, view } = setup('markdown', 'default')
    await waitFor(() => expect(view.contentDOM.querySelector('.cm-line')).not.toBeNull())
    await new Promise((r) => setTimeout(r, 50))
    expect(first()).toBe('**bold** text')
  })

  it('the setting turns it off', async () => {
    const { first, s, view } = setup('markdown', false)
    await waitFor(() => expect(view.contentDOM.querySelector('.cm-line')).not.toBeNull())
    await new Promise((r) => setTimeout(r, 50))
    expect(first()).toBe('**bold** text')
    act(() => s().updateSettings({ liveMarkdown: true }))
    await waitFor(() => expect(first()).toBe('bold text'))
  })

  it('plain notes are never decorated', async () => {
    const { first } = setup('plaintext')
    await new Promise((r) => setTimeout(r, 50))
    expect(first()).toBe('**bold** text')
  })
})

/** A Markdown note with Live Markdown on, once its task boxes are drawn. */
async function taskNote(content: string) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  s().updateSettings({ liveMarkdown: true })
  const id = s().newNote()
  s().updateContent(id, content)
  s().setLanguage(id, 'markdown')
  const utils = render(<Editor noteId={id} />)
  const view = EditorView.findFromDOM(utils.container.querySelector('.cm-editor') as HTMLElement)!
  await waitFor(() => expect(view.contentDOM.querySelector('.cm-md-check')).not.toBeNull())
  return view
}

/** Press a key the way CodeMirror sees it, through every keymap the note has. */
const key = (v: EditorView, name: string) =>
  act(() => void runScopeHandlers(v, new KeyboardEvent('keydown', { key: name }), 'editor'))

describe('Editor: task boxes', () => {
  it('Backspace just after a box, or Delete just before it, leaves a plain bullet', async () => {
    const v = await taskNote('- [ ] milk\n\nend')
    act(() => v.dispatch({ selection: { anchor: 2 } }))
    key(v, 'ArrowRight')
    key(v, 'Backspace')
    expect(v.state.doc.line(1).text).toBe('- milk')

    act(() => v.dispatch({ changes: { from: 0, to: 6, insert: '- [x] milk' } }))
    await waitFor(() => expect(v.contentDOM.querySelector('.cm-md-check')).not.toBeNull())
    act(() => v.dispatch({ selection: { anchor: 2 } }))
    key(v, 'Delete')
    expect(v.state.doc.line(1).text).toBe('- milk')
  })
})
