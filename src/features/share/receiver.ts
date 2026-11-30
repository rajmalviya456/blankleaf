/**
 * Recipient side of link sharing (spec §5.3). Pure state machine; ShareView renders it.
 *
 *   expired ← (link's expiry passed)            need-password → connecting
 *   connecting → ready | wrong-password | cooldown | stopped | expired | corrupt | too-large
 *              → waiting (sender offline; retries until expiry) | blocked | unavailable
 */
import { fromB64url, toB64url } from './b64'
import {
  decryptSnapshot,
  deriveSecrets,
  TooLargeError,
  unpackSnapshot,
  type Secrets,
  type Snapshot,
} from './crypto'
import type { ShareLinkParts } from './link'
import { isPart, isParts, isReply, MAX_CIPHERTEXT_CHARS, type Reply } from './protocol'
import { TransportError, type Conn, type ShareTransport } from './transport'

export type ReceiveState =
  | { s: 'expired' }
  | { s: 'need-password' }
  | { s: 'connecting' }
  | { s: 'waiting'; expiresAt: number }
  | { s: 'wrong-password' }
  | { s: 'cooldown'; retryAt: number }
  | { s: 'stopped' }
  | { s: 'blocked' }
  | { s: 'unavailable' }
  | { s: 'corrupt' }
  | { s: 'too-large' }
  | { s: 'ready'; snapshot: Snapshot; expiresAt: number }

export interface Receiver {
  state(): ReceiveState
  subscribe(cb: () => void): () => void
  submitPassword(pw: string): void
  retry(): void
  dispose(): void
}

