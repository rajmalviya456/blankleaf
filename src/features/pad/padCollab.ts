/**
 * How the editor gets a live pad note's collaborative editing (spec §7.1, §7.6) without the
 * start-up bundle importing Yjs: the pad feature registers a loader here, and the editor asks it
 * only for a note that is a live pad. Nothing heavy is imported by this file.
 *
 * Wiring (padStore.ts): `setPadCollabLoader(async () => padCollabSource(await loadPadHost()))`,
 * with `padCollabSource` from padEditor.ts, imported dynamically.
 *
 * It doesn't read the app store either (callers pass the note's pad): kept free of it, the
 * start-up code splits into fewer files (spec §7.6).
 */
import type { Extension } from '@codemirror/state'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { NotePad } from '../../domain/types'

/** Why a guest's copy of an ended pad can't be changed, wherever that is said. */
export const PAD_COPY_READ_ONLY = 'This pad copy is read-only.'

/** One editor's binding to one pad document. */
export interface PadCollab {
  /** Replaces the editor's own history: Yjs sync, remote cursors and an undo of one's own edits. */
  extension: Extension
  /** False once the note's pad stopped running in this tab, or runs on another document. */
  current(): boolean
  /**
   * Lets go of the document (its undo manager), and from then on refuses edits in the editor still
   * showing it, until the editor is drawn without it.
   */
  destroy(): void
}

export interface PadCollabSource {
  /** A binding for the note's pad, or null while it isn't running in this tab. */
  open(noteId: string): PadCollab | null
  /**
   * Whether the note's pad runs in this tab: then its text in the store goes to the pad too
   * (noteMirror), so changes made outside the editor reach everyone.
   */
  running(noteId: string): boolean
  /** Called when pads start, stop or change. */
  subscribe(cb: () => void): () => void
}

type Loader = () => Promise<PadCollabSource>

let loader: Loader | null = null
let loading: Promise<PadCollabSource> | null = null
/** The pad feature as last loaded, for checks outside React (a toast's Undo). */
let loaded: PadCollabSource | null = null
let version = 0
const subs = new Set<() => void>()

/** Set (or clear, with null) how the pad feature is loaded. Editors showing pad notes retry. */
export function setPadCollabLoader(next: Loader | null): void {
  loader = next
  loading = null
  loaded = null
  version++
  subs.forEach((cb) => cb())
}

function load(): Promise<PadCollabSource> | null {
  if (!loader) return null
  if (!loading) {
    const started = loader()
    loading = started
    started.then(
      (source) => {
        if (loading === started) loaded = source
      },
      // A failed load (offline, say) is tried again by the next editor that asks.
      () => {
        if (loading === started) loading = null
      },
    )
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

/** How long after a failed load of the pad feature it is tried again. */
export const LOAD_RETRY_MS = 5000

/**
 * The pad feature, once loaded, for a note that is a live pad; null until then and otherwise.
 * One for every note, so it doesn't depend on which; the binding (usePadCollab) does.
 */
function usePadSource(live: boolean): PadCollabSource | null {
  const loaderVersion = useSyncExternalStore(subscribe, getVersion)
  const [loaded, setLoaded] = useState<{ source: PadCollabSource; version: number } | null>(null)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (!live) return
    const loading = load()
    if (!loading) return
    let alive = true
    let retry: ReturnType<typeof setTimeout> | undefined
    loading.then(
      (source) => alive && setLoaded({ source, version: loaderVersion }),
      (e: unknown) => {
        console.error('Blankleaf: couldn’t load the live pad', e)
        if (alive) retry = setTimeout(() => setReload((r) => r + 1), LOAD_RETRY_MS)
      },
    )
    return () => {
      alive = false
      clearTimeout(retry)
    }
  }, [live, loaderVersion, reload])
  return live && loaded?.version === loaderVersion ? loaded.source : null
}

const noSubscription = () => () => {}

function allowsEdits(
  pad: NotePad | undefined,
  source: PadCollabSource | null,
  noteId: string,
): boolean {
  if (!pad) return true
  if (pad.state === 'live') return !!source && source.running(noteId)
  return pad.role === 'owner'
}

/** `usePadAllowsEdits` at this moment, outside React. `pad` is the note's pad now. */
export function padAllowsEditsNow(noteId: string, pad: NotePad | undefined): boolean {
  return allowsEdits(pad, loaded, noteId)
}

/**
 * Whether the note's text may be changed outside its editor (a box ticked in the preview, a
 * version restored). Not a guest's copy of a closed or left pad, which is read-only; and a live
 * pad only while it runs in this tab, so the change reaches the pad rather than only this note.
 * `pad` is the note's pad, as the store has it.
 */
export function usePadAllowsEdits(noteId: string | null, pad: NotePad | undefined): boolean {
  const live = pad?.state === 'live'
  const source = usePadSource(live)
  const running = useSyncExternalStore(
    source ? source.subscribe : noSubscription,
    () => !!source && !!noteId && source.running(noteId),
  )
  return live ? running : allowsEdits(pad, null, noteId ?? '')
}

interface Bound {
  noteId: string
  extension: Extension
}

/**
 * The collaborative editing extension for a live pad note, once the pad feature has loaded and
 * the pad runs in this tab; null until then, and always for a note that isn't a live pad.
 *
 * A binding is never swapped for another in one step: CodeMirror keeps the binding's plugins
 * across a reconfigure, still reading the old document. The old one goes first (refusing edits
 * at once), the editor is drawn without it, and only then does the new one go in.
 */
export function usePadCollab(noteId: string, live: boolean): Extension | null {
  const source = usePadSource(live)
  const [bound, setBound] = useState<Bound | null>(null)
  // Bumped to try binding again: the host changed.
  const [attempt, setAttempt] = useState(0)
  const collab = useRef<PadCollab | null>(null)

  // Watch the host: a binding whose pad stopped or changed document goes; one is tried again.
  // Everything is let go when the note, the pad feature or its being live changes.
  useEffect(() => {
    if (!source) return
    const unsubscribe = source.subscribe(() => {
      const c = collab.current
      if (c && !c.current()) {
        c.destroy()
        collab.current = null
        setBound(null)
      } else if (!c) setAttempt((a) => a + 1)
    })
    return () => {
      unsubscribe()
      collab.current?.destroy()
      collab.current = null
      setBound(null)
    }
  }, [source, noteId])

  // Bind, once the editor is drawn without a binding.
  useEffect(() => {
    if (!source || bound || collab.current) return
    const c = source.open(noteId)
    if (!c) return
    collab.current = c
    // On purpose after a committed render: that render took the previous binding out (above).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBound({ noteId, extension: c.extension })
  }, [source, bound, attempt, noteId])

  return source && bound?.noteId === noteId ? bound.extension : null
}
