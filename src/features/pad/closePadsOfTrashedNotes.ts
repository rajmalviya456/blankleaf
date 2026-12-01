/**
 * A live pad note moved to Trash closes its pad when the Trash Undo window ends, unless it's back
 * by then; deleted for good (from Trash, by Empty Trash, or in another window), at once (spec
 * §6.4, §6.5). The owner stops the pad for everyone; a guest leaves it. A deleted note's ended pad
 * keeps its close, to answer with until it expires, but not its text.
 *
 * The Undo window is the Undo toast's: it stays while hovered or focused. The window that trashed
 * the note holds the Web Lock `trashUndoKey(id)` while its toast shows; the other windows (which
 * learn of the trash through sync, and have no toast) wait for that lock, then a moment for the
 * Undo to reach them, before closing. Without Web Locks they close when the 8 s are up.
 *
 * Not part of the start-up code: closePadsLazily.ts starts it once a note has a pad. Given
 * `lazyPadHost` (padStore.ts), the pad host loads only once a trashed or deleted note has a live
 * pad to close.
 */
import type { StoreApi } from 'zustand'
import type { Note, NotePad } from '../../domain/types'
import type { AppStore } from '../../store/store'
import { TRASH_UNDO_MS, toastStore } from '../../ui/toast'
import type { LockManagerLike } from '../share/host'
import { trashUndoKey } from '../sidebar/trashWithUndo'
import type { PadHost } from './padHost'

type Host = Pick<PadHost, 'stop' | 'leave' | 'dropDoc'>

/** After the trashing window lets go: time for its Undo, if any, to reach this window by sync. */
export const UNDO_SYNC_GRACE_MS = 1000

const browserLocks = (): LockManagerLike | null =>
  (typeof navigator !== 'undefined' && (navigator.locks as unknown as LockManagerLike)) || null

/** Where a trashed live pad note is in its Undo window. */
type Phase =
  | { t: 'timer' | 'grace'; timer: ReturnType<typeof setTimeout> }
  /** This window's Undo toast still shows. */
  | { t: 'held' }
  /** Waiting for the window whose Undo toast shows. */
  | { t: 'lock' }

export function closePadsOfTrashedNotes(
  store: StoreApi<AppStore>,
  host: Host,
  now: () => number = Date.now,
  locks: LockManagerLike | null = browserLocks(),
  /** The notes as they were before this started: those gone since count as deleted. */
  seen: Record<string, Note> = {},
): () => void {
  const phases = new Map<string, Phase>()
  /** This window's Undo toasts: let go of to end the lock. */
  const holding = new Map<string, () => void>()
  /** Stops and leaves under way, by pad: a delete during one doesn't ask again. */
  const inflight = new Map<string, Promise<void>>()
  let stopped = false

  /** Logged, not thrown: nobody is waiting on it. */
  const run = (what: string, f: () => Promise<void>) => {
    void Promise.resolve()
      .then(f)
      .catch((e: unknown) => console.error(`Blankleaf: couldn’t ${what}`, e))
  }
  const end = (pad: NotePad): Promise<void> => {
    let p = inflight.get(pad.id)
    if (!p) {
      p = (pad.role === 'owner' ? host.stop(pad.id) : host.leave(pad.id)).finally(() =>
        inflight.delete(pad.id),
      )
      inflight.set(pad.id, p)
    }
    return p
  }

  const undoShowing = (id: string) =>
    toastStore.getState().toasts.some((t) => t.key === trashUndoKey(id))

  const trashedLive = (n: Note | undefined): n is Note & { pad: NotePad } =>
    !!n && n.deletedAt !== null && n.pad?.state === 'live'

  const hold = (id: string) => {
    if (!locks || holding.has(id)) return
    let release = () => {}
    const showing = new Promise<void>((r) => (release = r))
    holding.set(id, release)
    void locks.request(trashUndoKey(id), { mode: 'exclusive' }, () => showing).catch(() => {})
  }
  const unhold = (id: string) => {
    holding.get(id)?.()
    holding.delete(id)
  }

  const cancel = (id: string) => {
    const p = phases.get(id)
    if (p && (p.t === 'timer' || p.t === 'grace')) clearTimeout(p.timer)
    phases.delete(id)
    unhold(id)
  }

  /**
   * The window's time is up (`othersFirst`: wait for another window's Undo first), its toast here
   * has gone, or the wait for another window is over.
   */
  const due = (id: string, othersFirst: boolean) => {
    phases.delete(id)
    const note = store.getState().notes[id]
    if (stopped || !trashedLive(note)) return
    if (undoShowing(id)) return void phases.set(id, { t: 'held' })
    if (othersFirst && locks) {
      const waiting: Phase = { t: 'lock' }
      phases.set(id, waiting)
      void locks
        .request(trashUndoKey(id), { mode: 'exclusive' }, async () => {})
        .catch(() => {})
        .then(() => {
          if (phases.get(id) !== waiting) return
          const timer = setTimeout(() => due(id, false), UNDO_SYNC_GRACE_MS)
          phases.set(id, { t: 'grace', timer })
        })
      return
    }
    run(`close a trashed note’s live pad`, () => end(note.pad))
  }

  const look = (note: Note) => {
    if (!trashedLive(note)) {
      if (phases.has(note.id)) cancel(note.id)
      return
    }
    if (phases.has(note.id)) return
    const left = (note.deletedAt ?? 0) + TRASH_UNDO_MS - now()
    const timer = setTimeout(() => due(note.id, true), Math.max(0, left))
    phases.set(note.id, { t: 'timer', timer })
  }

  const deleted = (note: Note) => {
    cancel(note.id)
    const pad = note.pad
    if (!pad || pad.state === 'left') return
    run('close a deleted note’s pad', async () => {
      // Leaving drops everything stored of it; a close is kept, without the text.
      if (pad.state === 'live') await end(pad)
      if (pad.role === 'owner' || pad.state === 'closed') await host.dropDoc(pad.id)
    })
  }

  const notes = store.getState().notes
  for (const id in seen) if (!notes[id]) deleted(seen[id])
  for (const note of Object.values(notes)) look(note)
  const offStore = store.subscribe((s, prev) => {
    if (s.notes === prev.notes) return
    for (const id in s.notes) {
      const n = s.notes[id]
      const p = prev.notes[id]
      // Typing changes a note on every key: only a pad or a trip to Trash matters here.
      if (n !== p && (!p || n.pad !== p.pad || n.deletedAt !== p.deletedAt)) look(n)
    }
    for (const id in prev.notes) if (!s.notes[id]) deleted(prev.notes[id])
  })
  const onToasts = () => {
    for (const id of phases.keys()) if (undoShowing(id)) hold(id)
    for (const id of [...holding.keys()]) if (!undoShowing(id)) unhold(id)
    for (const [id, p] of [...phases]) if (p.t === 'held' && !undoShowing(id)) due(id, false)
  }
  const offToasts = toastStore.subscribe(onToasts)
  // An Undo toast that showed before this started.
  onToasts()
  return () => {
    stopped = true
    offStore()
    offToasts()
    for (const id of [...phases.keys()]) cancel(id)
    for (const id of [...holding.keys()]) unhold(id)
  }
}
