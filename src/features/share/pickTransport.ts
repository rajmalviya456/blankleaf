import { readLocal } from '../../lib/safeStorage'
import { createChannelTransport } from './channelTransport'
import { createPeerTransport } from './peerTransport'
import type { ShareTransport } from './transport'

export const TRANSPORT_FLAG = 'blankleaf:share-transport'

/**
 * PeerJS normally. End-to-end tests set localStorage[TRANSPORT_FLAG] = 'channel' to keep
 * sharing inside the browser (two tabs, no network). Harmless if set by anyone else:
 * it only makes sharing local to this browser.
 */
export function pickTransport(): ShareTransport {
  // Storage unavailable: the default.
  const flag = readLocal(TRANSPORT_FLAG)
  return flag === 'channel' ? createChannelTransport() : createPeerTransport()
}
