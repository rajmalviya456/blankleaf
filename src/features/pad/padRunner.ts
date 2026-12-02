/**
 * One pad in one tab (spec §7.3, §7.5). Every tab of the browser that has the pad keeps its own
 * Yjs doc, mirrored into its note, and shares it with the other tabs over the tab relay. One tab
 * at a time holds the pad's Web Lock: only that one runs the session on the network, saves the
 * pad's Yjs state and saves the note. The others wait for the lock and take over when it frees.
 *
 * What changes the pad for good (Stop, Leave) runs in the holder: another tab asks it over the
 * relay, or does it itself if it takes over first. A closed pad goes on as a tombstone: the holder
 * keeps answering with the close until the tombstone ends, then the pad's row is deleted.
 */
import type { StoreApi } from 'zustand'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { BlankleafDB, PadRow } from '../../db/db'
import type { Note, NotePad } from '../../domain/types'
import type { Persistence } from '../../store/persistence'
import type { AppStore } from '../../store/store'
import type { LockManagerLike } from '../share/host'
import type { ShareTransport } from '../share/transport'
import type { SyncChannel } from '../sync/sync'
import { fromB64url, toB64url } from '../share/b64'
import { colorFor } from './colors'
import { restorePadSecrets, signClose, type CloseMsg } from './crypto'
import { loadPadDoc, padText } from './doc'
import type { PadLinkParts } from './link'
import { mirrorPad } from './noteMirror'
import {
  deletePad,
  dropEndedPadDoc,
  getPad,
  TOMBSTONE_MS,
  tombstoneExpired,
  updatePad,
} from './padsRepo'
import type { Priority } from './mesh'
import type { Wire } from './protocol'
import { createPadSession, type PadPeer, type PadSession, type PadStatus } from './session'
import { timerAt } from './sessionParts'
import { createTabRelay, tabChannelName, type TabRelay } from './tabRelay'

/** The holder saves the pad's Yjs state this long after a change, like a note's text. */
export const SAVE_DELAY_MS = 300
/** And also this often, compacted, while it changes. */
export const COMPACT_MS = 30_000

export interface RunnerDeps {
  db: BlankleafDB
  store: StoreApi<AppStore>
  persistence: Persistence
  transport: ShareTransport<Wire>
  locks: LockManagerLike
  now: () => number
  channel: (name: string) => SyncChannel
  /** Where `pagehide` comes from (the window). */
  target: EventTarget | null
  getName: () => string
  /** Status, peers or state changed. */
  changed: () => void
  /** Done for good in this tab. */
  ended: (padId: string) => void
}

export interface PadRunner {
  readonly padId: string
  noteId(): string
  row(): PadRow
  /** Syncing: not closed, left or expired. */
  live(): boolean
  /** This tab holds the pad's lock. */
  holder(): boolean
  doc: Y.Doc
  awareness: Awareness
  session(): PadSession | null
  status(): PadStatus
  peers(): PadPeer[]
  /** The owner closes the pad. */
  stop(): Promise<void>
  /** A guest leaves the pad. */
  leave(): Promise<void>
  setName(name: string): void
  /**
   * Resolves once this tab holds the pad and has its note saved as it stands (or the runner ended,
   * or `ms` passed while another tab holds it).
   */
  holding(ms: number): Promise<void>
  /** Check the tombstone's time again (the clock may have moved). */
  recheck(): void
  /** This tab is going away: hand the pad on, keep everything stored. */
  dispose(): void
}

type Op = 'stop' | 'leave'

/** What the tabs of one pad tell each other, besides the doc and awareness. */
type AppMsg =
  | { k: 'status'; status: PadStatus; peers: PadPeer[] }
  | { k: 'want-status' }
  | { k: 'do'; op: Op; id: string }
  | { k: 'done'; id: string; error?: string }
  | { k: 'ended'; state: 'closed' | 'left' | 'expired'; at: number }
  | { k: 'note'; note: Note }

