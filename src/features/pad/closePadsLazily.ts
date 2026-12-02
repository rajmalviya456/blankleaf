/**
 * Starts closing the pads of trashed or deleted notes (closePadsOfTrashedNotes.ts) once a note has
 * a pad: until then there's nothing to close, so its code isn't part of start-up (spec §7.6).
 */
import type { StoreApi } from 'zustand'
import type { Note } from '../../domain/types'
import type { AppStore } from '../../store/store'
import type { PadHost } from './padHost'

/** How long after a failed download it is tried again, doubling each time up to the most. */
export const CLOSE_PADS_RETRY_MS = 5000
export const CLOSE_PADS_RETRY_MAX_MS = 5 * 60_000

export function closePadsLazily(
  store: StoreApi<AppStore>,
  host: Pick<PadHost, 'stop' | 'leave' | 'dropDoc'>,
  load = () => import('./closePadsOfTrashedNotes'),
): void {
  /** Every pad note seen before closing starts: one gone by then was deleted meanwhile. */
  const seen: Record<string, Note> = {}
  let loading = false
  let retryMs = CLOSE_PADS_RETRY_MS
  const start = () => {
    loading = true
    load().then(
      (m) => {
        off()
        m.closePadsOfTrashedNotes(store, host, undefined, undefined, seen)
      },
      (e: unknown) => {
        console.error('Blankleaf: couldn’t load closing live pads', e)
        setTimeout(start, retryMs)
        retryMs = Math.min(retryMs * 2, CLOSE_PADS_RETRY_MAX_MS)
      },
    )
  }
  const off = store.subscribe((s, prev) => {
    if (s.notes === prev.notes) return
    for (const id in s.notes) {
      const n = s.notes[id]
      if (n !== prev.notes[id] && n.pad) seen[id] = n
    }
    if (!loading && Object.keys(seen).length) start()
  })
  const { notes } = store.getState()
  for (const id in notes) if (notes[id].pad) seen[id] = notes[id]
  if (Object.keys(seen).length) start()
}
