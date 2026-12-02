import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { createAppStore } from '../../store/store'
import { createPadDoc, padMeta, padText } from './doc'
import { mirrorPad } from './noteMirror'

const stops: (() => void)[] = []
afterEach(() => stops.splice(0).forEach((f) => f()))

function setup(content = 'hello') {
  const store = createAppStore()
  const id = store.getState().newNote({ content, title: 'T' })
  const doc = createPadDoc({ content, title: 'T', language: 'auto', mode: 'plain' })
  stops.push(mirrorPad(doc, store, id))
  const note = () => store.getState().notes[id]
  return { store, id, doc, note }
}

describe('mirrorPad', () => {
  it('copies the pad text into the note on every change', () => {
    const { doc, note } = setup('hello')
    padText(doc).insert(5, ' world')
    expect(note().content).toBe('hello world')
    padText(doc).delete(0, 6)
    expect(note().content).toBe('world')
  })

  it('copies title, language and mode from the pad', () => {
    const { doc, note } = setup()
    doc.transact(() => {
      padMeta(doc).set('title', 'Renamed')
      padMeta(doc).set('language', 'python')
    })
    expect(note().title).toBe('Renamed')
    expect(note().language).toBe('python')
    padMeta(doc).set('language', 'markdown')
    padMeta(doc).set('mode', 'markdown')
    expect(note().mode).toBe('markdown')
    padMeta(doc).set('title', '')
    expect(note().title).toBeNull()
  })

  it('starts by making the note match the pad', () => {
    const store = createAppStore()
    const id = store.getState().newNote({ content: 'stale', title: 'Old' })
    const doc = createPadDoc({ content: 'fresh', title: 'New', language: 'json', mode: 'plain' })
    stops.push(mirrorPad(doc, store, id))
    const n = store.getState().notes[id]
    expect([n.content, n.title, n.language]).toEqual(['fresh', 'New', 'json'])
  })

  it('sends title, language and mode changed in the app to the pad', () => {
    const { store, id, doc } = setup()
    store.getState().renameNote(id, 'From UI')
    expect(padMeta(doc).get('title')).toBe('From UI')
    store.getState().setLanguage(id, 'markdown')
    expect(padMeta(doc).get('language')).toBe('markdown')
    expect(padMeta(doc).get('mode')).toBe('markdown')
    store.getState().setNoteMode(id, 'plain')
    expect(padMeta(doc).get('mode')).toBe('plain')
  })

  it('sends text changed outside the pad (a box ticked, a version restored) to the pad', () => {
    const { store, id, doc } = setup('- [ ] milk\n- [ ] eggs')
    const peer = new Y.Doc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc))
    const sent: Uint8Array[] = []
    doc.on('update', (u: Uint8Array) => sent.push(u))
    store.getState().updateContent(id, '- [ ] milk\n- [x] eggs')
    expect(padText(doc).toString()).toBe('- [ ] milk\n- [x] eggs')
    // Just the part that changed, once: no echo back from the note.
    expect(sent).toHaveLength(1)
    sent.forEach((u) => Y.applyUpdate(peer, u))
    expect(padText(peer).toString()).toBe('- [ ] milk\n- [x] eggs')
  })

  it('keeps the rest of the pad text where it was (a minimal edit)', () => {
    const { store, id, doc } = setup('hello world')
    const pos = Y.createRelativePositionFromTypeIndex(padText(doc), 8) // in "world"
    store.getState().updateContent(id, 'hello big world')
    const abs = Y.createAbsolutePositionFromRelativePosition(pos, doc)!
    expect(abs.index).toBe(12)
  })

  it('does not send the pad its own text back', () => {
    const { doc, note } = setup('a')
    let updates = 0
    doc.on('update', () => updates++)
    padText(doc).insert(1, 'b')
    expect(note().content).toBe('ab')
    expect(updates).toBe(1)
  })

  it('a note reloaded from storage (new rev) takes the pad back, not the other way', () => {
    const { store, doc, note } = setup('current')
    padMeta(doc).set('title', 'Newest')
    // Another window's older save arrives: older text and title, a higher rev.
    store.getState().applyRemoteNote({ ...note(), content: 'older', title: 'Older', rev: 5 })
    expect(padMeta(doc).get('title')).toBe('Newest')
    expect(note().content).toBe('current')
    expect(note().title).toBe('Newest')
    expect(note().rev).toBe(5)
  })

  it('stops mirroring once stopped', () => {
    const store = createAppStore()
    const id = store.getState().newNote({ content: 'a' })
    const doc = new Y.Doc()
    const stop = mirrorPad(doc, store, id)
    padText(doc).insert(0, 'b')
    stop()
    padText(doc).insert(0, 'zzz')
    expect(store.getState().notes[id].content).toBe('b')
  })

  it('a locked copy taking the note’s place (an import) never empties the pad', () => {
    const { store, id, doc, note } = setup('shared text')
    const n = note()
    store.getState().importNotes([
      {
        ...n,
        content: '',
        locked: { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id },
        updatedAt: n.updatedAt + 1,
      },
    ])
    expect(padText(doc).toString()).toBe('shared text')
  })
})