export function createReceiver(o: {
  parts: ShareLinkParts
  transport: ShareTransport
  now?: () => number
  /** How often to retry while the sender is offline. */
  retryMs?: number
  connectTimeoutMs?: number
  /** Treat a sender that connects but never answers as offline after this long. */
  replyTimeoutMs?: number
}): Receiver {
  const { parts, transport } = o
  const now = o.now ?? Date.now
  const retryMs = o.retryMs ?? 4000
  const expiresAt = parts.exp * 1000
  const listeners = new Set<() => void>()
  let state: ReceiveState
  let secrets: Secrets | null = null
  let conn: Conn | null = null
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let attemptId = 0

  const set = (s: ReceiveState) => {
    if (disposed) return
    state = s
    listeners.forEach((cb) => cb())
  }
  const isExpired = () => now() >= expiresAt

  // Once the link's time is up, anything not yet received becomes "expired".
  const expiryTimer = setTimeout(
    () => {
      if (state.s !== 'ready') {
        clearTimeout(retryTimer)
        set({ s: 'expired' })
      }
    },
    Math.max(0, expiresAt - now()),
  )

  const request = (c: Conn): Promise<Reply> =>
    new Promise((resolve, reject) => {
      // A sender that connects but never answers counts as offline after a while. A note coming
      // in parts starts that wait again with each one, however slow the connection.
      const wait = () =>
        setTimeout(
          () => reject(new TransportError('offline', 'no reply')),
          o.replyTimeoutMs ?? 20_000,
        )
      let timer = wait()
      let over = false
      const heard = () => {
        clearTimeout(timer)
        timer = wait()
      }
      const done = (reply: Reply) => {
        over = true
        clearTimeout(timer)
        resolve(reply)
      }
      const fail = (e: Error) => {
        over = true
        clearTimeout(timer)
        reject(e)
      }
      let parts: { iv: string; data: (string | undefined)[]; left: number; chars: number } | null =
        null
      c.onMessage((m) => {
        if (over) return
        if (isParts(m)) {
          parts = {
            iv: m.iv,
            data: new Array<string | undefined>(m.count),
            left: m.count,
            chars: 0,
          }
          return heard()
        }
        if (isPart(m) && parts && m.i < parts.data.length) {
          parts.chars += m.data.length - (parts.data[m.i]?.length ?? 0)
          // More than any note can be: turned down before it all arrives.
          if (parts.chars > MAX_CIPHERTEXT_CHARS) return fail(new TooLargeError())
          if (parts.data[m.i] === undefined) parts.left--
          parts.data[m.i] = m.data
          c.send({ type: 'got', i: m.i })
          if (parts.left) return heard()
          return done({ type: 'share', iv: parts.iv, ciphertext: parts.data.join('') })
        }
        // A sender from before parts sends the note whole, as one reply.
        if (!isReply(m)) return
        if (m.type === 'share' && m.ciphertext.length > MAX_CIPHERTEXT_CHARS)
          return fail(new TooLargeError())
        done(m)
      })
      c.onClose(() => fail(new TransportError('offline', 'closed before replying')))
      c.send({ type: 'hello', v: 1, readToken: toB64url(secrets!.readToken), parts: true })
    })

  const attempt = async () => {
    // The page was left (Go to my notes, or StrictMode's first mount), maybe while the password
    // was still being worked out: this tab runs the app now, so connect to no one.
    if (disposed) return
    const id = ++attemptId
    clearTimeout(retryTimer)
    if (isExpired()) return set({ s: 'expired' })
    if (!secrets) return
    if (state.s !== 'waiting') set({ s: 'connecting' })
    try {
      conn?.close()
      conn = await transport.connect(secrets.peerId, o.connectTimeoutMs)
      if (id !== attemptId || disposed) return conn.close()
      const reply = await request(conn)
      conn.close()
      conn = null
      if (id !== attemptId) return
      switch (reply.type) {
        case 'share':
          try {
            const plain = await decryptSnapshot(
              secrets,
              fromB64url(reply.iv),
              fromB64url(reply.ciphertext),
            )
            set({ s: 'ready', snapshot: await unpackSnapshot(plain), expiresAt })
          } catch (e) {
            set({ s: e instanceof TooLargeError ? 'too-large' : 'corrupt' })
          }
          return
        case 'denied':
          // Without a password there's nothing to get wrong: the sender doesn't know this link.
          if (!parts.hasPassword) return set({ s: 'corrupt' })
          secrets = null
          return set({ s: 'wrong-password' })
        case 'wait':
          // A sender from before shares without a password skipped the cool-down: wait it out,
          // still opening, rather than ask for a password the link doesn't have.
          if (!parts.hasPassword) {
            const ms = Math.max(retryMs, reply.retryInMs || 0)
            retryTimer = setTimeout(() => void attempt(), Math.min(ms, expiresAt - now()))
            return
          }
          secrets = null
          return set({ s: 'cooldown', retryAt: now() + reply.retryInMs })
        case 'expired':
          return set({ s: 'expired' })
        case 'stopped':
          return set({ s: 'stopped' })
      }
    } catch (e) {
      // A newer attempt took over, or the page was left mid-way: this one ends quietly, with
      // no retry.
      if (id !== attemptId || disposed) return
      if (e instanceof TooLargeError) {
        conn?.close()
        conn = null
        return set({ s: 'too-large' })
      }
      const kind = e instanceof TransportError ? e.kind : 'unavailable'
      if (kind === 'offline') {
        if (isExpired()) return set({ s: 'expired' })
        set({ s: 'waiting', expiresAt })
        retryTimer = setTimeout(() => void attempt(), retryMs)
      } else set({ s: kind === 'blocked' ? 'blocked' : 'unavailable' })
    }
  }

  const start = async (password: string | null) => {
    set({ s: 'connecting' })
    secrets = await deriveSecrets(parts.key, parts.exp, password)
    await attempt()
  }

  if (isExpired()) state = { s: 'expired' }
  else if (parts.hasPassword) state = { s: 'need-password' }
  else {
    state = { s: 'connecting' }
    void start(null)
  }

  return {
    state: () => state,
    subscribe(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    submitPassword(pw) {
      if (isExpired()) return set({ s: 'expired' })
      void start(pw)
    },
    retry() {
      if (secrets) void attempt()
      else if (!parts.hasPassword) void start(null)
      else set({ s: 'need-password' })
    },
    dispose() {
      disposed = true
      clearTimeout(retryTimer)
      clearTimeout(expiryTimer)
      conn?.close()
      listeners.clear()
    },
  }
}
