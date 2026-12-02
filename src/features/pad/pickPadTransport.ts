import { createChannelTransport } from '../share/channelTransport'
import { createPeerTransport } from '../share/peerTransport'
import { TRANSPORT_FLAG } from '../share/pickTransport'
import type { ShareTransport } from '../share/transport'
import type { Wire } from './protocol'

/** A transport whose code downloads the first time it's used. */
function lazyTransport(load: () => Promise<ShareTransport<Wire>>): ShareTransport<Wire> {
  let loaded: Promise<ShareTransport<Wire>> | null = null
  const get = () => (loaded ??= load())
  return {
    host: async (peerId, onConn) => (await get()).host(peerId, onConn),
    connect: async (peerId, timeoutMs) => (await get()).connect(peerId, timeoutMs),
  }
}

/**
 * How live pads travel: PeerJS normally. The same test flag as shares (see share/pickTransport)
 * keeps pads inside this browser, on a BroadcastChannel of their own ('channel'), or relays
 * them between browser contexts through the end-to-end test ('bridge', see bridgeTransport).
 */
export function pickPadTransport(): ShareTransport<Wire> {
  let flag: string | null = null
  try {
    flag = localStorage.getItem(TRANSPORT_FLAG)
  } catch {
    // storage unavailable: use the default
  }
  if (flag === 'channel') return createChannelTransport<Wire>('blankleaf-pad-test')
  if (flag === 'bridge')
    return lazyTransport(() => import('./bridgeTransport').then((m) => m.createBridgeTransport()))
  return createPeerTransport<Wire>()
}
