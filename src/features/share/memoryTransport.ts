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

/** In-process transport for tests: one registry per factory call. */
export function createMemoryTransport<Out = Message>(): TestTransport<Out> {
  type Entry = { onConn: (c: Conn<Out>) => void; conns: Set<() => void>; lost: LostSignal }
  const hosts = new Map<string, Entry>()

  /** A connected pair: [the dialer's end, the acceptor's end, close both]. */
  const pair = (from: string, to: string): [Conn<Out>, Conn<Out>, () => void] => {
    const a = new ConnHandlers()
    const b = new ConnHandlers()
    const closeBoth = () => {
      a.fireClose()
      b.fireClose()
    }
    const side = (self: ConnHandlers, other: ConnHandlers, remoteId: string): Conn<Out> => ({
      remoteId,
      send: (m) => {
        if (self.closed) return
        const copy = JSON.parse(JSON.stringify(m))
        queueMicrotask(() => other.deliver(copy))
      },
      onMessage: self.onMessage,
      onClose: self.onClose,
      close: () => queueMicrotask(closeBoth),
    })
    return [side(a, b, to), side(b, a, from), closeBoth]
  }

  /** Dial `peerId` as `from`; `owner` is the dialer's own host, if it hosts one. */
  const dial = async (from: string, peerId: string, owner?: Entry): Promise<Conn<Out>> => {
    await Promise.resolve()
    if (owner && hosts.get(from) !== owner) throw new TransportError('unavailable')
    const entry = hosts.get(peerId)
    if (!entry) throw new TransportError('offline')
    const [client, server, close] = pair(from, peerId)
    entry.conns.add(close)
    owner?.conns.add(close)
    entry.onConn(server)
    return client
  }

  return {
    async host(peerId, onConn) {
      if (hosts.has(peerId)) throw new TransportError('taken')
      const entry: Entry = { onConn, conns: new Set(), lost: new LostSignal() }
      hosts.set(peerId, entry)
      let stopped = false
      const host: Host<Out> = {
        stop() {
          if (stopped) return
          stopped = true
          entry.lost.cancel()
          if (hosts.get(peerId) === entry) hosts.delete(peerId)
          entry.conns.forEach((close) => close())
        },
        connect: (target) => dial(peerId, target, entry),
        onLost: entry.lost.on,
      }
      return host
    },
    connect: (peerId) => dial(anonymousId(), peerId),
    evict(peerId) {
      const entry = hosts.get(peerId)
      if (!entry) return
      hosts.delete(peerId)
      queueMicrotask(() => entry.lost.fire())
    },
  }
}
