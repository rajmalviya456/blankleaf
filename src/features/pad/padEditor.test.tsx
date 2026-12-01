import { historyField, undoDepth } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { act, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { Editor } from '../editor/Editor'
import { PAD_COLORS } from './colors'
import { createPadDoc, loadPadDoc, padText } from './doc'
import { setPadCollabLoader } from './padCollab'
import { padCollabSource, padExtension } from './padEditor'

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

function editorOn(doc: Y.Doc, awareness: Awareness): EditorView {
  const parent = document.body.appendChild(document.createElement('div'))
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: padText(doc).toString(),
      extensions: [padExtension(doc, awareness)],
    }),
  })
  cleanups.push(() => {
    view.destroy()
    parent.remove()
  })
  return view
}

function twoEditors(content: string) {
  const { a, b } = linkedDocs(content)
  const { awA, awB } = linkedAwareness(a, b)
  return { a, b, awA, awB, local: editorOn(a, awA), remote: editorOn(b, awB) }
}

const undoKey = (view: EditorView) =>
  runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }), 'editor')

describe('padExtension', () => {
  it('typing in one editor appears in the other', () => {
    const { local, remote, b } = twoEditors('hello')
    local.dispatch({ changes: { from: 5, insert: ' world' }, userEvent: 'input.type' })
    expect(remote.state.doc.toString()).toBe('hello world')
    expect(padText(b).toString()).toBe('hello world')
  })

  it('a remote edit before the cursor keeps the local cursor on the same word', () => {
    const { local, remote } = twoEditors('hello world')
    local.dispatch({ selection: { anchor: 11 } })
    remote.dispatch({ changes: { from: 0, insert: 'big ' }, userEvent: 'input.type' })
    expect(local.state.doc.toString()).toBe('big hello world')
    const head = local.state.selection.main.head
    expect(local.state.sliceDoc(head - 5, head)).toBe('world')
  })

  it('undo removes only my own edits', () => {
    const { local, remote, a, b } = twoEditors('middle')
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

  it('a remote line break written as \\r\\n keeps both sides on the same positions', () => {
    const { local, remote, a } = twoEditors('one')
    Y.transact(a, () => padText(a).insert(3, '\r\ntwo'))
    remote.dispatch({ changes: { from: remote.state.doc.length, insert: '!' } })
    expect(padText(a).toString()).toBe('one\r\ntwo!')
    expect(local.state.doc.length).toBe(padText(a).length)
  })

  it('remote cursor labels are hidden from screen readers', () => {
    const { local, b, awB } = twoEditors('hello world')
    placeCursor(b, awB, 2, 5)
    const caret = local.dom.querySelector('.cm-ySelectionCaret')
    expect(caret).not.toBeNull()
    expect(caret!.getAttribute('aria-hidden')).toBe('true')
    expect(caret!.textContent).toContain('Ben')
    // The selected words themselves stay readable.
    expect(local.dom.querySelector('.cm-ySelection')?.closest('[aria-hidden]')).toBeNull()
  })

  it('a remote cursor is drawn in its color, and a color outside the palette is not used', () => {
    const { local, b, awB } = twoEditors('hello world')
    placeCursor(b, awB, 2, 2)
    const caret = () => local.dom.querySelector<HTMLElement>('.cm-ySelectionCaret')!
    expect(caret().style.backgroundColor).toBe(rgb(PAD_COLORS[3]))
    awB.setLocalStateField('user', { name: 'Ben', color: 'red; background-image: url(x)' })
    expect(PAD_COLORS.map(rgb)).toContain(caret().style.backgroundColor)
    expect(caret().style.backgroundImage).toBe('')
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

  /** The pad feature, loaded: serves `doc` for the note. */
  function serve(noteId: string, doc: Y.Doc) {
    const awareness = new Awareness(doc)
    cleanups.push(() => awareness.destroy())
    const subs = new Set<() => void>()
    let session: { doc: Y.Doc; awareness: Awareness; session: null } | null = {
      doc,
      awareness,
      session: null,
    }
    const host = {
      sessionFor: (id: string) => (id === noteId ? session : null),
      subscribe(cb: () => void) {
        subs.add(cb)
        return () => subs.delete(cb)
      },
    }
    setPadCollabLoader(() => Promise.resolve(padCollabSource(host)))
    return {
      stop() {
        session = null
        subs.forEach((cb) => cb())
      },
    }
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

  it('a live pad note edits the pad, with the pad’s undo instead of the note’s history', async () => {
    const { id, s } = padNote({ id: 'p1', role: 'guest', state: 'live' })
    const doc = newDoc('shared text')
    serve(id, doc)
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
    const { id } = padNote({ id: 'p1', role: 'owner', state: 'live' }, 'older text')
    const doc = newDoc('newer text from the pad')
    const { view } = mount(id)
    expect(view.state.readOnly).toBe(true)
    serve(id, doc)
    await collabOn(view)
    await waitFor(() => expect(view.state.doc.toString()).toBe('newer text from the pad'))
    expect(view.state.readOnly).toBe(false)
    // Showing the pad's text wrote nothing back into the pad.
    expect(padText(doc).toString()).toBe('newer text from the pad')
  })

  it('a change made to the note outside the editor does not go into the pad', async () => {
    const { id, s } = padNote({ id: 'p1', role: 'owner', state: 'live' })
    const doc = newDoc('shared text')
    serve(id, doc)
    const { view } = mount(id)
    await collabOn(view)
    act(() => s().updateContent(id, 'something else'))
    expect(view.state.doc.toString()).toBe('shared text')
    expect(padText(doc).toString()).toBe('shared text')
  })

  it('goes read-only again when the pad stops running in this tab', async () => {
    const { id } = padNote({ id: 'p1', role: 'owner', state: 'live' })
    const doc = newDoc('shared text')
    const pad = serve(id, doc)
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