/**
 * Note fields a waiting tab doesn't forward to the holder: the pad's own (they travel in the Yjs
 * doc), the link to the pad, the save bookkeeping, and the lock (a live pad can't be locked).
 */
const NOT_FORWARDED = new Set<string>([
  'id',
  'content',
  'title',
  'language',
  'mode',
  'pad',
  'rev',
  'createdAt',
  'updatedAt',
  'editedAt',
  'locked',
])

/** The note's other fields (pin, tags, Trash, view settings, titleFromText…), comparable. */
const ownFields = (n: Note) =>
  JSON.stringify(
    Object.keys(n)
      .filter((k) => !NOT_FORWARDED.has(k))
      .sort()
      .map((k) => [k, (n as unknown as Record<string, unknown>)[k] ?? null]),
  )

const JOURNAL_KEY = 'blankleaf:pad-unsaved:'

function writePadJournal(padId: string, update: Uint8Array) {
  try {
    localStorage.setItem(JOURNAL_KEY + padId, toB64url(update))
  } catch {
    // Storage full or blocked: the pad's own save is still on its way.
  }
}

function readPadJournal(padId: string): Uint8Array | null {
  try {
    const text = localStorage.getItem(JOURNAL_KEY + padId)
    return text ? fromB64url(text) : null
  } catch {
    return null
  }
}

function clearPadJournal(padId: string) {
  try {
    localStorage.removeItem(JOURNAL_KEY + padId)
  } catch {
    // As above.
  }
}

/** Make `text` read `next` with the fewest changes: keep the common start and end. */
function editInto(text: Y.Text, next: string) {
  const cur = text.toString()
  let start = 0
  while (start < cur.length && start < next.length && cur[start] === next[start]) start++
  let end = 0
  while (
    end < cur.length - start &&
    end < next.length - start &&
    cur[cur.length - 1 - end] === next[next.length - 1 - end]
  )
    end++
  const removed = cur.length - start - end
  if (removed > 0) text.delete(start, removed)
  const added = next.slice(start, next.length - end)
  if (added) text.insert(start, added)
}

export const lockName = (padId: string) => `blankleaf-pad-${padId}`

