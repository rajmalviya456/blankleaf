/**
 * A transport for end-to-end tests that reaches other browser contexts (separate IndexedDB,
 * so separate participants), which a BroadcastChannel can't. The Playwright test plays the
 * signaling server: it installs `window.__blankleafBridge` (with `exposeBinding`) and relays
 * between pages, handing events back through `window.__blankleafBridgeDeliver`. Enabled with
 * localStorage['blankleaf:share-transport'] = 'bridge' (see pickPadTransport), and downloaded
 * only then. Without the test's bridge every call fails as 'unavailable'.
 */
import type { Wire } from './protocol'
import {
  ConnHandlers,
  LostSignal,
  TransportError,
  type Conn,
  type Host,
  type ShareTransport,
} from '../share/transport'

/** What a page asks the test's relay. `me` names this page's transport (a reload is new). */
export type BridgeCall =
  | { op: 'register'; me: string; peerId: string }
  | { op: 'unregister'; me: string; peerId: string }
  /** Dial `to` as `from` (an id this page hosts), or as a fresh anonymous id when null. */
  | { op: 'connect'; me: string; connId: string; from: string | null; to: string }
  | { op: 'send'; me: string; connId: string; payload: unknown }
  | { op: 'close'; me: string; connId: string }

/** What the relay answers: register 'ok' | 'taken', connect 'ok' | 'offline' | 'unavailable'. */
export type BridgeAnswer = 'ok' | 'taken' | 'offline' | 'unavailable' | null

/**
 * What the relay hands a page. `from` on 'open' is the caller's id as the relay knows it (the
 * id it hosts, or the anonymous id the relay gave it), never as the caller claims it.
 */
export type BridgeEvent =
  | { k: 'open'; me: string; to: string; connId: string; from: string }
  | { k: 'msg'; me: string; connId: string; payload: unknown }
  | { k: 'close'; me: string; connId: string }

declare global {
  interface Window {
    __blankleafBridge?: (call: BridgeCall) => Promise<BridgeAnswer>
    __blankleafBridgeDeliver?: (events: BridgeEvent[]) => void
  }
}

export function createBridgeTransport<Out = Wire>(): ShareTransport<Out> {
  const me = crypto.randomUUID()
  type Hosted = {
    lost: LostSignal
    onConn: (c: Conn<Out>) => void
    /** Connections accepted and dialed as this id, closed when it stops. */
    conns: Map<string, ConnHandlers>
  }
  const hosted = new Map<string, Hosted>()
  const conns = new Map<string, ConnHandlers>()

  const call = async (c: BridgeCall): Promise<BridgeAnswer> => {
    const bridge = window.__blankleafBridge
    if (!bridge) throw new TransportError('unavailable', 'No test bridge in this page')
    return bridge(c)
  }
  /** Fire and forget: a page closing meanwhile has nobody left to tell. */
  const tell = (c: BridgeCall) => void call(c).catch(() => {})

  const makeConn = (connId: string, h: ConnHandlers, remoteId: string): Conn<Out> => ({
    remoteId,
    send: (payload) => {
      if (!h.closed) tell({ op: 'send', me, connId, payload })
    },
    onMessage: h.onMessage,
    onClose: h.onClose,
    close: () => {
      if (h.closed) return
      conns.delete(connId)
      tell({ op: 'close', me, connId })
      h.fireClose()
    },
  })

  window.__blankleafBridgeDeliver = (events) => {
    for (const e of events) {
      if (e.me !== me) continue
      switch (e.k) {
        case 'open': {
          const host = hosted.get(e.to)
          if (!host) {
            tell({ op: 'close', me, connId: e.connId })
            break
          }
          const h = new ConnHandlers()
          conns.set(e.connId, h)
          host.conns.set(e.connId, h)
          host.onConn(makeConn(e.connId, h, e.from))
          break
        }
        case 'msg':
          conns.get(e.connId)?.deliver(e.payload)
          break
        case 'close': {
          const h = conns.get(e.connId)
          conns.delete(e.connId)
          h?.fireClose()
          break
        }
      }
    }
  }

  /** Dial `to` as `from` (or anonymously); `owner` is the dialer's own host, if it hosts one. */
  const dial = async (from: string | null, to: string, owner?: Hosted): Promise<Conn<Out>> => {
    const connId = crypto.randomUUID()
    // Known before the relay answers: the other end may reply before the answer arrives.
    const h = new ConnHandlers()
    conns.set(connId, h)
    let answer: BridgeAnswer
    try {
      answer = await call({ op: 'connect', me, connId, from, to })
    } catch (e) {
      conns.delete(connId)
      throw e
    }
    if (answer !== 'ok' || h.closed) {
      conns.delete(connId)
      throw new TransportError(answer === 'offline' ? 'offline' : 'unavailable')
    }
    if (owner && from !== null) {
      if (hosted.get(from) !== owner) {
        const conn = makeConn(connId, h, to)
        conn.close()
        throw new TransportError('unavailable')
      }
      owner.conns.set(connId, h)
    }
    return makeConn(connId, h, to)
  }

  return {
    async host(peerId, onConn) {
      if (hosted.has(peerId)) throw new TransportError('taken')
      // Here before the relay answers, so a call that comes at once finds it.
      const entry: Hosted = { onConn, conns: new Map(), lost: new LostSignal() }
      hosted.set(peerId, entry)
      let answer: BridgeAnswer
      try {
        answer = await call({ op: 'register', me, peerId })
      } catch (e) {
        if (hosted.get(peerId) === entry) hosted.delete(peerId)
        throw e
      }
      if (answer !== 'ok') {
        if (hosted.get(peerId) === entry) hosted.delete(peerId)
        throw new TransportError(answer === 'taken' ? 'taken' : 'unavailable')
      }
      let stopped = false
      const host: Host<Out> = {
        onLost: entry.lost.on,
        stop() {
          if (stopped) return
          stopped = true
          entry.lost.cancel()
          if (hosted.get(peerId) === entry) hosted.delete(peerId)
          tell({ op: 'unregister', me, peerId })
          for (const [connId, h] of entry.conns) {
            if (h.closed) continue
            conns.delete(connId)
            tell({ op: 'close', me, connId })
            h.fireClose()
          }
          entry.conns.clear()
        },
        async connect(target) {
          if (stopped || hosted.get(peerId) !== entry) throw new TransportError('unavailable')
          return dial(peerId, target, entry)
        },
      }
      return host
    },
    connect: (peerId) => dial(null, peerId),
  }
}
