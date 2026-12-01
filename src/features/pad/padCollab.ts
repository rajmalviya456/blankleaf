/**
 * How the editor gets a live pad note's collaborative editing (spec §7.1, §7.6) without the
 * start-up bundle importing Yjs: the pad feature registers a loader here, and the editor asks it
 * only for a note that is a live pad. Nothing heavy is imported by this file.
 *
 * Wiring (padStore.ts): `setPadCollabLoader(async () => padCollabSource(await loadPadHost()))`,
 * with `padCollabSource` from padEditor.ts, imported dynamically.
 */
import type { Extension } from '@codemirror/state'
import { useEffect, useState, useSyncExternalStore } from 'react'

/** One editor's binding to one pad document. */
export interface PadCollab {
  /** Replaces the editor's own history: Yjs sync, remote cursors and an undo of one's own edits. */
  extension: Extension
  /** False once the note's pad stopped running in this tab, or runs on another document. */
  current(): boolean
  /** Lets go of the document (its undo manager). */
  destroy(): void
}

export interface PadCollabSource {
  /** A binding for the note's pad, or null while it isn't running in this tab. */
  open(noteId: string): PadCollab | null
  /** Called when pads start, stop or change. */
  subscribe(cb: () => void): () => void
}

type Loader = () => Promise<PadCollabSource>

let loader: Loader | null = null
let loading: Promise<PadCollabSource> | null = null
let version = 0
const subs = new Set<() => void>()

/** Set (or clear, with null) how the pad feature is loaded. Editors showing pad notes retry. */
export function setPadCollabLoader(next: Loader | null): void {
  loader = next
  loading = null
  version++
  subs.forEach((cb) => cb())
}

function load(): Promise<PadCollabSource> | null {
  if (!loader) return null
  if (!loading) {
    const started = loader()
    loading = started
    // A failed load (offline, say) is tried again by the next editor that asks.
    started.catch(() => {
      if (loading === started) loading = null
    })
  }
  return loading
}

const subscribe = (cb: () => void) => {
  subs.add(cb)
  return () => {
    subs.delete(cb)
  }
}
const getVersion = () => version

/**
 * The collaborative editing extension for a live pad note, once the pad feature has loaded and
 * the pad runs in this tab; null until then, and always for a note that isn't a live pad.
 */
export function usePadCollab(noteId: string, live: boolean): Extension | null {
  const loaderVersion = useSyncExternalStore(subscribe, getVersion)
  const [bound, setBound] = useState<{ noteId: string; extension: Extension } | null>(null)

  useEffect(() => {
    if (!live) return
    const loading = load()
    if (!loading) return
    let alive = true
    let collab: PadCollab | null = null
    let unsubscribe = () => {}
    const drop = () => {
      collab?.destroy()
      collab = null
      setBound(null)
    }
    loading.then(
      (source) => {
        if (!alive) return
        const check = () => {
          if (collab && !collab.current()) drop()
          if (collab) return
          collab = source.open(noteId)
          if (collab) setBound({ noteId, extension: collab.extension })
        }
        unsubscribe = source.subscribe(check)
        check()
      },
      (e: unknown) => console.error('Blankleaf: couldn’t load the live pad editor', e),
    )
    return () => {
      alive = false
      unsubscribe()
      drop()
    }
  }, [noteId, live, loaderVersion])

  return live && bound?.noteId === noteId ? bound.extension : null
}
