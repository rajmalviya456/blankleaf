/**
 * Production transport: WebRTC data channels via PeerJS's free public signaling server.
 * The signaling server only introduces the two browsers (peer ids, IPs); every message
 * travels directly between them over an encrypted data channel.
 */
import type { DataConnection, Peer as PeerType } from 'peerjs'
import type { Message } from './protocol'
import {
  ConnHandlers,
  LostSignal,
  TransportError,
  type Conn,
  type ShareTransport,
} from './transport'

type PeerCtor = typeof PeerType

let peerCtor: Promise<PeerCtor> | null = null
const loadPeer = () =>
  (peerCtor ??= import('peerjs').then(
    (m) => m.Peer,
    (e: unknown) => {
      // A failed download (a flaky phone connection) mustn't stick: "Try again" fetches it again.
      peerCtor = null
      throw e
    },
  ))

function errorKind(type: string | undefined): TransportError['kind'] {
  switch (type) {
    case 'peer-unavailable':
      return 'offline'
    case 'unavailable-id':
      return 'taken'
    case 'webrtc':
    case 'negotiation-failed':
      return 'blocked'
    default:
      return 'unavailable'
  }
}

/**
 * Messages travel as JSON text, which PeerJS passes on as it arrives ('raw'). Its default,
 * BinaryPack, unpacks every message before Blankleaf sees it and trusts the sizes a message
 * claims: five bytes from anyone with the link could freeze the sender's window.
 */
const SERIALIZATION = 'raw'
/** Far longer than any message Blankleaf sends (a part of a note is 16 KB): dropped unread. */
const MAX_MESSAGE_CHARS = 64 * 1024

/** A message as sent, or undefined for anything else. */
function read(d: unknown): unknown {
  if (typeof d !== 'string' || d.length > MAX_MESSAGE_CHARS) return undefined
  try {
    return JSON.parse(d)
  } catch {
    return undefined
  }
}

/** `dc` as a Conn to `remoteId`: the id dialed, or the caller's id as the server reports it. */
function wrap<Out>(dc: DataConnection, remoteId: string): Conn<Out> {
  const h = new ConnHandlers()
  dc.on('data', (d) => {
    const m = read(d)
    if (m !== undefined) h.deliver(m)
  })
  dc.on('close', () => h.fireClose())
  dc.on('error', () => h.fireClose())
  dc.on('iceStateChanged', (s) => {
    if (s === 'failed' || s === 'disconnected' || s === 'closed') h.fireClose()
  })
  return {
    remoteId,
    send: (m) => {
      if (dc.open) void dc.send(JSON.stringify(m))
    },
    onMessage: h.onMessage,
    onClose: h.onClose,
    close: () => dc.close(),
  }
}

/** Wait for a fresh Peer to register with the signaling server. */
function opened(peer: PeerType): Promise<void> {
  return new Promise((resolve, reject) => {
    peer.once('open', () => resolve())
    peer.once('error', (e) => reject(new TransportError(errorKind(e.type), e.message)))
  })
}

/** `p`, unless `ms` pass first: then it fails as `kind`. */
function inTime<T>(p: Promise<T>, ms: number, kind: TransportError['kind']): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TransportError(kind, 'timed out')), ms)
    void p.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/**
 * A Peer registered with the signaling server (as `id`, or under an id the server picks) within
 * `ms`, PeerJS's download included. A server that never answers fails it as 'unavailable' rather
 * than keeping things waiting for good, and the half-made Peer is let go of.
 */
async function registered(id: string | null, ms: number): Promise<PeerType> {
  const deadline = Date.now() + ms
  const Peer = await inTime(loadPeer(), ms, 'unavailable')
  const peer = id ? new Peer(id) : new Peer()
  try {
    await inTime(opened(peer), Math.max(0, deadline - Date.now()), 'unavailable')
  } catch (e) {
    peer.destroy()
    throw e
  }
  return peer
}

/**
 * Connect to `peerId` from `peer`, a Peer registered as a host, so the other end sees the host's
 * id. The Peer stays registered whatever happens: only this connection is given up on failure.
 */
