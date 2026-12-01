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

  it('never writes the note text into the pad (the editor binding does)', () => {
    const { store, id, doc } = setup('pad text')
    store.getState().updateContent(id, 'typed elsewhere')
    expect(padText(doc).toString()).toBe('pad text')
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
})
