/**
 * Sender side of link sharing (spec §5.4–5.5). This browser is the only place a shared copy
 * exists: it serves the encrypted snapshot over a ShareTransport until the share expires or is
 * stopped, enforcing the password check and the wrong-password cool-down itself.
 */
import type { BlankleafDB } from '../../db/db'
import { displayTitle } from '../../domain/title'
import type { Note } from '../../domain/types'
import { fromB64url, toB64url } from './b64'
import { deriveSecrets, encryptSnapshot, packSnapshot, sha256Hex, timingSafeEqual } from './crypto'
import { buildShareLink } from './link'
import { formatShareMessage } from './message'
import { isPasswordValid } from './password'
import { isGot, isHello, type Reply } from './protocol'
import {
  deleteShare,
  getShare,
  listActiveShares,
  purgeEndedShares,
  putShare,
  updateShare,
  type ShareRow,
} from './sharesRepo'
import type { Conn, Host, ShareTransport } from './transport'

export const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024
export const COOL_DOWN_START_MS = 30_000
const MAX_FAILURES = 5
const MAX_RETRY_MS = 30_000
/**
 * A note goes to a recipient that can take it in parts this big (see Parts in protocol.ts), so
 * each message stays under the 16 KB every browser passes on whole.
 */
const PART_CHARS = 16_000

export type ShareErrorKind = 'too-large' | 'invalid-password' | 'unavailable'

export class ShareError extends Error {
  readonly kind: ShareErrorKind
  constructor(kind: ShareErrorKind, message: string = kind) {
    super(message)
    this.kind = kind
  }
}

export interface CreateOptions {
  expiresInMs: number
  password: string | null
  /** Aborted before the link is ready (the dialog closed): nothing is kept or served. */
  signal?: AbortSignal
}

export interface CreatedShare {
  id: string
  link: string
  password: string | null
  expiresAt: number
  message: string
}

/** The slice of the Web Locks API we use (injectable for tests). */
export interface LockManagerLike {
  request<T>(name: string, options: { mode: 'exclusive' }, cb: () => Promise<T>): Promise<T>
}

export interface ShareHost {
  create(note: Note, o: CreateOptions): Promise<CreatedShare>
  stop(id: string): Promise<void>
  /** Purge ended shares, then serve every active one (one window per share, via locks). */
  resume(): Promise<void>
  /**
   * Re-read the shares table (e.g. after another window created or stopped one). Once resumed,
   * this window also queues for each new share's lock, so it takes over if that window closes.
   */
  refresh(): Promise<void>
  /** Stop serving `id` here without touching storage (another window stopped it). */
  stopServing(id: string): void
  active(): ShareRow[]
  /** Shares this window serves but can't register with the sharing service yet; it keeps trying. */
  reconnecting(): readonly string[]
  linkFor(row: ShareRow): string
  messageFor(row: ShareRow): string
  subscribe(cb: () => void): () => void
  dispose(): void
}

interface Serving {
  host: Host | null
  release: () => void
  timer: ReturnType<typeof setTimeout> | undefined
  /** After Stop: keep answering "stopped" (no data held) until the original expiry. */
  tombstone: boolean
}

const noLocks: LockManagerLike = { request: (_n, _o, cb) => cb() }

/** The note's ciphertext as `parts`, then each `part` (see Parts in protocol.ts); how many. */
function sendInParts(conn: Conn, { iv, ciphertext }: { iv: string; ciphertext: string }): number {
  const count = Math.max(1, Math.ceil(ciphertext.length / PART_CHARS))
  conn.send({ type: 'parts', iv, count })
  for (let i = 0; i < count; i++)
    conn.send({ type: 'part', i, data: ciphertext.slice(i * PART_CHARS, (i + 1) * PART_CHARS) })
  return count
}

/** Cross-window notifications between share hosts (separate from note sync). */
export interface ShareChannel {
  onmessage: ((e: MessageEvent) => void) | null
  postMessage(data: unknown): void
  close(): void
}
type ShareMsg = { t: 'changed' } | { t: 'stopped'; id: string }
const CHANNEL_NAME = 'blankleaf-shares'