function dialFrom<Out>(peer: PeerType, peerId: string, timeoutMs: number): Promise<Conn<Out>> {
  return new Promise<Conn<Out>>((resolve, reject) => {
    if (peer.destroyed || peer.disconnected) return reject(new TransportError('unavailable'))
    let done = false
    let iceStarted = false
    const settle = () => {
      done = true
      clearTimeout(timer)
      peer.off('error', onPeerError)
      peer.off('close', onPeerClose)
    }
    const fail = (kind: TransportError['kind']) => {
      if (done) return
      settle()
      dc.close()
      reject(new TransportError(kind))
    }
    // A missing id is reported on the Peer, not the connection: only ours counts here.
    const missing = `Could not connect to peer ${peerId}`
    const onPeerError = (e: { type?: string; message?: string }) => {
      if (e.type === 'peer-unavailable' && e.message === missing) fail('offline')
    }
    // The host stopped or lost its id: PeerJS closes an unopened connection without a word.
    const onPeerClose = () => fail('unavailable')
    const timer = setTimeout(() => fail(iceStarted ? 'blocked' : 'offline'), timeoutMs)
    peer.on('error', onPeerError)
    peer.on('close', onPeerClose)
    const dc = peer.connect(peerId, { reliable: true, serialization: SERIALIZATION })
    dc.on('iceStateChanged', (s) => {
      iceStarted = true
      if (s === 'failed') fail('blocked')
    })
    dc.on('error', (e) => fail(errorKind(e.type)))
    dc.on('close', () => fail('offline'))
    dc.on('open', () => {
      if (done) return
      settle()
      resolve(wrap<Out>(dc, peerId))
    })
  })
}

export function createPeerTransport<Out = Message>(
  o: {
    /** How long sharing waits for the signaling server to take its peer id. */
    hostTimeoutMs?: number
  } = {},
): ShareTransport<Out> {
  return {
    async host(peerId, onConn) {
      // Given up in time if the signaling server never answers: the share host tries again.
      const peer = await registered(peerId, o.hostTimeoutMs ?? 15_000)
      peer.on('connection', (dc) => {
        // Hung up on before its first message: PeerJS would unpack those itself (see SERIALIZATION).
        if (dc.serialization !== SERIALIZATION) return dc.close()
        dc.on('open', () => onConn(wrap<Out>(dc, dc.peer)))
      })
      // Keep the registration alive if the signaling socket drops, backing off (1s → 60s)
      // so an offline laptop doesn't hammer the signaling server.
      let backoff = 1000
      let retry: ReturnType<typeof setTimeout> | undefined
      peer.on('open', () => (backoff = 1000))
      peer.on('disconnected', () => {
        clearTimeout(retry)
        retry = setTimeout(() => {
          if (!peer.destroyed) peer.reconnect()
        }, backoff)
        backoff = Math.min(backoff * 2, 60_000)
      })
      // Lost for good: someone else registered the id while the socket was down (PeerJS would
      // retry it forever), or the Peer was destroyed without stop(). A dropped socket isn't.
      const lost = new LostSignal()
      const loseIt = () => {
        lost.fire()
        peer.destroy()
        clearTimeout(retry)
      }
      peer.on('error', (e) => {
        if (e.type === 'unavailable-id') loseIt()
      })
      peer.on('close', loseIt)
      return {
        stop: () => {
          lost.cancel()
          clearTimeout(retry)
          peer.destroy()
        },
        onLost: lost.on,
        // From the hosted Peer, so the other end sees this host's id; destroying the Peer
        // on stop closes these connections too.
        connect: (target, timeoutMs = 15_000) => dialFrom<Out>(peer, target, timeoutMs),
      }
    },

    async connect(peerId, timeoutMs = 15_000) {
      // One time limit for all of it, the signaling server included: a step that never answers
      // mustn't leave the page opening for good, with no Try again.
      const deadline = Date.now() + timeoutMs
      const peer = await registered(null, timeoutMs)
      return new Promise<Conn<Out>>((resolve, reject) => {
        let done = false
        const fail = (kind: TransportError['kind']) => {
          if (done) return
          done = true
          clearTimeout(timer)
          peer.destroy()
          reject(new TransportError(kind))
        }
        // No answer in time: the sender is offline or a firewall blocked the connection.
        const timer = setTimeout(
          () => fail(iceStarted ? 'blocked' : 'offline'),
          Math.max(0, deadline - Date.now()),
        )
        let iceStarted = false
        peer.on('error', (e) => fail(errorKind(e.type)))
        const dc = peer.connect(peerId, { reliable: true, serialization: SERIALIZATION })
        dc.on('iceStateChanged', (s) => {
          iceStarted = true
          if (s === 'failed') fail('blocked')
        })
        dc.on('open', () => {
          if (done) return
          done = true
          clearTimeout(timer)
          const conn = wrap<Out>(dc, peerId)
          conn.onClose(() => peer.destroy())
          resolve(conn)
        })
      })
    },
  }
}
