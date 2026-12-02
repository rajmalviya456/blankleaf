import { historyField, undoDepth } from '@codemirror/commands'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { act, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ySyncFacet } from 'y-codemirror.next'
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { servePad } from '../../../tests/pad'
import { Editor } from '../editor/Editor'
import { editorRedo, editorRedoDepth, editorUndo, editorUndoDepth } from '../editor/undoCommands'
import { PAD_COLORS } from './colors'
import { createPadDoc, loadPadDoc, padText } from './doc'
import { LOAD_RETRY_MS, setPadCollabLoader } from './padCollab'
import { createPadCollab } from './padEditor'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((c) => c())
  setPadCollabLoader(null)
})

const newDoc = (content: string) =>
  createPadDoc({ content, title: '', language: 'auto', mode: 'plain' })

/** Two browsers' copies of one pad, each update passed straight to the other (origin null). */
function linkedDocs(content: string) {
  const a = newDoc(content)
  const b = loadPadDoc(Y.encodeStateAsUpdate(a))
  let relaying = false
  const relay = (from: Y.Doc, to: Y.Doc) =>
    from.on('update', (u: Uint8Array) => {
      if (relaying) return
      relaying = true
      try {
        Y.applyUpdate(to, u)
      } finally {
        relaying = false
      }
    })
  relay(a, b)
  relay(b, a)
  return { a, b }
}

function linkedAwareness(a: Y.Doc, b: Y.Doc) {
  const awA = new Awareness(a)
  const awB = new Awareness(b)
  const relay = (from: Awareness, to: Awareness) =>
    from.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        if (origin === 'relay') return
        const ids = [...added, ...updated, ...removed]
        applyAwarenessUpdate(to, encodeAwarenessUpdate(from, ids), 'relay')
      },
    )
  relay(awA, awB)
  relay(awB, awA)
  awA.setLocalStateField('user', { name: 'Ana', color: PAD_COLORS[0] })
  awB.setLocalStateField('user', { name: 'Ben', color: PAD_COLORS[3] })
  cleanups.push(() => {
    awA.destroy()
    awB.destroy()
  })
  return { awA, awB }
}

function editorOn(doc: Y.Doc, awareness: Awareness, extra: Extension = []): EditorView {
  const parent = document.body.appendChild(document.createElement('div'))
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: padText(doc).toString(),
      extensions: [padExtension(doc, awareness), extra],
    }),
  })
  cleanups.push(() => {
    view.destroy()
    parent.remove()
  })
  return view
}

/** Two editors on two linked copies of a pad, once their bindings are in (a microtask). */
async function twoEditors(content: string) {
  const { a, b } = linkedDocs(content)
  const { awA, awB } = linkedAwareness(a, b)
  const local = editorOn(a, awA)
  const remote = editorOn(b, awB)
  await Promise.resolve()
  return { a, b, awA, awB, local, remote }
}

const undoKey = (view: EditorView) =>
  runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }), 'editor')

/** The pad binding for one editor, let go of when the test ends (as the editor does). */
function padExtension(doc: Y.Doc, awareness: Awareness): Extension {
  const collab = createPadCollab(doc, awareness)
  cleanups.push(() => collab.destroy())
  return collab.extension
}

