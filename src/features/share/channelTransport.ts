import type { Message } from './protocol'
import {
  ConnHandlers,
  TransportError,
  anonymousId,
  LostSignal,
  type Conn,
  type Host,
  type TestTransport,
} from './transport'

type Envelope =
  | { k: 'probe'; peerId: string; probe: string }
  | { k: 'taken'; probe: string }
  | { k: 'open'; peerId: string; connId: string; from: string }
  | { k: 'accept'; connId: string }
  | { k: 'msg'; connId: string; to: 'host' | 'client'; payload: unknown }
  | { k: 'close'; connId: string }

/**
 * BroadcastChannel transport: lets two tabs of the same origin talk without a network.
 * Used for end-to-end tests (enabled with a localStorage flag, see pickTransport).
 * Like BroadcastChannel itself, one instance can't reach ids it hosts itself.
 */
export function createChannelTransport<Out = Message>(
  name = 'blankleaf-share-test',
): TestTransport<Out> {
  type Hosted = {
    lost: LostSignal
    onConn: (c: Conn<Out>) => void
    conns: Map<string, ConnHandlers>
    /** Connections this host dialed, closed when it stops. */
    dialed: Map<string, ConnHandlers>
  }
  const ch = new BroadcastChannel(name)
  const hosted = new Map<string, Hosted>()
  const clients = new Map<string, ConnHandlers>()
  const waiters = new Map<string, () => void>()
  const post = (e: Envelope) => ch.postMessage(e)

  const makeConn = (
    connId: string,
    h: ConnHandlers,
    to: 'host' | 'client',
    remoteId: string,
  ): Conn<Out> => ({
    remoteId,
    send: (payload) => {
      if (!h.closed) post({ k: 'msg', connId, to, payload })
    },
    onMessage: h.onMessage,
    onClose: h.onClose,
    close: () => {
      post({ k: 'close', connId })
      h.fireClose()
    },
  })

  ch.onmessage = (ev: MessageEvent<Envelope>) => {
    const e = ev.data
    switch (e.k) {
      case 'probe':
        if (hosted.has(e.peerId)) post({ k: 'taken', probe: e.probe })
        break
      case 'taken':
        waiters.get(e.probe)?.()
        break
      case 'open': {
        const host = hosted.get(e.peerId)
        if (!host) break
        const h = new ConnHandlers()
        host.conns.set(e.connId, h)
        post({ k: 'accept', connId: e.connId })
        host.onConn(makeConn(e.connId, h, 'client', e.from))
        break
      }
      case 'accept':
        waiters.get(e.connId)?.()
        break
      case 'msg': {
        if (e.to === 'client') clients.get(e.connId)?.deliver(e.payload)
        else for (const host of hosted.values()) host.conns.get(e.connId)?.deliver(e.payload)
        break
      }
      case 'close':
        clients.get(e.connId)?.fireClose()
        for (const host of hosted.values()) host.conns.get(e.connId)?.fireClose()
        break
    }
  }

  const waitFor = (id: string, ms: number) =>
    new Promise<boolean>((resolve) => {
      const t = setTimeout(() => {
        waiters.delete(id)
        resolve(false)
      }, ms)
      waiters.set(id, () => {
        clearTimeout(t)
        waiters.delete(id)
        resolve(true)
      })
    })

  /** Dial `peerId` as `from`; `owner` is the dialer's own host, if it hosts one. */
  const dial = async (
    from: string,
    peerId: string,
    timeoutMs: number,
    owner?: Hosted,
  ): Promise<Conn<Out>> => {
    const connId = crypto.randomUUID()
    const h = new ConnHandlers()
    clients.set(connId, h)
    const accepted = waitFor(connId, timeoutMs)
    post({ k: 'open', peerId, connId, from })
    if (!(await accepted)) {
      clients.delete(connId)
      throw new TransportError('offline')
    }
    const conn = makeConn(connId, h, 'host', peerId)
    if (owner) {
      if (hosted.get(from) !== owner) {
        conn.close()
        throw new TransportError('unavailable')
      }
      owner.dialed.set(connId, h)
    }
    return conn
  }

  return {
    async host(peerId, onConn) {
      if (hosted.has(peerId)) throw new TransportError('taken')
      const probe = crypto.randomUUID()
      const answered = waitFor(probe, 100)
      post({ k: 'probe', peerId, probe })
      if (await answered) throw new TransportError('taken')
      const entry: Hosted = { onConn, conns: new Map(), dialed: new Map(), lost: new LostSignal() }
      hosted.set(peerId, entry)
      let stopped = false
      const host: Host<Out> = {
        onLost: entry.lost.on,
        stop() {
          if (stopped) return
          stopped = true
          entry.lost.cancel()
          if (hosted.get(peerId) === entry) hosted.delete(peerId)
          for (const [connId, h] of [...entry.conns, ...entry.dialed]) {
            post({ k: 'close', connId })
            h.fireClose()
          }
        },
        async connect(target, timeoutMs = 3000) {
          if (hosted.get(peerId) !== entry) throw new TransportError('unavailable')
          return dial(peerId, target, timeoutMs, entry)
        },
      }
      return host
    },
    connect: (peerId, timeoutMs = 3000) => dial(anonymousId(), peerId, timeoutMs),
    evict(peerId) {
      const entry = hosted.get(peerId)
      if (!entry) return
      hosted.delete(peerId)
      queueMicrotask(() => entry.lost.fire())
    },
  }
}
