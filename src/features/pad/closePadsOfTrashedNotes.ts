/**
 * A live pad note moved to Trash closes its pad when the Trash Undo window ends, unless it's back
 * by then; deleted for good (from Trash, by Empty Trash, or in another window), at once (spec
 * §6.4, §6.5). The owner stops the pad for everyone; a guest leaves it. Then nothing of a deleted
 * note's pad stays stored.
 *
 * Part of the start-up code: given `lazyPadHost` (padStore.ts), the pad code loads only once a
 * trashed or deleted note has a live pad to close.
 */
import type { StoreApi } from 'zustand'
import type { Note, NotePad } from '../../domain/types'
import type { AppStore } from '../../store/store'
import { TRASH_UNDO_MS, toastStore } from '../../ui/toast'
import { trashUndoKey } from '../sidebar/trashWithUndo'
import type { PadHost } from './padHost'

type Host = Pick<PadHost, 'stop' | 'leave' | 'forget'>

export function closePadsOfTrashedNotes(
  store: StoreApi<AppStore>,
  host: Host,
  now: () => number = Date.now,
): () => void {
  /** Trashed live pad notes, until their Undo window ends. */
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Past the window's time, with their Undo still showing (hovered, say): it ends as that goes. */
  const held = new Set<string>()
  let stopped = false

  /** Logged, not thrown: nobody is waiting on it. */
  const run = (what: string, f: () => Promise<void>) => {
    void Promise.resolve()
      .then(f)
      .catch((e: unknown) => console.error(`Blankleaf: couldn’t ${what}`, e))
  }
  const close = (pad: NotePad) =>
    pad.role === 'owner'
      ? run('stop a trashed note’s live pad', () => host.stop(pad.id))
      : run('leave a trashed note’s live pad', () => host.leave(pad.id))

  const undoShowing = (id: string) =>
    toastStore.getState().toasts.some((t) => t.key === trashUndoKey(id))

  const trashedLive = (n: Note | undefined): n is Note & { pad: NotePad } =>
    !!n && n.deletedAt !== null && n.pad?.state === 'live'

  const due = (id: string) => {
    timers.delete(id)
    held.delete(id)
    const note = store.getState().notes[id]
    if (stopped || !trashedLive(note)) return
    if (undoShowing(id)) held.add(id)
    else close(note.pad)
  }

  const cancel = (id: string) => {
    clearTimeout(timers.get(id))
    timers.delete(id)
    held.delete(id)
  }

  const look = (note: Note) => {
    if (!trashedLive(note)) {
      if (timers.has(note.id) || held.has(note.id)) cancel(note.id)
      return
    }
    if (timers.has(note.id) || held.has(note.id)) return
    const left = (note.deletedAt ?? 0) + TRASH_UNDO_MS - now()
    timers.set(
      note.id,
      setTimeout(() => due(note.id), Math.max(0, left)),
    )
  }

  /** Deleted for good: a live pad closes at once; what's stored of any pad of it goes. */
  const deleted = (note: Note) => {
    cancel(note.id)
    const pad = note.pad
    if (!pad || pad.state === 'left') return
    // Leaving drops everything stored of it; stopping keeps the close, dropped once it's out.
    if (pad.state === 'live' && pad.role === 'guest') return close(pad)
    run('close a deleted note’s pad', async () => {
      if (pad.state === 'live') await host.stop(pad.id)
      await host.forget(pad.id)
    })
  }

  for (const note of Object.values(store.getState().notes)) look(note)
  const offStore = store.subscribe((s, prev) => {
    if (s.notes === prev.notes) return
    for (const id in s.notes) if (s.notes[id] !== prev.notes[id]) look(s.notes[id])
    for (const id in prev.notes) if (!s.notes[id]) deleted(prev.notes[id])
  })
  const offToasts = toastStore.subscribe(() => {
    for (const id of [...held]) if (!undoShowing(id)) due(id)
  })
  return () => {
    stopped = true
    offStore()
    offToasts()
    for (const id of [...timers.keys()]) cancel(id)
    held.clear()
  }
}