describe('createPadCollab', () => {
  it('typing in one editor appears in the other', async () => {
    const { local, remote, b } = await twoEditors('hello')
    local.dispatch({ changes: { from: 5, insert: ' world' }, userEvent: 'input.type' })
    expect(remote.state.doc.toString()).toBe('hello world')
    expect(padText(b).toString()).toBe('hello world')
  })

  it('a remote edit before the cursor keeps the local cursor on the same word', async () => {
    const { local, remote } = await twoEditors('hello world')
    local.dispatch({ selection: { anchor: 11 } })
    remote.dispatch({ changes: { from: 0, insert: 'big ' }, userEvent: 'input.type' })
    expect(local.state.doc.toString()).toBe('big hello world')
    const head = local.state.selection.main.head
    expect(local.state.sliceDoc(head - 5, head)).toBe('world')
  })

  it('undo removes only my own edits', async () => {
    const { local, remote, a, b } = await twoEditors('middle')
    local.dispatch({ changes: { from: 0, insert: 'mine ' }, userEvent: 'input.type' })
    remote.dispatch({ changes: { from: 11, insert: ' theirs' }, userEvent: 'input.type' })
    expect(local.state.doc.toString()).toBe('mine middle theirs')
    expect(undoKey(local)).toBe(true)
    expect(local.state.doc.toString()).toBe('middle theirs')
    expect(remote.state.doc.toString()).toBe('middle theirs')
    expect(padText(a).toString()).toBe(padText(b).toString())
    // Nothing of mine is left to undo: the other person's words stay.
    undoKey(local)
    expect(local.state.doc.toString()).toBe('middle theirs')
  })

  it('a remote line break written as \\r\\n keeps both sides on the same positions', async () => {
    const { local, remote, a } = await twoEditors('one')
    Y.transact(a, () => padText(a).insert(3, '\r\ntwo'))
    remote.dispatch({ changes: { from: remote.state.doc.length, insert: '!' } })
    expect(padText(a).toString()).toBe('one\r\ntwo!')
    expect(local.state.doc.length).toBe(padText(a).length)
  })

  it('remote cursor labels are hidden from screen readers', async () => {
    const { local, b, awB } = await twoEditors('hello world')
    placeCursor(b, awB, 2, 5)
    const caret = local.dom.querySelector('.cm-ySelectionCaret')
    expect(caret).not.toBeNull()
    expect(caret!.getAttribute('aria-hidden')).toBe('true')
    expect(caret!.textContent).toContain('Ben')
    // The selected words themselves stay readable.
    expect(local.dom.querySelector('.cm-ySelection')?.closest('[aria-hidden]')).toBeNull()
  })

  it('a remote cursor is drawn in its color, and a color outside the palette is not used', async () => {
    const { local, b, awB } = await twoEditors('hello world')
    placeCursor(b, awB, 2, 2)
    const caret = () => local.dom.querySelector<HTMLElement>('.cm-ySelectionCaret')!
    expect(caret().style.backgroundColor).toBe(rgb(PAD_COLORS[3]))
    awB.setLocalStateField('user', { name: 'Ben', color: 'red; background-image: url(x)' })
    expect(PAD_COLORS.map(rgb)).toContain(caret().style.backgroundColor)
    expect(caret().style.backgroundImage).toBe('')
  })

  it('a pad change that arrives before the editor shows the pad’s text is not lost', async () => {
    const doc = newDoc('the pad text')
    const aw = new Awareness(doc)
    cleanups.push(() => aw.destroy())
    const parent = document.body.appendChild(document.createElement('div'))
    // The editor still shows the note as it was (shorter than the pad's text); the binding goes
    // in, then the pad changes past the end of what the editor shows.
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: 'old', extensions: [padExtension(doc, aw)] }),
    })
    cleanups.push(() => view.destroy())
    expect(() => Y.transact(doc, () => padText(doc).insert(12, ', edited'))).not.toThrow()
    await Promise.resolve()
    expect(view.state.doc.toString()).toBe('the pad text, edited')
    expect(padText(doc).toString()).toBe('the pad text, edited')
    view.dispatch({ changes: { from: view.state.doc.length, insert: '!' } })
    expect(padText(doc).toString()).toBe('the pad text, edited!')
  })

  it('clears my cursor for the others when my last editor on the pad closes', async () => {
    const { a, awA, local } = await twoEditors('hello')
    const second = editorOn(a, awA)
    await Promise.resolve()
    placeCursor(a, awA, 1, 1)
    second.destroy()
    expect(awA.getLocalState()?.cursor).not.toBeNull()
    local.destroy()
    expect(awA.getLocalState()?.cursor).toBeNull()
    expect(awA.getLocalState()?.user).toMatchObject({ name: 'Ana' })
  })

  it('after Undo or Redo, the next editor update shows the new undo state (as the toolbar reads it)', async () => {
    const { a, b } = linkedDocs('middle')
    const { awA } = linkedAwareness(a, b)
    const seen: { undo: number; redo: number }[] = []
    const view = editorOn(
      a,
      awA,
      EditorView.updateListener.of((u) =>
        seen.push({ undo: editorUndoDepth(u.view), redo: editorRedoDepth(u.view) }),
      ),
    )
    await Promise.resolve()
    view.dispatch({ changes: { from: 0, insert: 'mine ' }, userEvent: 'input.type' })
    await Promise.resolve()
    expect(seen.at(-1)).toEqual({ undo: 1, redo: 0 })
    editorUndo(view)
    await Promise.resolve()
    expect(seen.at(-1)).toEqual({ undo: 0, redo: 1 })
    editorRedo(view)
    await Promise.resolve()
    expect(seen.at(-1)).toEqual({ undo: 1, redo: 0 })
  })

  it('an editor whose binding was let go takes no more edits, so none reach the old document', async () => {
    const doc = newDoc('shared')
    const aw = new Awareness(doc)
    cleanups.push(() => aw.destroy())
    const collab = createPadCollab(doc, aw)
    const parent = document.body.appendChild(document.createElement('div'))
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: 'shared', extensions: collab.extension }),
    })
    cleanups.push(() => view.destroy())
    await Promise.resolve()
    collab.destroy()
    view.dispatch({ changes: { from: 0, insert: 'late ' }, userEvent: 'input.type' })
    expect(view.state.doc.toString()).toBe('shared')
    expect(padText(doc).toString()).toBe('shared')
  })

  it('the toolbar’s undo and redo work on the pad’s undo', async () => {
    const { local, remote } = await twoEditors('middle')
    expect(editorUndoDepth(local)).toBe(0)
    local.dispatch({ changes: { from: 0, insert: 'mine ' }, userEvent: 'input.type' })
    remote.dispatch({ changes: { from: 11, insert: ' theirs' }, userEvent: 'input.type' })
    expect(editorUndoDepth(local)).toBe(1)
    expect(editorUndo(local)).toBe(true)
    expect(local.state.doc.toString()).toBe('middle theirs')
    expect([editorUndoDepth(local), editorRedoDepth(local)]).toEqual([0, 1])
    expect(editorUndo(local)).toBe(false)
    expect(editorRedo(local)).toBe(true)
    expect(local.state.doc.toString()).toBe('mine middle theirs')
    expect(editorRedoDepth(local)).toBe(0)
  })
})