export function createShareHost(o: {
  db: BlankleafDB
  transport: ShareTransport
  appUrl: string
  now?: () => number
  locks?: LockManagerLike
  /**
   * Close a connection this long after answering, or after the last part of the note the
   * recipient took (it normally closes first, once it has everything).
   */
  closeAfterReplyMs?: number
  /** Close a connection that never says hello within this time. */
  helloTimeoutMs?: number
  /** First pause before trying again to register a share (it doubles, up to 30 s). */
  retryMs?: number
  /** Defaults to a BroadcastChannel when available. */
  channel?: ShareChannel | null
}): ShareHost {
  const { db, transport, appUrl } = o
  const now = o.now ?? Date.now
  const retryMs = o.retryMs ?? 1000
  const locks =
    o.locks ??
    ((typeof navigator !== 'undefined' && (navigator.locks as unknown as LockManagerLike)) ||
      noLocks)
  const serving = new Map<string, Serving>()
  const listeners = new Set<() => void>()
  let rows: ShareRow[] = []
  let disposed = false
  /** resume() has run: this window serves shares, its own and (when they close) other windows'. */
  let started = false
  const channel: ShareChannel | null =
    o.channel !== undefined
      ? o.channel
      : typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(CHANNEL_NAME)
        : null
  const announce = (m: ShareMsg) => channel?.postMessage(m)

  const notify = () => listeners.forEach((cb) => cb())
  /** Shares this window holds the lock for but couldn't register yet. */
  let retrying: readonly string[] = []
  const setRetrying = (id: string, on: boolean) => {
    if (retrying.includes(id) === on) return
    retrying = on ? [...retrying, id] : retrying.filter((x) => x !== id)
    notify()
  }
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  const refresh = async () => {
    rows = await listActiveShares(db, now())
    // A share another window serves waits here for its lock, taking over if that window closes.
    if (started && !disposed) for (const r of rows) if (!serving.has(r.id)) void serve(r, false)
    notify()
    // Drop each share from this window's list when it expires, even if another window serves it.
    clearTimeout(refreshTimer)
    if (rows[0] && !disposed)
      refreshTimer = setTimeout(() => void refresh(), Math.max(0, rows[0].expiresAt - now()) + 50)
  }

  const linkFor = (r: ShareRow) =>
    buildShareLink(appUrl, { key: fromB64url(r.keyB64), exp: r.exp, hasPassword: !!r.password })
  const messageFor = (r: ShareRow) =>
    formatShareMessage({
      link: linkFor(r),
      password: r.password,
      expiresAt: r.expiresAt,
      now: now(),
    })

  /** Answer one recipient (spec §5.4.6): stopped → expired → cool-down → token → share. */
  const answer = async (id: string, readToken: string): Promise<Reply> => {
    if (serving.get(id)?.tombstone) return { type: 'stopped' }
    const row = await getShare(db, id)
    if (!row || row.stopped) return { type: 'stopped' }
    const t = now()
    if (t >= row.expiresAt) return { type: 'expired' }
    if (t < row.coolDownUntil) return { type: 'wait', retryInMs: row.coolDownUntil - t }
    let ok: boolean
    try {
      const hash = await sha256Hex(fromB64url(readToken))
      ok = timingSafeEqual(
        new TextEncoder().encode(hash),
        new TextEncoder().encode(row.readTokenHash),
      )
    } catch {
      ok = false
    }
    if (!ok) {
      // Without a password there's nothing to guess: a made-up token mustn't start a cool-down
      // that locks out everyone with the link.
      if (row.password === null) return { type: 'denied' }
      const failures = row.failures + 1
      const patch: Partial<ShareRow> =
        failures >= MAX_FAILURES
          ? { failures: 0, coolDownUntil: t + row.coolDownMs, coolDownMs: row.coolDownMs * 2 }
          : { failures }
      await updateShare(db, id, patch)
      return { type: 'denied' }
    }
    if (serving.get(id)?.tombstone || !(await getShare(db, id))) return { type: 'stopped' }
    await updateShare(db, id, { opens: row.opens + 1, lastOpenedAt: t })
    void refresh()
    announce({ t: 'changed' })
    return { type: 'share', iv: row.iv, ciphertext: row.ciphertext }
  }

  // Answers for one share run one at a time, so parallel connections can't race the
  // wrong-password counter (each guess sees the previous one's result).
  const queues = new Map<string, Promise<unknown>>()
  const answerInOrder = (id: string, readToken: string): Promise<Reply> => {
    const run = (queues.get(id) ?? Promise.resolve())
      .then(() => answer(id, readToken))
      .catch((): Reply => ({ type: 'stopped' })) // never leave a recipient waiting on an error
    queues.set(
      id,
      run.then(() => undefined),
    )
    return run
  }

  const closeAfterReplyMs = o.closeAfterReplyMs ?? 15_000
  const helloTimeoutMs = o.helloTimeoutMs ?? 20_000

  const onConn = (id: string) => (conn: Conn) => {
    let answered = false
    /** Parts of the note sent that the recipient hasn't confirmed yet. */
    let unconfirmed = 0
    // Hang up on a recipient that goes quiet: one that never says hello, or stops taking the
    // note. Each part it takes counts, so a slow connection gets as long as the note needs.
    let idle = setTimeout(() => conn.close(), helloTimeoutMs)
    const closeIn = (ms: number) => {
      clearTimeout(idle)
      idle = setTimeout(() => conn.close(), ms)
    }
    conn.onClose(() => clearTimeout(idle))
    conn.onMessage((m) => {
      if (unconfirmed && isGot(m)) {
        unconfirmed--
        return closeIn(closeAfterReplyMs)
      }
      if (answered || !isHello(m)) return
      answered = true
      clearTimeout(idle)
      const inParts = m.parts === true
      void answerInOrder(id, m.readToken).then((reply) => {
        // A recipient from before parts takes the note whole, as before.
        if (reply.type === 'share' && inParts) unconfirmed = sendInParts(conn, reply)
        else conn.send(reply)
        closeIn(closeAfterReplyMs)
      })
    })
  }

  const endServing = (id: string) => {
    const s = serving.get(id)
    if (!s) return
    clearTimeout(s.timer)
    s.host?.stop()
    s.release()
    serving.delete(id)
    setRetrying(id, false)
  }

  const expire = async (id: string) => {
    endServing(id)
    await deleteShare(db, id)
    await refresh()
    announce({ t: 'changed' })
  }

  /** Keep answering "stopped" (holding no key or data) until the link would have expired. */
  const tombstone = (id: string, expiresAt: number | undefined) => {
    const s = serving.get(id)
    if (!s) return
    // Not reachable from here (queued behind another window, or not registered): just let go.
    if (!s.host || expiresAt === undefined || expiresAt <= now()) return endServing(id)
    s.tombstone = true
    clearTimeout(s.timer)
    s.timer = setTimeout(() => endServing(id), expiresAt - now())
  }

  if (channel)
    channel.onmessage = (e: MessageEvent) => {
      const m = e.data as ShareMsg
      if (disposed || !m) return
      if (m.t === 'stopped') {
        tombstone(m.id, rows.find((r) => r.id === m.id)?.expiresAt)
        void refresh()
      } else if (m.t === 'changed') void refresh()
    }

  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

  /** Whether a share is still running (not stopped or expired), wherever it's served. */
  const running = async (id: string) => {
    const r = await getShare(db, id)
    return !!r && !r.stopped && now() < r.expiresAt
  }

  /** Register a new share's peer id, trying once more if it's taken. */
  const register = async (row: ShareRow, attempt = 0): Promise<Host> => {
    try {
      return await transport.host(row.peerId, onConn(row.id))
    } catch (e) {
      if (attempt === 0 && e instanceof Error && (e as { kind?: string }).kind === 'taken') {
        await delay(2000)
        return register(row, 1)
      }
      throw e
    }
  }

  /**
   * Serve a share while holding its lock (one window per share). With `wait` (a new share),
   * resolves once the peer is registered and rejects if registration fails. Otherwise it
   * returns at once: the share may be queued behind another window's lock (taking over when
   * that lets go), and while the sharing service can't be reached (offline, or still holding
   * the id for a window that just closed) it keeps trying, backing off, until the share ends.
   */
  const serve = (row: ShareRow, wait: boolean): Promise<void> => {
    let unlock!: () => void
    const held = new Promise<void>((r) => (unlock = r))
    // Ending the share also cuts short a pause between tries.
    let wake = () => {}
    const release = () => {
      unlock()
      wake()
    }
    const entry: Serving = { host: null, release, timer: undefined, tombstone: false }
    // Register before asking for the lock: some lock managers run the callback synchronously.
    serving.set(row.id, entry)
    const ours = () => !disposed && serving.get(row.id) === entry
    /** The pause before the next try, over early if the share ends or the device is back online. */
    const pause = (ms: number) =>
      new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer)
          removeEventListener('online', done)
          resolve()
        }
        const timer = setTimeout(done, ms)
        addEventListener('online', done)
        wake = done
      })
    const keepRegistering = async (): Promise<Host | null> => {
      for (let ms = retryMs; ours(); ms = Math.min(ms * 2, MAX_RETRY_MS)) {
        try {
          return await transport.host(row.peerId, onConn(row.id))
        } catch {
          if (!ours()) break
          setRetrying(row.id, true)
          await pause(ms)
        }
      }
      return null
    }
    let settle!: (err?: unknown) => void
    const registered = new Promise<void>((resolve, reject) => {
      settle = (err) => (err ? reject(err) : resolve())
    })
    void locks
      .request(`share:${row.id}`, { mode: 'exclusive' }, async () => {
        if (!ours()) return settle()
        try {
          // Queued behind another window: the share may have ended there meanwhile.
          if (!wait && !(await running(row.id))) {
            if (ours()) endServing(row.id)
            return settle()
          }
          // It ends on time even if it never gets through to the sharing service.
          entry.timer = setTimeout(() => void expire(row.id), Math.max(0, row.expiresAt - now()))
          const host = wait ? await register(row) : await keepRegistering()
          if (!ours()) {
            host?.stop()
            return settle()
          }
          entry.host = host
          setRetrying(row.id, false)
        } catch (e) {
          if (ours()) endServing(row.id)
          return settle(e)
        }
        settle()
        await held
      })
      .catch((e) => settle(e))
    if (wait) return registered
    registered.catch(() => undefined)
    return Promise.resolve()
  }

  return {
    async create(note, opts) {
      if (opts.password !== null && !isPasswordValid(opts.password))
        throw new ShareError('invalid-password', 'Password must be at least 8 characters.')
      const packed = await packSnapshot(note)
      if (packed.length > MAX_SNAPSHOT_BYTES)
        throw new ShareError('too-large', 'This note is too large to share (5 MB max).')
      const key = crypto.getRandomValues(new Uint8Array(32))
      const exp = Math.ceil((now() + opts.expiresInMs) / 1000)
      const secrets = await deriveSecrets(key, exp, opts.password)
      const { iv, ciphertext } = await encryptSnapshot(secrets, packed)
      const row: ShareRow = {
        id: crypto.randomUUID(),
        noteId: note.id,
        title: displayTitle(note),
        keyB64: toB64url(key),
        exp,
        peerId: secrets.peerId,
        readTokenHash: await sha256Hex(secrets.readToken),
        password: opts.password,
        iv: toB64url(iv),
        ciphertext: toB64url(ciphertext),
        createdAt: now(),
        expiresAt: exp * 1000,
        opens: 0,
        lastOpenedAt: null,
        failures: 0,
        coolDownUntil: 0,
        coolDownMs: COOL_DOWN_START_MS,
        stopped: false,
      }
      opts.signal?.throwIfAborted()
      await putShare(db, row)
      try {
        await serve(row, true)
      } catch {
        await deleteShare(db, row.id)
        throw new ShareError(
          'unavailable',
          'Couldn’t reach the sharing service. Check your connection and try again.',
        )
      }
      // Cancelled meanwhile: nobody has the link, so it goes without a trace.
      if (opts.signal?.aborted) {
        endServing(row.id)
        await deleteShare(db, row.id)
        opts.signal.throwIfAborted()
      }
      await refresh()
      announce({ t: 'changed' })
      return {
        id: row.id,
        link: linkFor(row),
        password: row.password,
        expiresAt: row.expiresAt,
        message: messageFor(row),
      }
    },

    async stop(id) {
      const row = await getShare(db, id)
      await deleteShare(db, id)
      tombstone(id, row?.expiresAt)
      announce({ t: 'stopped', id })
      await refresh()
    },

    async resume() {
      started = true
      await purgeEndedShares(db, now())
      // Serves every active share it reads (see refresh).
      await refresh()
    },

    refresh,

    stopServing(id) {
      endServing(id)
      void refresh()
    },

    active: () => rows,
    reconnecting: () => retrying,
    linkFor,
    messageFor,

    subscribe(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },

    dispose() {
      disposed = true
      clearTimeout(refreshTimer)
      channel?.close()
      for (const id of [...serving.keys()]) endServing(id)
      listeners.clear()
    },
  }
}
