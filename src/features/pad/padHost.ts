/**
 * Every live pad of this browser, as seen from one tab (spec §6, §7.3, §7.5): starting a pad from
 * a note, joining one by its link, stopping (owner) and leaving (guest), and serving them all again
 * after a reload. Each pad runs in a PadRunner (padRunner.ts); this file keeps them, the display
 * name, and what the rest of the app asks about a pad note.
 */
import type { StoreApi } from 'zustand'
import type { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { BlankleafDB, PadRow } from '../../db/db'
import { putKv } from '../../db/notesRepo'
import type { Note, NotePad } from '../../domain/types'
import type { Persistence } from '../../store/persistence'
import type { AppStore } from '../../store/store'
import { toB64url } from '../share/b64'
import type { LockManagerLike } from '../share/host'
import type { ShareTransport } from '../share/transport'
import type { SyncChannel } from '../sync/sync'
import { derivePadId, derivePadSecrets, generateOwnerKeys } from './crypto'
import { createPadDoc, loadPadDoc, snapshotOf } from './doc'
import { buildPadLink, type PadLinkParts } from './link'
import { fetchPad, type JoinFailure } from './padJoin'
import { formatPadMessage } from './padMessage'
import { DEFAULT_PAD_NAME, MAX_PAD_NAME_CHARS } from './padName'
import { createPadRunner, type PadRunner } from './padRunner'
import { deletePad, dropEndedPadDoc, getPad, listPads, putPad, tombstoneExpired } from './padsRepo'
import type { Wire } from './protocol'
import type { PadPeer, PadSession, PadStatus } from './session'
import { MAX_WRONG_PASSWORDS, nextBackoff, sameJson, type Backoff } from './sessionParts'

export interface StartOptions {
  password: string | null
  /** From now; null for no expiry. */
  expiresInMs: number | null
  name: string
}

export interface CreatedPad {
  padId: string
  link: string
  message: string
}

export type JoinResult =
  { ok: true; noteId: string } | { ok: false; reason: JoinFailure; retryAt?: number }

export type PadPresence = 'live' | 'closed' | 'left' | null

export interface PadHostOptions {
  db: BlankleafDB
  store: StoreApi<AppStore>
  persistence: Persistence
  transport: ShareTransport<Wire>
  appUrl: string
  locks?: LockManagerLike
  now?: () => number
  /** How a tab opens a BroadcastChannel (tests pass an in-memory one). */
  channel?: (name: string) => SyncChannel
  /** Where `pagehide` comes from; the window by default. */
  target?: EventTarget | null
}

export interface PadHost {
  start(noteId: string, o: StartOptions): Promise<CreatedPad>
  /**
   * Get the pad and open it as a note. A pad this browser already has is reopened, with no
   * password needed. While nobody who has the pad is online, or the pad is full, it keeps trying
   * (reported through `onStatus`) until it gets in or `signal` aborts, which rejects with an
   * AbortError. 'blocked' and 'unavailable' end it; 'full' is reported only through `onStatus`.
   */
  join(
    parts: PadLinkParts,
    password: string | null,
    name: string,
    signal?: AbortSignal,
    onStatus?: (s: PadStatus) => void,
  ): Promise<JoinResult>
  /**
   * What this browser already has of the pad a link is for, with no password and no network:
   * 'live' (joining reopens its note, no password needed), 'closed' (by its owner, or expired),
   * 'left' (joining again is an ordinary join, reusing the note), or null.
   */
  has(parts: PadLinkParts): Promise<PadPresence>
  /** Owner only: close the pad for everyone. The note stays an ordinary editable note. */
  stop(padId: string): Promise<void>
  /** Guest only: stop syncing; the note becomes a read-only "left" copy. */
  leave(padId: string): Promise<void>
  /**
   * The pad's note was deleted for good: drop the stored doc (its text) of an ended pad. Its close
   * stays and is answered with until it expires. A live pad is kept: stop or leave it first.
   */
  dropDoc(padId: string): Promise<void>
  /** Serve every live pad and every unexpired tombstone; drop expired ones. */
  resume(): Promise<void>
  /** A live pad note's doc and awareness; `session` only in the tab on the network. */
  sessionFor(
    noteId: string,
  ): { doc: Y.Doc; awareness: Awareness; session: PadSession | null } | null
  status(noteId: string): PadStatus | null
  peers(noteId: string): PadPeer[]
  /** The live pads of this browser (both roles). */
  active(): PadRow[]
  linkFor(row: PadRow): string
  /** The message as at start, minus the password: it is never stored. */
  messageFor(row: PadRow): string
  getName(): string
  setName(name: string): void
  subscribe(cb: () => void): () => void
  dispose(): void
}

const noLocks: LockManagerLike = { request: (_n, _o, cb) => cb() }
const NAME_KEY = 'padName' as const
/** The longest start and join wait for this tab to take the pad (and save its note). */
const HOLD_WAIT_MS = 2000

const partsOf = (row: PadRow): PadLinkParts => ({
  key: row.key,
  exp: row.exp,
  hasPassword: row.hasPassword,
  ownerPub: row.ownerPub,
})

export function createPadHost(o: PadHostOptions): PadHost {
  const { db, store, persistence, transport, appUrl } = o
  const now = o.now ?? Date.now
  const locks =
    o.locks ??
    ((typeof navigator !== 'undefined' && (navigator.locks as unknown as LockManagerLike)) ||
      noLocks)
  const channel = o.channel ?? ((name: string) => new BroadcastChannel(name))
  const target = o.target === undefined ? (typeof window !== 'undefined' ? window : null) : o.target

  const runners = new Map<string, PadRunner>()
  const subs = new Set<() => void>()
  /** Per link key: the cool-down after too many wrong passwords, and the wrong ones since. */
  const cooldowns = new Map<string, Backoff>()
  const wrongTries = new Map<string, number>()
  let disposed = false
  let resumed = false
  let name = DEFAULT_PAD_NAME
  let nameSet = false

  const notify = () => subs.forEach((cb) => cb())

  /**
   * The value last returned for `key` while it's unchanged: status, peers and active() back
   * `useSyncExternalStore`, which needs the same object until something changes.
   */
  const last = new Map<string, unknown>()
  const stable = <T>(key: string, value: T): T => {
    const prev = last.get(key)
    if (prev !== undefined && sameJson(prev, value)) return prev as T
    last.set(key, value)
    return value
  }
  const s = () => store.getState()

  const nameLoaded = db.kv
    .get(NAME_KEY)
    .then((r) => {
      const v = r?.value
      if (!nameSet && typeof v === 'string' && v.trim()) name = v
    })
    .catch(() => {})

  const runnerFor = (noteId: string): PadRunner | undefined => {
    let found: PadRunner | undefined
    for (const r of runners.values()) {
      if (r.noteId() !== noteId) continue
      if (r.live()) return r
      found ??= r
    }
    return found
  }

  // A live pad note is saved only by the tab on the network for it (see padRunner.ts).
  persistence.setWriteGuard((noteId) => {
    for (const r of runners.values())
      if (r.noteId() === noteId && r.live() && !r.holder()) return false
    return true
  })

  /** In-flight joins, stopped when this host is disposed. */
  const joins = new Set<AbortController>()
  /** Notes a pad is being started from right now. */
  const starting = new Set<string>()

  const gone = () => new DOMException('The pad host was closed', 'AbortError')

  /** The pad's runner here, made if need be; null once this host is disposed. */
  const open = (row: PadRow): PadRunner | null => {
    if (disposed) return null
    const existing = runners.get(row.id)
    if (existing) return existing
    const r = createPadRunner(
      {
        db,
        store,
        persistence,
        transport,
        locks,
        now,
        channel,
        target,
        getName: () => name,
        changed: notify,
        ended: (id) => {
          if (runners.get(id) === r) runners.delete(id)
          notify()
        },
      },
      row,
    )
    runners.set(row.id, r)
    notify()
    return r
  }

  const setPad = (noteId: string, pad: NotePad) => {
    const note = s().notes[noteId]
    if (!note) return
    store.setState({ notes: { ...s().notes, [noteId]: { ...note, pad, updatedAt: now() } } })
  }

  // Another tab started or joined a pad: once its note arrives here, serve it here too.
  const discovering = new Set<string>()
  const discover = async (padId: string) => {
    if (discovering.has(padId) || runners.has(padId)) return
    discovering.add(padId)
    try {
      const row = await getPad(db, padId)
      if (!disposed && row?.state === 'live' && !runners.has(padId)) open(row)
    } finally {
      discovering.delete(padId)
    }
  }
  const offStore = store.subscribe((next, prev) => {
    if (!resumed || next.notes === prev.notes) return
    for (const id in next.notes) {
      const pad = next.notes[id].pad
      if (pad?.state === 'live' && next.notes[id] !== prev.notes[id] && !runners.has(pad.id))
        void discover(pad.id)
    }
  })

  const setName = (next: string) => {
    const v = next.trim().slice(0, MAX_PAD_NAME_CHARS) || DEFAULT_PAD_NAME
    nameSet = true
    if (v === name) return
    name = v
    for (const r of runners.values()) r.setName(v)
    void putKv(db, NAME_KEY, v).catch(() => {})
    notify()
  }

  const linkFor = (row: PadRow) => buildPadLink(appUrl, partsOf(row))

  /** Throws if `noteId` can't become a pad (again, after each wait: it may have changed). */
  const checkStartable = (noteId: string): Note => {
    if (disposed) throw gone()
    const note = s().notes[noteId]
    if (!note) throw new Error('That note no longer exists.')
    if (note.locked) throw new Error('A locked note can’t become a live pad.')
    if (note.pad?.role === 'guest')
      throw new Error('This is a copy of someone else’s pad. Duplicate it to share it.')
    if (note.pad?.state === 'live') throw new Error('This note is already a live pad.')
    return note
  }

  const start = async (noteId: string, so: StartOptions): Promise<CreatedPad> => {
    checkStartable(noteId)
    if (starting.has(noteId)) throw new Error('This note is already becoming a live pad.')
    starting.add(noteId)
    try {
      return await startPad(noteId, so)
    } finally {
      starting.delete(noteId)
    }
  }

  const startPad = async (noteId: string, so: StartOptions): Promise<CreatedPad> => {
    setName(so.name)
    const key = crypto.getRandomValues(new Uint8Array(32))
    const owner = await generateOwnerKeys()
    const exp = so.expiresInMs ? Math.floor((now() + so.expiresInMs) / 1000) : 0
    const parts: PadLinkParts = {
      key,
      exp,
      hasPassword: so.password !== null,
      ownerPub: owner.publicRaw,
    }
    const secrets = await derivePadSecrets(parts, so.password)
    const current = checkStartable(noteId)
    const doc = createPadDoc({
      content: current.content,
      title: current.title ?? '',
      language: current.language,
      mode: current.mode,
    })
    const row: PadRow = {
      id: secrets.padId,
      noteId,
      role: 'owner',
      state: 'live',
      key,
      exp,
      hasPassword: parts.hasPassword,
      ownerPub: owner.publicRaw,
      roomKey: secrets.roomKey,
      proofKey: secrets.proofKey,
      ownerKey: owner.privateKey,
      ydoc: Y.encodeStateAsUpdate(doc),
      name,
      updatedAt: now(),
    }
    doc.destroy()
    await putPad(db, row)
    try {
      checkStartable(noteId)
    } catch (e) {
      await deletePad(db, row.id)
      throw e
    }
    const r = open(row)
    if (!r) throw gone()
    setPad(noteId, { id: row.id, role: 'owner', state: 'live' })
    // A new pad: nobody else holds it, so this tab will at once; wait for the note to be saved.
    await r.holding(HOLD_WAIT_MS)
    const link = linkFor(row)
    return {
      padId: row.id,
      link,
      message: formatPadMessage({ link, password: so.password, exp, now: now() }),
    }
  }

  /** The note already in this browser for `padId`, if any (a left or trashed copy, say). */
  const noteForPad = (padId: string): Note | undefined =>
    Object.values(s().notes).find((n) => n.pad?.id === padId)

  const reopen = (noteId: string) => {
    const note = s().notes[noteId]
    if (note?.deletedAt !== null && note?.deletedAt !== undefined) s().restoreNote(noteId)
    s().openNote(noteId)
  }

  const join: PadHost['join'] = async (parts, password, joinName, signal, onStatus) => {
    setName(joinName)
    if (parts.exp > 0 && now() >= parts.exp * 1000) return { ok: false, reason: 'expired' }
    // Already in this browser: reopen it (no password needed, the keys are stored).
    const padId = await derivePadId(parts)
    const existingRow = await getPad(db, padId)
    // Left from here earlier: its keys went with it, so this is an ordinary join (reusing the note).
    if (existingRow?.state === 'left') {
      runners.get(existingRow.id)?.dispose()
      await deletePad(db, existingRow.id)
    } else if (existingRow) {
      if (existingRow.state !== 'live') return { ok: false, reason: 'closed' }
      // Stored but not in this tab yet (another tab joined it a moment ago): take it in.
      let note = s().notes[existingRow.noteId]
      if (!note) {
        const stored = await db.notes.get(existingRow.noteId)
        if (stored && !s().notes[stored.id]) s().applyRemoteNote(stored)
        note = s().notes[existingRow.noteId]
      }
      if (note) {
        if (!open(existingRow)) throw gone()
        reopen(note.id)
        return { ok: true, noteId: note.id }
      }
      // Its note was deleted for good: start over.
      runners.get(existingRow.id)?.dispose()
      await deletePad(db, existingRow.id)
    }

    // Only a join that needs the password waits out a cool-down: one this browser is in reopens.
    const cdKey = toB64url(parts.key)
    const cd = cooldowns.get(cdKey)
    if (cd && now() < cd.until) return { ok: false, reason: 'cooldown', retryAt: cd.until }

    let secrets
    try {
      secrets = await derivePadSecrets(parts, parts.hasPassword ? password : null)
    } catch {
      // No password for a pad that needs one.
      return { ok: false, reason: parts.hasPassword ? 'wrong-password' : 'corrupt' }
    }

    if (disposed) throw gone()
    // Stopped by the caller's signal, or by this host's dispose.
    const ac = new AbortController()
    const onAbort = () => ac.abort(signal?.reason)
    if (signal?.aborted) onAbort()
    signal?.addEventListener('abort', onAbort)
    joins.add(ac)
    let got
    try {
      got = await fetchPad({ secrets, parts, transport, name, now, signal: ac.signal, onStatus })
    } finally {
      joins.delete(ac)
      signal?.removeEventListener('abort', onAbort)
    }
    if (disposed) throw gone()
    if (signal?.aborted) throw signal.reason ?? gone()
    if (!got.ok) {
      if (got.reason === 'wrong-password') {
        // Five tries, then a cool-down, as for a share.
        const tries = (wrongTries.get(cdKey) ?? 0) + 1
        if (tries < MAX_WRONG_PASSWORDS) {
          wrongTries.set(cdKey, tries)
          return { ok: false, reason: 'wrong-password' }
        }
        wrongTries.delete(cdKey)
        const b = nextBackoff(cooldowns.get(cdKey), now())
        cooldowns.set(cdKey, b)
        return { ok: false, reason: 'wrong-password', retryAt: b.until }
      }
      return got
    }
    wrongTries.delete(cdKey)

    let snapshot
    try {
      const doc = loadPadDoc(got.state)
      snapshot = snapshotOf(doc)
      doc.destroy()
    } catch {
      return { ok: false, reason: 'corrupt' }
    }

    const earlier = noteForPad(secrets.padId)
    const noteId = earlier?.id ?? crypto.randomUUID()
    const row: PadRow = {
      id: secrets.padId,
      noteId,
      role: 'guest',
      state: 'live',
      key: parts.key,
      exp: parts.exp,
      hasPassword: parts.hasPassword,
      ownerPub: parts.ownerPub,
      roomKey: secrets.roomKey,
      proofKey: secrets.proofKey,
      ydoc: got.state,
      name,
      updatedAt: now(),
    }
    if (disposed) throw gone()
    await putPad(db, row)
    const r = open(row)
    if (!r) throw gone()
    const pad: NotePad = { id: row.id, role: 'guest', state: 'live' }
    if (earlier) {
      setPad(noteId, pad)
      reopen(noteId)
    } else {
      s().newNote({
        id: noteId,
        content: snapshot.content,
        title: snapshot.title.trim() ? snapshot.title : null,
        language: snapshot.language,
        mode: snapshot.mode,
        pad,
      })
    }
    await r.holding(HOLD_WAIT_MS)
    return { ok: true, noteId }
  }

  const has: PadHost['has'] = async (parts) => {
    const padId = await derivePadId(parts)
    const row = await getPad(db, padId)
    if (row?.state === 'live') {
      // Only if its note is still here: one deleted for good makes joining start over.
      const noteHere = s().notes[row.noteId] ?? (await db.notes.get(row.noteId))
      if (noteHere) return 'live'
    } else if (row) return row.state
    const pad = noteForPad(padId)?.pad
    if (pad?.state === 'left') return 'left'
    if (pad?.state === 'closed') return 'closed'
    return null
  }

  const resume = async () => {
    await nameLoaded
    const rows = await listPads(db)
    const t = now()
    for (const row of rows) {
      if (disposed) return
      const ended = row.state !== 'live' && (!row.close || tombstoneExpired(row, t))
      if (ended) {
        runners.get(row.id)?.dispose()
        await deletePad(db, row.id)
        continue
      }
      const r = runners.get(row.id)
      if (r) r.recheck()
      else open(row)
    }
    resumed = true
  }

  const rowFor = async (padId: string): Promise<PadRunner> => {
    const r = runners.get(padId)
    if (r) return r
    const row = await getPad(db, padId)
    if (!row) throw new Error('This pad isn’t in this browser.')
    const opened = open(row)
    if (!opened) throw gone()
    return opened
  }

  return {
    start,
    join,
    has,
    async stop(padId) {
      const r = await rowFor(padId)
      await r.stop()
    },
    async leave(padId) {
      const r = await rowFor(padId)
      await r.leave()
    },
    dropDoc: (padId) => dropEndedPadDoc(db, padId),
    resume,
    sessionFor(noteId) {
      const r = runnerFor(noteId)
      if (!r || !r.live()) return null
      return { doc: r.doc, awareness: r.awareness, session: r.session() }
    },
    status(noteId) {
      const r = runnerFor(noteId)
      const pad = s().notes[noteId]?.pad
      const st: PadStatus | null = r
        ? r.status()
        : pad?.state === 'closed'
          ? pad.expired
            ? { s: 'expired' }
            : { s: 'closed', at: pad.endedAt ?? 0 }
          : null
      return stable(`status:${noteId}`, st)
    },
    peers: (noteId) => stable(`peers:${noteId}`, runnerFor(noteId)?.peers() ?? []),
    active() {
      const rows = [...runners.values()].filter((r) => r.live()).map((r) => r.row())
      const prev = last.get('active') as PadRow[] | undefined
      if (prev && prev.length === rows.length && prev.every((p, i) => p === rows[i])) return prev
      last.set('active', rows)
      return rows
    },
    linkFor,
    messageFor: (row) =>
      formatPadMessage({
        link: linkFor(row),
        password: null,
        hasPassword: row.hasPassword,
        exp: row.exp,
        now: now(),
      }),
    getName: () => name,
    setName,
    subscribe(cb) {
      subs.add(cb)
      return () => {
        subs.delete(cb)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const ac of joins) ac.abort(gone())
      joins.clear()
      offStore()
      persistence.setWriteGuard(() => true)
      for (const r of [...runners.values()]) r.dispose()
      runners.clear()
      subs.clear()
    },
  }
}