export function createPadRunner(d: RunnerDeps, initial: PadRow): PadRunner {
  const padId = initial.id
  const parts: PadLinkParts = {
    key: initial.key,
    exp: initial.exp,
    hasPassword: initial.hasPassword,
    ownerPub: initial.ownerPub,
  }
  let row = initial
  let live = row.state === 'live'
  let holder = false
  let disposed = false
  let session: PadSession | null = null
  let remote: { status: PadStatus; peers: PadPeer[] } | null = null
  let dirty = false
  /** When this tab saw the pad end (closed or expired), for its status. */
  let endedAt: { state: 'closed' | 'left' | 'expired'; at: number } | null = null
  const cancels: (() => void)[] = []
  const pending = new Map<string, { op: Op; resolve: () => void; reject: (e: Error) => void }>()

  const doc = loadPadDoc(row.ydoc)
  /** The doc as loaded: until anything changes it, it may be older than the note (a crash). */
  let untouched = true
  /** What the stored `ydoc` holds, so a journal needs only what came since. */
  let savedSv = Y.encodeStateVector(doc)
  const awareness = new Awareness(doc)
  awareness.setLocalState(null)

  const s = () => d.store.getState()
  const shown = () => {
    const { activeTabId, splitNoteId } = s().session
    return activeTabId === row.noteId || splitNoteId === row.noteId
  }

  /**
   * One presence per browser (spec §7.3): the tab showing the note stands for it, the one with the
   * lowest awareness client if several do; the holder only while no tab shows it.
   */
  const setUser = () => {
    // Ended (closed, left, expired): no presence; a tombstone doesn't sync awareness.
    if (!live) {
      if (awareness.getLocalState() !== null) awareness.setLocalState(null)
      return
    }
    const showing = relay ? relay.openClients() : []
    const want = showing.length ? Math.min(...showing) === awareness.clientID : holder
    const mine = awareness.getLocalState()?.user
    if (want && !mine) {
      // Not setLocalStateField: it does nothing while the state is null.
      awareness.setLocalState({
        ...awareness.getLocalState(),
        user: { name: d.getName(), color: colorFor(awareness.clientID) },
      })
    } else if (!want && awareness.getLocalState() !== null) {
      // Hand over without a gap: keep standing for this browser until the tab taking over does.
      const states = awareness.getStates()
      const another = relay !== null && [...relay.tabClients()].some((id) => states.get(id)?.user)
      if (!mine || another) awareness.setLocalState(null)
    }
  }
  const onPresence = () => setUser()
  awareness.on('change', onPresence)

  // ---- tabs ----

  let relay: TabRelay | null = null
  let stopMirror: (() => void) | null = null

  /** Active while a tab of this browser shows the note; idle otherwise (it only serves the pad). */
  const priority = (): Priority => (live && relay?.anyOpen() ? 'active' : 'idle')
  let wasActive = false
  /** Just turned active: an idle browser rescans rarely, so look for the others now. */
  const checkPriority = () => {
    const active = priority() === 'active'
    if (active && !wasActive && holder) session?.rescan()
    wasActive = active
  }
  const post = (m: AppMsg) => relay?.post(m)

  const publish = () => {
    if (holder && session) post({ k: 'status', status: session.status(), peers: peersHere() })
  }

  const onApp = (data: unknown) => {
    const m = data as AppMsg
    if (!m || typeof m !== 'object') return
    switch (m.k) {
      case 'status':
        if (!holder) {
          remote = { status: m.status, peers: m.peers }
          d.changed()
        }
        return
      case 'want-status':
        return publish()
      case 'do': {
        if (!holder) return
        const done = () => post({ k: 'done', id: m.id })
        const failed = (e: Error) => post({ k: 'done', id: m.id, error: e.message })
        // Still starting: done once the session is there.
        if (!session) pending.set(m.id, { op: m.op, resolve: done, reject: failed })
        else void perform(m.op).then(done, failed)
        return
      }
      case 'done': {
        const p = pending.get(m.id)
        if (!p) return
        pending.delete(m.id)
        if (m.error) p.reject(new Error(m.error))
        else p.resolve()
        return
      }
      case 'ended':
        if (!holder) ended(m.state, m.at)
        return
      case 'note':
        if (holder) takeNote(m.note)
        return
    }
  }

  /** A waiting tab changed something of the note that isn't in the pad: save it here. */
  const takeNote = (note: Note) => {
    const cur = s().notes[row.noteId]
    if (!cur || note.id !== cur.id || ownFields(note) === ownFields(cur)) return
    const merged = { ...note } as unknown as Record<string, unknown>
    for (const k of NOT_FORWARDED) {
      const v = (cur as unknown as Record<string, unknown>)[k]
      if (v === undefined) delete merged[k]
      else merged[k] = v
    }
    s().applyRemoteNote({
      ...(merged as unknown as Note),
      updatedAt: Math.max(cur.updatedAt, note.updatedAt),
    })
  }

  if (live) {
    stopMirror = mirrorPad(doc, d.store, row.noteId)
    relay = createTabRelay(padId, doc, awareness, d.channel(tabChannelName(padId)), {
      onMessage: onApp,
      onChange: () => {
        setUser()
        checkPriority()
        if (holder) publish()
        d.changed()
      },
    })
    relay.setOpen(shown())
    setUser()
    post({ k: 'want-status' })
  }

  const offStore = d.store.subscribe((next, prev) => {
    if (!live) return
    relay?.setOpen(shown())
    setUser()
    checkPriority()
    const n = next.notes[row.noteId]
    const before = prev.notes[row.noteId]
    if (!holder && n && before && n !== before && n.rev === before.rev)
      if (ownFields(n) !== ownFields(before)) post({ k: 'note', note: n })
  })

  let saveTimer: ReturnType<typeof setTimeout> | undefined
  const onDocUpdate = () => {
    untouched = false
    dirty = true
    if (holder && live && saveTimer === undefined)
      saveTimer = setTimeout(() => {
        saveTimer = undefined
        void saveDoc()
      }, SAVE_DELAY_MS)
  }
  doc.on('update', onDocUpdate)

  // ---- storage ----

  const saveDoc = async () => {
    clearTimeout(saveTimer)
    saveTimer = undefined
    if (!holder || !live || !dirty) return
    dirty = false
    const sv = Y.encodeStateVector(doc)
    try {
      await updatePad(d.db, padId, { ydoc: Y.encodeStateAsUpdate(doc), updatedAt: d.now() })
      savedSv = sv
      // Stored now: a journal written at page hide is out of date.
      if (!dirty) clearPadJournal(padId)
    } catch {
      dirty = true
    }
  }

  /** At page hide: what isn't stored yet, written synchronously, as the note journal is. */
  const journalDoc = () => {
    if (holder && live && dirty) writePadJournal(padId, Y.encodeStateAsUpdate(doc, savedSv))
  }

  /** Edits journaled at the last page hide that never reached storage: applying them is harmless. */
  const replayJournal = () => {
    const update = readPadJournal(padId)
    if (!update) return
    try {
      Y.applyUpdate(doc, update)
    } catch {
      clearPadJournal(padId)
    }
  }

  const setPad = (pad: NotePad) => {
    const note = s().notes[row.noteId]
    if (!note) return
    d.store.setState({
      notes: { ...s().notes, [note.id]: { ...note, pad, updatedAt: d.now() } },
    })
  }

  /**
   * Taking over: make this tab's copy of the note the stored one's rev (it saved nothing while it
   * waited), then have it saved if it differs, so nothing it shows is lost or turns into a
   * conflict copy.
   */
  const adoptNote = async () => {
    const id = row.noteId
    const stored = await d.db.notes.get(id)
    if (disposed) return
    const here = s().notes[id]
    if (!here) {
      if (stored) s().applyRemoteNote(stored)
      return
    }
    if (stored && stored.rev > here.rev) {
      d.persistence.markSynced(id, stored.rev)
      d.store.setState({ notes: { ...s().notes, [id]: { ...here, rev: stored.rev } } })
    }
    const now = s().notes[id]
    const same =
      stored && JSON.stringify({ ...stored, rev: 0 }) === JSON.stringify({ ...now, rev: 0 })
    if (!same) d.store.setState({ notes: { ...s().notes, [id]: { ...now } } })
  }

  /**
   * After a crash the note can be newer than the pad's saved state (both are saved a moment after
   * each change, separately). Before going online, bring the note's text into the pad as an edit
   * of this browser's, so it isn't lost and reaches the others. Only on a doc nothing has changed
   * since it was loaded: one that another tab kept up to date is newer than any stored note.
   */
  const recover = async () => {
    replayJournal()
    // The journal is exact: the text below is only for a crash with no page hide.
    if (!untouched) return
    const stored = await d.db.notes.get(row.noteId)
    if (disposed || !untouched || !stored || stored.locked) return
    const edited = stored.editedAt ?? stored.updatedAt
    if (edited <= row.updatedAt || stored.content === padText(doc).toString()) return
    doc.transact(() => editInto(padText(doc), stored.content))
  }

  // ---- the lock ----

  let unlock = () => {}
  const held = new Promise<void>((r) => (unlock = r))
  let nowHolding = () => {}
  const holdingP = new Promise<void>((r) => (nowHolding = r))

  /** The session's list, with this browser's presence (from whichever tab shows it) as "you". */
  const peersHere = (): PadPeer[] => {
    if (!session) return []
    const tabs = relay?.tabClients() ?? new Set<number>()
    const owner = row.role === 'owner'
    return session
      .peers()
      .map((p) => (tabs.has(p.clientId) ? { ...p, self: true, owner } : p))
      .sort((a, b) => Number(b.self) - Number(a.self))
  }

  const takeOver = async () => {
    holder = true
    const fresh = await getPad(d.db, padId)
    if (disposed) return
    if (!fresh) return finish()
    row = { ...fresh, ydoc: row.ydoc }
    if (live && row.state !== 'live')
      ended(row.state === 'left' ? 'left' : 'closed', row.close?.at ?? row.closedAt ?? d.now())
    if (!live && (!row.close || tombstoneExpired(row, d.now()))) {
      await deletePad(d.db, padId)
      clearPadJournal(padId)
      return finish()
    }
    const secrets = await restorePadSecrets(parts, row)
    if (disposed) return
    setUser()
    if (live) await recover()
    if (disposed) return
    if (live) await adoptNote()
    // Its note was deleted for good, but the stop or leave for it never got through (the tab
    // closed first, say): done now, rather than serving the pad live again.
    const orphan =
      live && !s().notes[row.noteId] && !(await d.db.notes.get(row.noteId).catch(() => 'unknown'))
    if (disposed) return
    nowHolding()
    if (disposed) return
    session = createPadSession({
      secrets,
      parts,
      doc,
      awareness,
      transport: d.transport,
      ownerKey: row.ownerKey,
      priority,
      close: row.close,
      now: d.now,
      onClosed: (c) => void onClosed(c),
      onTooLarge: () => d.changed(),
    })
    cancels.push(
      session.subscribe(() => {
        publish()
        d.changed()
      }),
    )
    if (live) {
      const t = setInterval(() => void saveDoc(), COMPACT_MS)
      const onHide = () => {
        journalDoc()
        void saveDoc()
      }
      d.target?.addEventListener('pagehide', onHide)
      cancels.push(() => {
        clearInterval(t)
        d.target?.removeEventListener('pagehide', onHide)
      })
    } else armTombstone()
    // Asked for while this tab waited or started: a session needn't be online to close or leave.
    for (const [id, p] of [...pending]) {
      pending.delete(id)
      perform(p.op).then(p.resolve, p.reject)
    }
    if (orphan)
      perform(row.role === 'owner' ? 'stop' : 'leave')
        .then(() => dropEndedPadDoc(d.db, padId))
        .catch((e: unknown) => console.error('Blankleaf: couldn’t close a deleted note’s pad', e))
    await session.start()
    if (disposed) return
    publish()
    d.changed()
  }

  void d.locks
    .request(lockName(padId), { mode: 'exclusive' }, async () => {
      if (disposed) return
      try {
        await takeOver()
      } catch (e) {
        console.error('Blankleaf: pad could not start', e)
      }
      await held
    })
    .catch(() => {})

  // ---- ending ----

  let cancelTombstone = () => {}
  const armTombstone = () => {
    cancelTombstone()
    if (!row.close) return
    const end = Math.min(
      (row.closedAt ?? 0) + TOMBSTONE_MS,
      row.exp ? row.exp * 1000 : Number.POSITIVE_INFINITY,
    )
    cancelTombstone = timerAt(d.now, end, () => void dropTombstone())
  }
  const dropTombstone = async () => {
    if (disposed || !holder) return
    await deletePad(d.db, padId)
    clearPadJournal(padId)
    finish()
  }

  /** No more syncing in this tab: the note stops mirroring the pad. */
  const ended = (state: 'closed' | 'left' | 'expired', at: number) => {
    if (!live) return
    live = false
    endedAt = { state, at }
    // Whatever Stop or Leave was asked for here, the pad no longer syncs: that's done.
    for (const p of pending.values()) p.resolve()
    pending.clear()
    stopMirror?.()
    stopMirror = null
    if (holder) post({ k: 'ended', state, at })
    setUser()
    relay?.stop()
    relay = null
    if (state !== 'closed' && !holder) finish()
    d.changed()
  }

  /** In the holder: the pad closed (a valid close came, or ours) or expired, or we left. */
  const end = async (state: 'closed' | 'left' | 'expired', close?: CloseMsg) => {
    const at = close?.at ?? (state === 'expired' ? row.exp * 1000 : d.now())
    await saveDoc()
    clearPadJournal(padId)
    // Stored before anyone is told: a crash now still leaves the close to answer with.
    if (state === 'closed' && close) {
      row = { ...row, state: 'closed', close, closedAt: d.now() }
      await updatePad(d.db, padId, { state: 'closed', close, closedAt: row.closedAt })
    }
    const note = s().notes[row.noteId]
    if (note?.pad?.id === padId)
      setPad({ ...note.pad, state: state === 'left' ? 'left' : 'closed', endedAt: at })
    ended(state, at)
    if (state === 'closed' && close) {
      armTombstone()
    } else {
      session?.stop()
      await deletePad(d.db, padId)
      clearPadJournal(padId)
      finish()
    }
    d.changed()
  }

  const onClosed = (c: CloseMsg | 'expired') =>
    c === 'expired' ? end('expired') : end('closed', c)

  const perform = async (op: Op) => {
    if (!live || !session) return
    if (op === 'leave') {
      session.stop()
      return end('left')
    }
    if (!row.ownerKey) throw new Error('Only the owner can stop a live pad.')
    const close = await signClose(row.ownerKey, padId, d.now())
    if (!live) return
    session.close(close)
    return end('closed', close)
  }

  const request = (op: Op): Promise<void> => {
    if (!live) return Promise.resolve()
    if (holder && session) return perform(op)
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID()
      pending.set(id, { op, resolve, reject })
      if (!holder) post({ k: 'do', op, id })
    })
  }

  const finish = () => {
    if (disposed) return
    disposed = true
    nowHolding()
    cancels.splice(0).forEach((c) => c())
    clearTimeout(saveTimer)
    cancelTombstone()
    session?.stop()
    stopMirror?.()
    relay?.stop()
    offStore()
    doc.off('update', onDocUpdate)
    awareness.off('change', onPresence)
    for (const p of pending.values()) p.reject(new Error('The pad ended in this tab.'))
    pending.clear()
    unlock()
    awareness.destroy()
    d.ended(padId)
  }

  return {
    padId,
    noteId: () => row.noteId,
    row: () => row,
    live: () => live,
    holder: () => holder,
    doc,
    awareness,
    session: () => (holder ? session : null),
    status(): PadStatus {
      if (!live && row.close) return { s: 'closed', at: row.close.at }
      if (!live && endedAt?.state === 'expired') return { s: 'expired' }
      if (!live) return { s: 'closed', at: endedAt?.at ?? 0 }
      if (holder && session) return session.status()
      return remote?.status ?? { s: 'connecting' }
    },
    peers: () => (holder ? peersHere() : (remote?.peers ?? [])),
    stop() {
      if (row.role !== 'owner' || !row.ownerKey)
        return Promise.reject(new Error('Only the owner can stop a live pad.'))
      return request('stop')
    },
    leave() {
      if (row.role !== 'guest') return Promise.reject(new Error('The owner stops a pad.'))
      return request('leave')
    },
    setName(name) {
      if (awareness.getLocalState()?.user)
        awareness.setLocalStateField('user', { name, color: colorFor(awareness.clientID) })
      row = { ...row, name }
    },
    holding(ms) {
      return new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms)
        void holdingP.then(() => {
          clearTimeout(t)
          resolve()
        })
      })
    },
    recheck() {
      if (!live && holder && row.close && tombstoneExpired(row, d.now())) void dropTombstone()
    },
    dispose() {
      if (disposed) return
      void saveDoc()
      finish()
    },
  }
}