/** What another browser's editor publishes when its cursor moves. */
function placeCursor(doc: Y.Doc, awareness: Awareness, anchor: number, head: number) {
  act(() =>
    awareness.setLocalStateField('cursor', {
      anchor: Y.createRelativePositionFromTypeIndex(padText(doc), anchor),
      head: Y.createRelativePositionFromTypeIndex(padText(doc), head),
    }),
  )
}

function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`
}

describe('a pad note in the editor', () => {
  function padNote(pad: NotePad, content = 'shared text') {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    store.getState().updateContent(id, content)
    store.setState((st) => ({ notes: { ...st.notes, [id]: { ...st.notes[id], pad } } }))
    return { store, id, s: () => store.getState() }
  }

  type Store = ReturnType<typeof padNote>['store']

  /** The pad feature, loaded, running `doc` for the note (see tests/pad). */
  function serve(store: Store, noteId: string, doc: Y.Doc | null) {
    const pad = servePad(store, noteId, doc)
    cleanups.push(pad.dispose)
    return { ...pad, stop: () => pad.swap(null) }
  }

  const mount = (id: string) => {
    const r = render(<Editor noteId={id} />)
    const view = EditorView.findFromDOM(r.container.querySelector('.cm-editor') as HTMLElement)!
    return { ...r, view }
  }

  const collabOn = (view: EditorView) =>
    waitFor(() => expect(view.state.field(historyField, false)).toBeUndefined())

  it('a closed pad note is read-only for a guest and editable for the owner', () => {
    const guest = padNote({ id: 'p1', role: 'guest', state: 'closed', endedAt: 1 })
    expect(mount(guest.id).view.state.readOnly).toBe(true)
    const left = padNote({ id: 'p2', role: 'guest', state: 'left', endedAt: 1 })
    expect(mount(left.id).view.state.readOnly).toBe(true)
    const owner = padNote({ id: 'p3', role: 'owner', state: 'closed', endedAt: 1 })
    expect(mount(owner.id).view.state.readOnly).toBe(false)
  })

  it('a read-only pad copy takes no edits from commands, but still shows changes from elsewhere', () => {
    const { id, s } = padNote({ id: 'p1', role: 'guest', state: 'closed', endedAt: 1 })
    const { view } = mount(id)
    act(() => view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.toggle' }))
    act(() => view.dispatch({ changes: { from: 0, insert: 'y' }, userEvent: 'undo' }))
    expect(view.state.doc.toString()).toBe('shared text')
    expect(s().notes[id].content).toBe('shared text')
    act(() => s().updateContent(id, 'shared text, synced'))
    expect(view.state.doc.toString()).toBe('shared text, synced')
  })

  it('a live pad note edits the pad, with the pad’s undo instead of the note’s history', async () => {
    const { store, id, s } = padNote({ id: 'p1', role: 'guest', state: 'live' })
    const doc = newDoc('shared text')
    serve(store, id, doc)
    const { view } = mount(id)
    await collabOn(view)
    expect(view.state.readOnly).toBe(false)
    act(() => view.dispatch({ changes: { from: 0, insert: 'our ' }, userEvent: 'input.type' }))
    expect(padText(doc).toString()).toBe('our shared text')
    expect(s().notes[id].content).toBe('our shared text')
    act(() => void Y.transact(doc, () => padText(doc).insert(15, '!')))
    expect(view.state.doc.toString()).toBe('our shared text!')
  })

  it('waits read-only until the pad is ready, then shows the pad’s text', async () => {
    const { store, id } = padNote({ id: 'p1', role: 'owner', state: 'live' }, 'older text')
    const doc = newDoc('newer text from the pad')
    const { view } = mount(id)
    expect(view.state.readOnly).toBe(true)
    serve(store, id, doc)
    await collabOn(view)
    await waitFor(() => expect(view.state.doc.toString()).toBe('newer text from the pad'))
    expect(view.state.readOnly).toBe(false)
    // Showing the pad's text wrote nothing back into the pad.
    expect(padText(doc).toString()).toBe('newer text from the pad')
  })

  it('a change made to the note outside the editor (a box ticked) goes into the pad once', async () => {
    const { store, id, s } = padNote({ id: 'p1', role: 'owner', state: 'live' }, '- [ ] milk')
    const doc = newDoc('- [ ] milk')
    serve(store, id, doc)
    const { view } = mount(id)
    await collabOn(view)
    let updates = 0
    doc.on('update', () => updates++)
    act(() => s().updateContent(id, '- [x] milk'))
    expect(padText(doc).toString()).toBe('- [x] milk')
    expect(view.state.doc.toString()).toBe('- [x] milk')
    expect(s().notes[id].content).toBe('- [x] milk')
    expect(updates).toBe(1)
  })

  it('only the pad writes a live pad’s text into the note', async () => {
    const { store, id, s } = padNote({ id: 'p1', role: 'owner', state: 'live' })
    const doc = newDoc('shared text')
    serve(store, id, doc)
    const { view } = mount(id)
    await collabOn(view)
    const spy = vi.spyOn(s(), 'updateContent')
    store.setState({ updateContent: spy })
    act(() => view.dispatch({ changes: { from: 0, insert: 'our ' }, userEvent: 'input.type' }))
    // Once, from the pad (noteMirror), not a second time from the editor.
    expect(spy).toHaveBeenCalledTimes(1)
    expect(s().notes[id].content).toBe('our shared text')
  })

  it('moves to the new document when the pad’s document is replaced', async () => {
    const { store, id, s } = padNote({ id: 'p1', role: 'owner', state: 'live' })
    const old = newDoc('shared text')
    const pad = serve(store, id, old)
    const { view } = mount(id)
    await collabOn(view)
    const next = loadPadDoc(Y.encodeStateAsUpdate(old))
    pad.swap(next)
    await waitFor(() => expect(view.state.facet(ySyncFacet)?.ytext).toBe(padText(next)))
    act(() => view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' }))
    expect(padText(next).toString()).toBe('xshared text')
    expect(padText(old).toString()).toBe('shared text')
    act(() => void Y.transact(next, () => padText(next).insert(padText(next).length, '!')))
    expect(view.state.doc.toString()).toBe('xshared text!')
    expect(s().notes[id].content).toBe('xshared text!')
    act(() => void undoKey(view))
    expect(padText(next).toString()).toBe('shared text!')
    expect(view.state.doc.toString()).toBe('shared text!')
  })

  it('binds once the pad starts running in this tab', async () => {
    const { store, id } = padNote({ id: 'p1', role: 'owner', state: 'live' })
    const pad = serve(store, id, null)
    const { view } = mount(id)
    await waitFor(() => expect(pad.loader).toHaveBeenCalled())
    expect(view.state.readOnly).toBe(true)
    pad.swap(newDoc('shared text'))
    await collabOn(view)
    expect(view.state.readOnly).toBe(false)
  })

  it('tries loading the pad editor again after a failed load', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    cleanups.push(() => vi.useRealTimers())
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanups.push(() => errors.mockRestore())
    const { store, id } = padNote({ id: 'p1', role: 'owner', state: 'live' })
    const pad = serve(store, id, newDoc('shared text'))
    const working = pad.loader.getMockImplementation()!
    pad.loader.mockImplementationOnce(() => Promise.reject(new Error('offline')))
    const { view } = mount(id)
    await act(async () => {})
    expect(pad.loader).toHaveBeenCalledTimes(1)
    expect(view.state.readOnly).toBe(true)
    pad.loader.mockImplementation(working)
    await act(async () => void (await vi.advanceTimersByTimeAsync(LOAD_RETRY_MS)))
    expect(pad.loader).toHaveBeenCalledTimes(2)
    expect(view.state.readOnly).toBe(false)
  })

  it('goes read-only again when the pad stops running in this tab', async () => {
    const { store, id } = padNote({ id: 'p1', role: 'owner', state: 'live' })
    const doc = newDoc('shared text')
    const pad = serve(store, id, doc)
    const { view } = mount(id)
    await collabOn(view)
    act(() => pad.stop())
    await waitFor(() => expect(view.state.readOnly).toBe(true))
  })

  it('does not bring back undo history from before the note was a pad', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    store.getState().updateContent(id, 'abc')
    const first = mount(id)
    act(() => first.view.dispatch({ changes: { from: 3, insert: 'def' } }))
    first.unmount()
    store.setState((st) => ({
      notes: {
        ...st.notes,
        [id]: { ...st.notes[id], pad: { id: 'p1', role: 'owner', state: 'live' } },
      },
    }))
    const { view } = mount(id)
    expect(undoDepth(view.state)).toBe(0)
  })
})
