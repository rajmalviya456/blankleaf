import type { Message } from './protocol'

/**
 * One live connection between two browsers. `Out` is what this side sends: share messages by
 * default, pad wire messages for live pads. What arrives is unknown until it's validated.
 */
export interface Conn<Out = Message> {
  /**
   * The peer id of the other end as the transport knows it, never as the other end claims it:
   * the id dialed on the dialing side, the caller's registered id on the accepting side
   * (`anon-…`, unique per connection, when the caller dialed without hosting an id).
   * PeerJS's signaling server vouches for it. The BroadcastChannel transport (same origin,
   * end-to-end tests only) takes the id the caller posts on trust.
   */
  readonly remoteId: string
  send(msg: Out): void
  onMessage(cb: (msg: unknown) => void): void
  onClose(cb: () => void): void
  close(): void
}

/** A registered peer id that accepts connections and can dial out as itself. */
export interface Host<Out = Message> {
  stop(): void
  /**
   * Connect to `peerId` from this host's id, so the other end sees it as `remoteId`.
   * Rejects 'offline', 'blocked' or 'unavailable' (also once stopped). Stopping the host
   * closes the connections it dialed.
   */
  connect(peerId: string, timeoutMs?: number): Promise<Conn<Out>>
  /**
   * `cb` runs once if the id is lost for good while hosted: the signaling server gave it to
   * someone else, or the registration ended without stop(). The host can't dial or be reached
   * any more; stop() still closes its connections. A dropped signaling socket that comes back
   * is not lost: connections already open don't need it.
   */
  onLost(cb: () => void): void
}

export type TransportErrorKind = 'offline' | 'blocked' | 'unavailable' | 'taken'

export class TransportError extends Error {
  readonly kind: TransportErrorKind
  constructor(kind: TransportErrorKind, message: string = kind) {
    super(message)
    this.kind = kind
  }
}

/** How share messages travel. PeerJS in production; in-memory / BroadcastChannel in tests. */
export interface ShareTransport<Out = Message> {
  /** Register `peerId` and accept connections. Rejects 'taken' or 'unavailable'. */
  host(peerId: string, onConn: (c: Conn<Out>) => void): Promise<Host<Out>>
  /** Connect to `peerId` without an id of our own. Rejects 'offline', 'blocked' or 'unavailable'. */
  connect(peerId: string, timeoutMs?: number): Promise<Conn<Out>>
}

/** A transport for tests that can make its broker forget a registration. */
export interface TestTransport<Out = Message> extends ShareTransport<Out> {
  /**
   * As if the signaling server gave `peerId` away: the id is free to host again, and its host
   * is told it's lost (soon after, not during this call). Its connections stay open until it stops.
   */
  evict(peerId: string): void
}

/** Runs callbacks once, if `fire` comes before `cancel`; late ones run at once. */
export class LostSignal {
  private cbs: (() => void)[] = []
  private state: 'live' | 'lost' | 'stopped' = 'live'
  on = (cb: () => void) => {
    if (this.state === 'lost') cb()
    else if (this.state === 'live') this.cbs.push(cb)
  }
  fire() {
    if (this.state !== 'live') return
    this.state = 'lost'
    this.cbs.splice(0).forEach((cb) => cb())
  }
  cancel() {
    if (this.state === 'live') this.state = 'stopped'
    this.cbs = []
  }
}

/** A fresh id for a connection from a dialer that hosts no id of its own. */
export const anonymousId = () => `anon-${crypto.randomUUID()}`

/** Small helper used by the transports: queues callbacks until they are registered. */
export class ConnHandlers {
  private msgCbs: ((m: unknown) => void)[] = []
  private closeCbs: (() => void)[] = []
  private backlog: unknown[] = []
  closed = false
  onMessage = (cb: (m: unknown) => void) => {
    this.msgCbs.push(cb)
    const queued = this.backlog.splice(0)
    for (const m of queued) cb(m)
  }
  onClose = (cb: () => void) => {
    if (this.closed) cb()
    else this.closeCbs.push(cb)
  }
  deliver(m: unknown) {
    if (this.closed) return
    if (this.msgCbs.length) this.msgCbs.forEach((cb) => cb(m))
    else this.backlog.push(m)
  }
  fireClose() {
    if (this.closed) return
    this.closed = true
    this.closeCbs.splice(0).forEach((cb) => cb())
  }
}
