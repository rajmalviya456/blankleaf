import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { historyField, undo, undoDepth } from '@codemirror/commands'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { language } from '@codemirror/language'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { whenParsed } from '../../../tests/editor'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { Editor } from './Editor'
import { editorRedo, editorRedoDepth, editorUndo, editorUndoDepth } from './undoCommands'

function setup(content = 'hello\nworld') {
  const store = initStore(createAppStore())
  const id = store.getState().newNote()
  store.getState().updateContent(id, content)
  const utils = render(<Editor noteId={id} />)
  const dom = utils.container.querySelector('.cm-editor') as HTMLElement
  const view = EditorView.findFromDOM(dom)!
  return { store, id, view, s: () => store.getState() }
}

describe('Editor', () => {
  it('shows the note content', () => {
    const { view } = setup('abc')
    expect(view.state.doc.toString()).toBe('abc')
  })

  it('typing calls updateContent with new text', () => {
    const { view, id, s } = setup('abc')
    act(() => view.dispatch({ changes: { from: 3, insert: 'def' } }))
    expect(s().notes[id].content).toBe('abcdef')
  })

  it('reports selection changes to the session view state', () => {
    const { view, id, s } = setup('hello\nworld')
    act(() => view.dispatch({ selection: { anchor: 2, head: 8 } }))
    expect(s().session.perTab[id]).toMatchObject({ anchor: 2, head: 8 })
  })

  it('restores the saved selection on mount', () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    store.getState().updateContent(id, 'hello\nworld')
    store.getState().setViewState(id, { anchor: 7, head: 9 })
    const { container } = render(<Editor noteId={id} />)
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    expect(view.state.selection.main.anchor).toBe(7)
    expect(view.state.selection.main.head).toBe(9)
  })

  it('clamps a saved selection that is past the end', () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    store.getState().updateContent(id, 'hi')
    store.getState().setViewState(id, { anchor: 50, head: 50 })
    const { container } = render(<Editor noteId={id} />)
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    expect(view.state.selection.main.head).toBe(2)
  })
})

describe('Editor and changes made elsewhere', () => {
  // A box ticked in the split preview, a version restored, another window's typing.
  it('a box ticked elsewhere leaves the cursor where it was', () => {
    const text = '# Shopping\n\n- [ ] Buy milk\n- [ ] Call Sam about the budget'
    const ticked = text.replace('- [ ]', '- [x]')
    const { view, id, s } = setup(text)
    act(() => view.dispatch({ selection: { anchor: 34 } }))
    act(() => s().updateContent(id, ticked))
    expect(view.state.doc.toString()).toBe(ticked)
    expect(view.state.selection.main.head).toBe(34)
  })

  it('text added above moves the cursor along with its words, and the session keeps up', () => {
    const { view, id, s } = setup('one\ntwo')
    act(() => view.dispatch({ selection: { anchor: 5 } }))
    act(() => s().updateContent(id, 'zero\none\ntwo'))
    expect(view.state.selection.main.head).toBe(10)
    // Back on this tab later, the cursor is still after the "t" of "two".
    expect(s().session.perTab[id]).toMatchObject({ anchor: 10, head: 10 })
  })

  it('a change made elsewhere isn’t saved again as typing, and typing after it still saves', () => {
    const { view, id, s } = setup('one')
    const save = vi.spyOn(s(), 'updateContent')
    act(() => s().updateContent(id, 'one two'))
    expect(save).toHaveBeenCalledTimes(1)
    act(() => view.dispatch({ changes: { from: 7, insert: '!' }, selection: { anchor: 8 } }))
    expect(s().notes[id].content).toBe('one two!')
  })
})

describe('Editor focus as notes switch', () => {
  function app(texts: string[]) {
    const store = initStore(createAppStore())
    const ids = texts.map((text) => store.getState().newNote({ content: text }))
    store.getState().setActive(ids[0])
    render(<App />)
    const tabs = () =>
      within(screen.getByRole('tablist', { name: 'Open notes' })).getAllByRole('tab')
    const note = () => document.querySelector('.cm-content') as HTMLElement
    return { store, ids, tabs, note }
  }

  it('arrowing along the tabs keeps focus on the tabs (WAI-ARIA tabs), not in the note', () => {
    const { store, ids, tabs } = app(['one', 'two', 'three'])
    const right = () =>
      act(() => void fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' }))
    act(() => tabs()[0].focus())
    right()
    right()
    expect(tabs()[2]).toHaveFocus()
    expect(store.getState().session.activeTabId).toBe(ids[2])
  })

  it('the note showing takes focus when the note before had it, or nothing did', () => {
    const { store, ids, note } = app(['one', 'two'])
    expect(note()).toHaveFocus()
    act(() => store.getState().nextTab(1))
    expect(store.getState().session.activeTabId).toBe(ids[1])
    expect(note()).toHaveTextContent('two')
    expect(note()).toHaveFocus()
  })

  it('a click on a tab, or on New note, puts the cursor in the note so typing goes there', async () => {
    const { store, tabs, note } = app(['one', 'two'])
    const user = userEvent.setup()
    await user.click(tabs()[1])
    expect(note()).toHaveTextContent('two')
    expect(note()).toHaveFocus()
    await user.click(screen.getAllByRole('button', { name: 'New note' })[0])
    await user.keyboard('hi')
    const s = store.getState()
    expect(s.notes[s.session.activeTabId!].content).toBe('hi')
  })

  it('opening the app with the Search panel showing still puts the cursor in the note', () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'one' })
    store.getState().setSidebar({ open: true, panel: 'search' })
    render(<App />)
    expect(document.querySelector('.cm-content')).toHaveFocus()
  })
})

