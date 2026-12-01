/**
 * How the editor gets a live pad note's collaborative editing (spec §7.1, §7.6) without the
 * start-up bundle importing Yjs: the pad feature registers a loader here, and the editor asks it
 * only for a note that is a live pad. Nothing heavy is imported by this file.
 *
 * Wiring (padStore.ts): `setPadCollabLoader(async () => padCollabSource(await loadPadHost()))`,
 * with `padCollabSource` from padEditor.ts, imported dynamically.
 */
import type { Extension } from '@codemirror/state'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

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

/** How long after a failed load of the pad editor it is tried again. */
export const LOAD_RETRY_MS = 5000

interface Bound {
  noteId: string
  extension: Extension
}

/**
 * The collaborative editing extension for a live pad note, once the pad feature has loaded and
 * the pad runs in this tab; null until then, and always for a note that isn't a live pad.
 *
 * A binding is never swapped for another in one step: CodeMirror keeps the binding's plugins
 * across a reconfigure, still reading the old document. The old one goes first, the editor is
 * drawn without it, and only then does the new one go in.
 */
export function usePadCollab(noteId: string, live: boolean): Extension | null {
  const loaderVersion = useSyncExternalStore(subscribe, getVersion)
  const [source, setSource] = useState<PadCollabSource | null>(null)
  const [bound, setBound] = useState<Bound | null>(null)
  // Bumped to try binding again (the host changed) or loading again (it failed).
  const [attempt, setAttempt] = useState(0)
  const [reload, setReload] = useState(0)
  const collab = useRef<PadCollab | null>(null)

  // Load the pad feature, and let go of everything when the note stops being a live pad.
  useEffect(() => {
    if (!live) return
    const loading = load()
    if (!loading) return
    let alive = true
    let retry: ReturnType<typeof setTimeout> | undefined
    loading.then(
      (s) => alive && setSource(() => s),
      (e: unknown) => {
        console.error('Blankleaf: couldn’t load the live pad editor', e)
        if (alive) retry = setTimeout(() => setReload((r) => r + 1), LOAD_RETRY_MS)
      },
    )
    return () => {
      alive = false
      clearTimeout(retry)
      collab.current?.destroy()
      collab.current = null
      setSource(null)
      setBound(null)
    }
  }, [live, loaderVersion, reload])

  // Watch the host: a binding whose pad stopped or changed document goes; one is tried again.
  useEffect(() => {
    if (!source) return
    return source.subscribe(() => {
      const c = collab.current
      if (c && !c.current()) {
        c.destroy()
        collab.current = null
        setBound(null)
      } else if (!c) setAttempt((a) => a + 1)
    })
  }, [source])

  // Bind, once the editor is drawn without a binding.
  useEffect(() => {
    if (!live || !source || bound || collab.current) return
    const c = source.open(noteId)
    if (!c) return
    collab.current = c
    // On purpose after a committed render: that render took the previous binding out (above).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBound({ noteId, extension: c.extension })
  }, [live, source, bound, attempt, noteId])

  return live && bound?.noteId === noteId ? bound.extension : null
}
