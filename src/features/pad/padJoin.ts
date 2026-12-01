/**
 * Getting a pad for the first time (spec §6.2): a short-lived session that waits for the first
 * full copy of the pad from anyone in it (or a close, an error, or giving up), then hangs up. The
 * pad host stores that copy and goes on in an ordinary session of its own.
 */
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { Conn, Host, ShareTransport } from '../share/transport'
import { colorFor } from './colors'
import { checkProof, type PadSecrets } from './crypto'
import { padMeta } from './doc'
import type { PadLinkParts } from './link'
import type { Wire } from './protocol'
import { createPadSession, type PadStatus } from './session'

export type JoinFailure =
  | 'wrong-password'
  | 'cooldown'
  | 'closed'
  | 'expired'
  | 'full'
  | 'blocked'
  | 'unavailable'
  | 'too-large'
  | 'corrupt'

export type FetchResult = { ok: true; state: Uint8Array } | { ok: false; reason: JoinFailure }

export interface FetchOptions {
  secrets: PadSecrets
  parts: PadLinkParts
  transport: ShareTransport<Wire>
  name: string
  now?: () => number
  signal?: AbortSignal
  /** How it's going while it waits: connecting, waiting for someone, full, offline. */
  onStatus?: (s: PadStatus) => void
}

/**
 * The transport as the session sees it, also checking each join proof that comes in, as the
 * session will: a proof that doesn't check out means this browser's password is wrong (or the
 * other end's is, which in a pad of people with the same link is the same thing).
 */
function watchProofs(
  t: ShareTransport<Wire>,
  secrets: PadSecrets,
  onProof: (ok: boolean) => void,
): ShareTransport<Wire> {
  const watch = (c: Conn<Wire>, myId: string, dialer: boolean): Conn<Wire> => {
    let mine: string | null = null
    let theirs: string | null = null
    return {
      remoteId: c.remoteId,
      send(m) {
        if (m.type === 'hi' && mine === null) mine = m.nonce
        c.send(m)
      },
      onMessage(cb) {
        c.onMessage((m) => {
          const w = m as Partial<Wire> | null
          if (w?.type === 'hi' && typeof w.nonce === 'string' && theirs === null) theirs = w.nonce
          if (w?.type === 'proof' && typeof w.proof === 'string' && mine && theirs) {
            const params = { dialer, myId, theirId: c.remoteId, mine, theirs }
            void checkProof(secrets, w.proof, params).then(onProof, () => onProof(false))
          }
          cb(m)
        })
      },
      onClose: (cb) => c.onClose(cb),
      close: () => c.close(),
    }
  }
  return {
    async host(id, onConn) {
      const h = await t.host(id, (c) => onConn(watch(c, id, false)))
      const host: Host<Wire> = {
        stop: () => h.stop(),
        onLost: (cb) => h.onLost(cb),
        connect: async (peerId, ms) => watch(await h.connect(peerId, ms), id, true),
      }
      return host
    },
    connect: (peerId, ms) => t.connect(peerId, ms),
  }
}

/** Resolves with the pad's encoded state, or why not. Rejects with an AbortError if `signal` aborts. */
export function fetchPad(o: FetchOptions): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(abortError(o.signal))
    const doc = new Y.Doc()
    const awareness = new Awareness(doc)
    awareness.setLocalStateField('user', { name: o.name, color: colorFor(awareness.clientID) })
    let over = false
    let proven = false

    const finish = (r: FetchResult | Error) => {
      if (over) return
      over = true
      session.stop()
      unsubscribe()
      doc.off('update', onUpdate)
      o.signal?.removeEventListener('abort', onAbort)
      const state = Y.encodeStateAsUpdate(doc)
      awareness.destroy()
      doc.destroy()
      if (r instanceof Error) return reject(r)
      resolve(r.ok ? { ok: true, state } : r)
    }

    const onAbort = () => finish(abortError(o.signal!))
    o.signal?.addEventListener('abort', onAbort)

    // A whole copy has come: it holds the pad's meta, and nothing it builds on is missing.
    const onUpdate = (_u: Uint8Array, origin: unknown) => {
      if (origin === null || origin === undefined) return
      const { pendingStructs, pendingDs } = doc.store
      if (pendingStructs === null && pendingDs === null && padMeta(doc).has('title'))
        finish({ ok: true, state: new Uint8Array() })
    }
    doc.on('update', onUpdate)

    const session = createPadSession({
      secrets: o.secrets,
      parts: o.parts,
      doc,
      awareness,
      transport: watchProofs(o.transport, o.secrets, (ok) => {
        if (ok) proven = true
        else if (!proven) finish({ ok: false, reason: 'wrong-password' })
      }),
      priority: () => 'active',
      now: o.now,
      onClosed: (c) => finish({ ok: false, reason: c === 'expired' ? 'expired' : 'closed' }),
      onTooLarge: () => finish({ ok: false, reason: 'too-large' }),
    })
    const unsubscribe = session.subscribe(() => {
      const s = session.status()
      if (!over) o.onStatus?.(s)
      if (s.s === 'blocked' || s.s === 'unavailable' || s.s === 'expired' || s.s === 'too-large')
        finish({ ok: false, reason: s.s })
      else if (s.s === 'closed') finish({ ok: false, reason: 'closed' })
    })
    session.start().catch(() => finish({ ok: false, reason: 'unavailable' }))
  })
}

const abortError = (signal: AbortSignal): Error =>
  signal.reason instanceof Error ? signal.reason : new DOMException('Join aborted', 'AbortError')
