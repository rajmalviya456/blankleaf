import { createChannelTransport } from '../share/channelTransport'
import { createPeerTransport } from '../share/peerTransport'
import { TRANSPORT_FLAG } from '../share/pickTransport'
import type { ShareTransport } from '../share/transport'
import type { Wire } from './protocol'

/**
 * How live pads travel: PeerJS normally. The same test flag as shares (see share/pickTransport)
 * keeps pads inside this browser, on a BroadcastChannel of their own.
 */
export function pickPadTransport(): ShareTransport<Wire> {
  let flag: string | null = null
  try {
    flag = localStorage.getItem(TRANSPORT_FLAG)
  } catch {
    // storage unavailable: use the default
  }
  return flag === 'channel'
    ? createChannelTransport<Wire>('blankleaf-pad-test')
    : createPeerTransport<Wire>()
}
