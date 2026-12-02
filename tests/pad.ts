import { act } from '@testing-library/react'
import { vi } from 'vitest'
import { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import type { StoreApi } from 'zustand'
import { mirrorPad } from '../src/features/pad/noteMirror'
import { setPadCollabLoader } from '../src/features/pad/padCollab'
import { padCollabSource } from '../src/features/pad/padEditor'
import type { AppStore } from '../src/store/store'

/**
 * The pad feature, loaded, running one pad in this tab: serves `doc` (or nothing yet, with null)
 * for the note, mirrored into the store as the pad runner does. `swap` puts another document in
 * its place (or none); `dispose` unregisters it all.
 */
export function servePad(store: StoreApi<AppStore>, noteId: string, doc: Y.Doc | null) {
  const subs = new Set<() => void>()
  let session: { doc: Y.Doc; awareness: Awareness; session: null } | null = null
  let stop = () => {}
  const run = (d: Y.Doc | null) => {
    stop()
    stop = () => {}
    session = null
    if (!d) return
    const awareness = new Awareness(d)
    const stopMirror = mirrorPad(d, store, noteId)
    stop = () => {
      stopMirror()
      awareness.destroy()
    }
    session = { doc: d, awareness, session: null }
  }
  run(doc)
  const host = {
    sessionFor: (id: string) => (id === noteId ? session : null),
    subscribe(cb: () => void) {
      subs.add(cb)
      return () => void subs.delete(cb)
    },
  }
  const loader = vi.fn(() => Promise.resolve(padCollabSource(host)))
  setPadCollabLoader(loader)
  return {
    loader,
    swap(d: Y.Doc | null) {
      run(d)
      act(() => subs.forEach((cb) => cb()))
    },
    dispose() {
      run(null)
      setPadCollabLoader(null)
    },
  }
}

/** Makes the note a pad with `pad`, as the pad host does. */
export function setNotePad(
  store: StoreApi<AppStore>,
  noteId: string,
  pad: AppStore['notes'][string]['pad'],
) {
  act(() =>
    store.setState((st) => ({ notes: { ...st.notes, [noteId]: { ...st.notes[noteId], pad } } })),
  )
}
