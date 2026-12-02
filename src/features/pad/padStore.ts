/**
 * Live pad UI state (which dialog is open) and the running pad host, like shareStore.ts. Part of
 * the start-up code (menus and the toolbar import it), so it stays light: the host, Yjs and
 * PeerJS load only when a pad is started, joined or opened (spec §7.6).
 */
import { createStore, type StoreApi } from 'zustand'
import type { BlankleafDB } from '../../db/db'
import type { Note } from '../../domain/types'
import type { Persistence } from '../../store/persistence'
import type { AppStore } from '../../store/store'
import { setPadCollabLoader } from './padCollab'
import type { PadHost } from './padHost'

/** What a note's pad action is: start one, stop the owner's, or leave a guest's. */
export type PadDialogMode = 'start' | 'stop' | 'leave'

interface PadUiState {
  /** The note whose pad dialog is open, and for what. */
  dialog: { noteId: string; mode: PadDialogMode } | null
  /**
   * A pad is starting, stopping or being left from the dialog. It can't close meanwhile: the
   * password of a pad being started is shown only once it has started, and never again.
   */
  busy: boolean
  open(noteId: string, mode: PadDialogMode): void
  /** Does nothing while busy. */
  close(): void
  setBusy(busy: boolean): void
}

export const padStore = createStore<PadUiState>()((set, get) => ({
  dialog: null,
  busy: false,
  // Busy, the dialog keeps the note and the work it's doing.
  open: (noteId, mode) => {
    if (!get().busy) set({ dialog: { noteId, mode } })
  },
  close: () => {
    if (!get().busy) set({ dialog: null })
  },
  setBusy: (busy) => set({ busy }),
}))

/**
 * The pad action a note offers, or null: a plain note (or the owner's ended pad) can start one,
 * the owner's live pad can stop, a guest's live pad can be left. A locked note can't become a
 * pad, and a guest's ended copy has nothing left to do.
 */
export function padActionFor(note: Pick<Note, 'pad' | 'locked'> | undefined): PadDialogMode | null {
  if (!note || note.locked) return null
  const pad = note.pad
  if (pad?.role === 'guest') return pad.state === 'live' ? 'leave' : null
  return pad?.state === 'live' ? 'stop' : 'start'
}

/** Menu and button names for each action. */
export const PAD_ACTION_LABELS: Record<PadDialogMode, string> = {
  start: 'Start live pad…',
  stop: 'Stop live pad…',
  leave: 'Leave pad…',
}

let host: PadHost | null = null
let loading: Promise<PadHost> | null = null
const hostSubs = new Set<() => void>()

/** The running pad host (tests set one directly). */
export function setPadHost(h: PadHost | null): void {
  host = h
  if (!h) loading = null
  hostSubs.forEach((cb) => cb())
}

/** The pad host once it has loaded and taken in this browser's stored pads; null until then. */
export function getPadHost(): PadHost | null {
  return host
}

/** Called when the pad host is set (it loads later than the components that show it). */
export function subscribePadHost(cb: () => void): () => void {
  hostSubs.add(cb)
  return () => {
    hostSubs.delete(cb)
  }
}

export interface PadDeps {
  db: BlankleafDB
  store: StoreApi<AppStore>
  persistence: Persistence
  appUrl: string
}

let deps: PadDeps | null = null

/**
 * What the pad host is made from, given once at start-up (null without browser storage). Live
 * pad notes are then edited through their pad, loading it on first need.
 */
export function configurePads(d: PadDeps | null): void {
  deps = d
  setPadCollabLoader(
    d
      ? async () => {
          const [h, { padCollabSource }] = await Promise.all([loadPadHost(), import('./padEditor')])
          return padCollabSource(h)
        }
      : null,
  )
}

/**
 * The pad host, loaded and made the first time it's asked for. It serves this browser's stored
 * pads (and has its remembered name) before it resolves.
 */
export function loadPadHost(): Promise<PadHost> {
  if (loading) return loading
  if (host) return Promise.resolve(host)
  const d = deps
  if (!d)
    return Promise.reject(
      new Error('Live pads need browser storage, which isn’t available in this window.'),
    )
  const started = (async () => {
    const [{ createPadHost }, { pickPadTransport }] = await Promise.all([
      import('./padHost'),
      import('./pickPadTransport'),
    ])
    const h = createPadHost({ ...d, transport: pickPadTransport() })
    try {
      await h.resume()
    } catch (e) {
      console.error('Blankleaf: couldn’t resume live pads', e)
    }
    setPadHost(h)
    return h
  })()
  loading = started
  // A failed download (offline, say) is tried again the next time.
  started.catch(() => {
    if (loading === started) loading = null
  })
  return started
}

/**
 * After start-up: the pad host loads, and serves this browser's pads, only if one is live or has
 * a close to keep answering with (spec §7.6). Otherwise it loads once a pad is started, joined
 * or opened. Only the count of stored pads is read here; deciding needs the pads code.
 */
export async function resumePads(): Promise<void> {
  const db = deps?.db
  if (!db || !(await db.pads.count())) return
  const { listPads, tombstoneExpired } = await import('./padsRepo')
  const t = Date.now()
  const rows = await listPads(db)
  if (rows.some((r) => r.state === 'live' || (r.close && !tombstoneExpired(r, t))))
    await loadPadHost()
}

/**
 * Stop, leave and dropDoc for start-up code (closing the pads of trashed notes): stop and leave
 * load the pad host; dropDoc only touches storage, so it loads padsRepo alone.
 */
export const lazyPadHost: Pick<PadHost, 'stop' | 'leave' | 'dropDoc'> = {
  stop: (padId) => loadPadHost().then((h) => h.stop(padId)),
  leave: (padId) => loadPadHost().then((h) => h.leave(padId)),
  dropDoc: async (padId) => {
    if (host) return host.dropDoc(padId)
    const db = deps?.db
    if (db) await import('./padsRepo').then((m) => m.dropEndedPadDoc(db, padId))
  },
}