describe('Editor focus as the view changes', () => {
  it('choosing Edit, Split or Preview in the status bar keeps focus on the switch', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: '# Hi', mode: 'markdown' })
    store.getState().setViewState(id, { previewMode: 'preview' })
    render(<App />)
    const user = userEvent.setup()
    const radio = (name: string) => screen.getByRole('radio', { name })
    const note = () => document.querySelector('.cm-content')
    // Back from the preview, the note's editor is drawn again: it leaves the focus be.
    await user.click(radio('Edit'))
    expect(note()).toBeInTheDocument()
    expect(radio('Edit')).toHaveFocus()
    await user.click(radio('Split'))
    expect(radio('Split')).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(store.getState().session.perTab[id]?.previewMode).toBe('preview')
    expect(radio('Preview')).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(note()).toBeInTheDocument()
    expect(radio('Split')).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(radio('Edit')).toHaveFocus()
    expect(note()).not.toHaveFocus()
  })
})

describe('opening a note at a search match', () => {
  it('shows the match, not the place the note was scrolled to before', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'match\n' + 'line\n'.repeat(200) })
    store.getState().setViewState(id, { anchor: 900, head: 900, scrollTop: 800 })
    store.getState().reveal(id, 0, 5)
    const { container } = render(<Editor noteId={id} />)
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    expect(view.state.selection.main).toMatchObject({ from: 0, to: 5 })
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))))
    expect(view.scrollDOM.scrollTop).not.toBe(800)
  })
})

describe('Editor formats', () => {
  it('applies syntax highlighting for the note format', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    store.getState().updateContent(id, 'def f():\n    return 1')
    store.getState().setLanguage(id, 'python')
    const { container } = render(<Editor noteId={id} />)
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    await vi.waitFor(() => expect(view.state.facet(language)?.name).toBe('python'))
  })

  it('auto-detects the format of an auto note and saves it', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    store.getState().updateContent(id, '{\n  "a": 1,\n  "b": [true]\n}')
    render(<Editor noteId={id} />)
    await vi.waitFor(() => expect(store.getState().notes[id].language).toBe('json'))
  })

  it('leaves plain prose on auto', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    store.getState().updateContent(id, 'Call Sam about the budget tomorrow.')
    render(<Editor noteId={id} />)
    await new Promise((r) => setTimeout(r, 50))
    expect(store.getState().notes[id].language).toBe('auto')
  })
})

describe('Editor typography', () => {
  it('reconfigures the editor when font settings change so line metrics are re-measured', () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    const { container } = render(<Editor noteId={id} />)
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    const before = view.state
    act(() => store.getState().updateSettings({ editorFontSize: 20 }))
    expect(view.state).not.toBe(before)
    expect(view.dom.querySelector('.cm-scroller')).toBeTruthy()
    const scroller = view.dom.querySelector('.cm-scroller') as HTMLElement
    expect(getComputedStyle(scroller).fontSize).toBe('20px')
  })

  it('labels only the typing area, not the wrapper (aria-label needs a role)', () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    const { container, getByRole } = render(<Editor noteId={id} />)
    expect(getByRole('textbox', { name: 'Note text' })).toBeInTheDocument()
    for (const el of container.querySelectorAll('[aria-label]'))
      expect(el.getAttribute('role'), `${el.className} has aria-label but no role`).not.toBeNull()
  })
})

