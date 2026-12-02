/**
 * Who is in a live pad and how it's doing, for the status bar, the people list and the
 * announcer. Part of the pad UI chunk (padUi.ts), which the start-up code downloads the first
 * time a pad note shows; it only reads the pad host once something else has loaded it (spec
 * §7.6), so Yjs and PeerJS are never pulled in from here.
 */
import { useSyncExternalStore } from 'react'
import type { NotePad } from '../../domain/types'
import type { PadHost } from './padHost'
import { getPadHost, subscribePadHost } from './padStore'
import type { PadPeer, PadStatus } from './session'

const NO_PEERS: PadPeer[] = []
const noSubscription = () => () => {}

export interface PadPresence {
  host: PadHost | null
  /** Null until the pad host has loaded, and for a note that isn't a pad. */
  status: PadStatus | null
  /** Everyone in the pad, this browser first; empty until the host has loaded. */
  peers: PadPeer[]
}

/** The pad's status and people as the host reports them, re-rendering as they change. */
export function usePadPresence(noteId: string | null): PadPresence {
  const host = useSyncExternalStore(subscribePadHost, getPadHost)
  const subscribe = host && noteId ? host.subscribe : noSubscription
  // The host hands back the same status and list until something changes.
  const status = useSyncExternalStore(subscribe, () =>
    host && noteId ? host.status(noteId) : null,
  )
  const peers = useSyncExternalStore(subscribe, () =>
    host && noteId ? host.peers(noteId) : NO_PEERS,
  )
  return { host, status, peers }
}

/**
 * How many people are here, this browser included. The list comes from each browser's
 * presence, which can arrive a moment after its connection: until it does, the connections
 * the status counts (one per other browser) are counted instead.
 */
export function peopleHere(status: PadStatus | null, peers: PadPeer[]): number {
  const browsers = status?.s === 'live' ? status.peers + 1 : 1
  return Math.max(peers.length, browsers)
}

export const STATUS_ENDED = 'Sharing ended'

/**
 * What the status bar says about a note's pad (spec §6.3), or null for a note that isn't one,
 * and for the owner's note once its pad has ended (it is an ordinary note again, §6.5).
 *
 * While starting up, or before the pad feature has loaded, a live pad says it's waiting: it
 * isn't connected to anyone yet, and nothing has gone wrong. Losing the sharing service, or a
 * full pad this browser can't get back into, is offline: edits stay in this copy and go out
 * once it's back in.
 */
export function padStatusText(
  pad: NotePad | undefined,
  status: PadStatus | null,
  people: number,
): string | null {
  if (!pad) return null
  if (pad.state !== 'live') return pad.role === 'guest' ? STATUS_ENDED : null
  switch (status?.s) {
    case 'live':
      return `Live · ${people} here`
    case 'offline':
    case 'full':
    case 'blocked':
    case 'unavailable':
      return 'Offline: edits saved, will sync'
    case 'too-large':
      return 'This pad reached its 5 MB limit.'
    case 'closed':
    case 'expired':
      return STATUS_ENDED
    default:
      return 'Waiting for someone…'
  }
}