describe('Editor on a phone', () => {
  it('uses the phone text size (16) even when the laptop size is 14', async () => {
    const { stubMedia } = await import('../../../tests/media')
    const media = stubMedia({ phone: true })
    try {
      const store = initStore(createAppStore())
      store.getState().updateSettings({ editorFontSize: 14 })
      const id = store.getState().newNote()
      const { container } = render(<Editor noteId={id} />)
      const scroller = container.querySelector('.cm-scroller') as HTMLElement
      expect(getComputedStyle(scroller).fontSize).toBe('16px')
    } finally {
      media.restore()
    }
  })

  it('a touch screen in the laptop layout (a tablet, a phone on its side) is 16px too, so iOS doesn’t zoom', async () => {
    const { stubMedia } = await import('../../../tests/media')
    const media = stubMedia({ phone: false, touch: true })
    try {
      const store = initStore(createAppStore())
      store.getState().updateSettings({ editorFontSize: 14 })
      const id = store.getState().newNote()
      const { container } = render(<Editor noteId={id} />)
      const scroller = container.querySelector('.cm-scroller') as HTMLElement
      expect(getComputedStyle(scroller).fontSize).toBe('16px')
    } finally {
      media.restore()
    }
  })

  it('a Markdown note whose format is still Auto edits as Markdown', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: '- milk', mode: 'markdown', language: 'auto' })
    const utils = render(<Editor noteId={id} />)
    const view = EditorView.findFromDOM(utils.container.querySelector('.cm-editor') as HTMLElement)!
    await whenParsed(view, 'markdown')
    act(() => view.dispatch({ selection: { anchor: view.state.doc.length } }))
    act(() => void runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor'))
    expect(view.state.doc.toString()).toBe('- milk\n- ')
  })

  it('a file dropped on the text opens as its own note (the app does that), not pasted in here', async () => {
    const { view, s, id } = setup('My note')
    const file = new File(['DROPPED'], 'd.txt', { type: 'text/plain' })
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [file], types: ['Files'], getData: () => '', dropEffect: 'copy' },
    })
    Object.defineProperty(drop, 'clientX', { value: 0 })
    Object.defineProperty(drop, 'clientY', { value: 0 })
    act(() => void view.contentDOM.querySelector('.cm-line')!.dispatchEvent(drop))
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(view.state.doc.toString()).toBe('My note')
    expect(s().notes[id].content).toBe('My note')
  })
})

describe('Editor drag and drop', () => {
  it('text dragged over the note shows where it will land', () => {
    const { view } = setup('Buy milk\nCall Sam')
    const over = new Event('dragover', { bubbles: true, cancelable: true })
    Object.defineProperty(over, 'dataTransfer', {
      value: { files: [], types: ['text/plain'], getData: () => '', dropEffect: 'move' },
    })
    Object.defineProperty(over, 'clientX', { value: 0 })
    Object.defineProperty(over, 'clientY', { value: 0 })
    act(() => void view.contentDOM.querySelector('.cm-line')!.dispatchEvent(over))
    expect(view.dom.querySelector('.cm-dropCursor')).not.toBeNull()
  })
})

describe('Editor and live pads', () => {
  it('a plain note keeps CodeMirror’s own undo history', () => {
    const { view, id, s } = setup('abc')
    expect(view.state.field(historyField, false)).toBeDefined()
    act(() => view.dispatch({ changes: { from: 3, insert: 'def' } }))
    expect(undoDepth(view.state)).toBe(1)
    act(() => void undo(view))
    expect(s().notes[id].content).toBe('abc')
    expect(view.state.readOnly).toBe(false)
  })

  it('the toolbar’s undo and redo use CodeMirror’s history on a plain note', () => {
    const { view, id, s } = setup('abc')
    expect(editorUndoDepth(view)).toBe(0)
    act(() => view.dispatch({ changes: { from: 3, insert: 'def' } }))
    expect(editorUndoDepth(view)).toBe(1)
    act(() => void editorUndo(view))
    expect(s().notes[id].content).toBe('abc')
    expect(editorRedoDepth(view)).toBe(1)
    act(() => void editorRedo(view))
    expect(s().notes[id].content).toBe('abcdef')
  })

  // The start-up bundle stays without Yjs (spec §7.6): the pad editor arrives with the pad chunk.
  it.each([
    'src/features/editor/Editor.tsx',
    'src/features/editor/useEditorExtensions.ts',
    'src/features/pad/padCollab.ts',
    'src/features/editor/undoCommands.ts',
  ])('%s imports nothing of the pad chunk', (file) => {
    const source = readFileSync(resolve(file), 'utf8')
    const statics = [...source.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+'([^']+)'/gm)].map(
      (m) => m[1],
    )
    expect(statics.length).toBeGreaterThan(0)
    const heavy = statics.filter((spec) =>
      /^(yjs|y-protocols|y-codemirror\.next|peerjs)(\/|$)|\/pad\/(?!padCollab$)/.test(spec),
    )
    expect(heavy).toEqual([])
  })
})
