/** Pieces of the pad session (session.ts) that don't need its state. */
import * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { TransportError, type Conn } from '../share/transport'
import { newNonce, signOwner, verifyOwner } from './crypto'
import { encodedSize, wouldExceed } from './doc'
import { MAX_PAD_BYTES } from './limits'
import type { Priority } from './mesh'
import { MAX_SEALED_CHARS, PartCollector, type Wire } from './protocol'

export interface PadPeer {
  clientId: number
  name: string
  color: string
  owner: boolean
  self: boolean
}

/** One connection to another browser, and how far its handshake has got. */
export interface Link {
  c: Conn<Wire>
  dialer: boolean
  /** This browser's slot id when the connection came. */
  myId: string
  /** Our nonce for this connection. */
  nonce: string
  theirNonce: string | null
  /** Their proof checked out: sealed messages from them are read from now on. */
  proven: boolean
  /** Their hello was accepted: it counts toward the cap and gets doc data. */
  joined: boolean
  role: Priority | null
  /** Their hello carried a valid owner signature. */
  owner: boolean
  /** Awareness clients that arrived over this connection (the other browser's own). */
  clients: Set<number>
  collector: PartCollector
  /** We sent sync1 and haven't had sync2 yet. */
  awaiting: boolean
  /** We refused their data as too large: don't keep asking them for it. */
  refused: boolean
  /** A state vector they asked about while this browser was over the cap, answered later. */
  owedSv: Uint8Array | null
  /** The transport connection is still open. */
  open: boolean
  /** We hung up: ignore anything still queued from them. */
  dropped: boolean
  inbox: Promise<void>
  outbox: Promise<void>
  timer: ReturnType<typeof setTimeout> | undefined
}

export function newLink(c: Conn<Wire>, dialer: boolean, myId: string): Link {
  return {
    c,
    dialer,
    myId,
    nonce: newNonce(),
    theirNonce: null,
    proven: false,
    joined: false,
    role: null,
    owner: false,
    clients: new Set(),
    collector: new PartCollector(MAX_SEALED_CHARS),
    awaiting: false,
    refused: false,
    owedSv: null,
    open: true,
    dropped: false,
    inbox: Promise.resolve(),
    outbox: Promise.resolve(),
    timer: undefined,
  }
}

const BACKOFF_FIRST_MS = 30_000
const BACKOFF_MAX_MS = 5 * 60_000
/** A slot that behaves for this long after its last back-off starts again from 30 s. */
const BACKOFF_FORGET_MS = 60 * 60_000

export interface Backoff {
  until: number
  ms: number
}

/** The back-off after a failed handshake or a broken protocol: 30 s, doubling up to 5 min. */
export function nextBackoff(prev: Backoff | undefined, now: number): Backoff {
  const ms =
    !prev || now - prev.until > BACKOFF_FORGET_MS
      ? BACKOFF_FIRST_MS
      : Math.min(prev.ms * 2, BACKOFF_MAX_MS)
  return { until: now + ms, ms }
}

/** setTimeout can't wait longer than this. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** Runs `fn` at `when` (on the `now` clock), however far off. Returns a cancel function. */
export function timerAt(now: () => number, when: number, fn: () => void): () => void {
  let t: ReturnType<typeof setTimeout> | undefined
  const arm = () => {
    const wait = when - now()
    if (wait <= 0) return fn()
    t = setTimeout(arm, Math.min(wait, MAX_TIMEOUT_MS))
  }
  arm()
  return () => clearTimeout(t)
}

/** True if `ownerKey` is the private half of `ownerPub` (`ids`: two slot ids to sign for). */
export async function holdsOwnerKey(
  ownerKey: CryptoKey,
  ownerPub: Uint8Array,
  ids: string[],
): Promise<boolean> {
  try {
    const o = { signerId: ids[0], verifierId: ids[1], nonce: newNonce() }
    return await verifyOwner(ownerPub, await signOwner(ownerKey, o), o)
  } catch {
    return false
  }
}

export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The status a failed mesh start leaves. */
export const netErrorStatus = (e: unknown): { s: 'blocked' | 'unavailable' | 'offline' } => {
  const kind = e instanceof TransportError ? e.kind : 'unavailable'
  return { s: kind === 'blocked' || kind === 'offline' ? kind : 'unavailable' }
}

/** True if state vector `theirs` holds anything `doc` hasn't got. */
export function hasMore(doc: Y.Doc, theirs: Map<number, number>): boolean {
  const ours = Y.decodeStateVector(Y.encodeStateVector(doc))
  for (const [client, clock] of theirs) if (clock > (ours.get(client) ?? 0)) return true
  return false
}

const MAX_NAME_CHARS = 64
const MAX_COLOR_CHARS = 32
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null

/**
 * Everyone with a `{ user: { name, color } }` awareness state, this browser first, then by name.
 * `owners`: remote clients that came over a connection with a verified owner signature.
 */
export function peersFrom(awareness: Awareness, iAmOwner: boolean, owners: Set<number>) {
  const list: PadPeer[] = []
  awareness.getStates().forEach((state, clientId) => {
    const user = isObj(state) ? state.user : undefined
    if (!isObj(user) || typeof user.name !== 'string' || typeof user.color !== 'string') return
    if (user.color.length > MAX_COLOR_CHARS) return
    const self = clientId === awareness.clientID
    list.push({
      clientId,
      name: user.name.slice(0, MAX_NAME_CHARS),
      color: user.color,
      owner: self ? iAmOwner : owners.has(clientId),
      self,
    })
  })
  return list.sort(
    (a, b) =>
      Number(b.self) - Number(a.self) || a.name.localeCompare(b.name) || a.clientId - b.clientId,
  )
}

/**
 * Most an existing item's split, or a new delete range, can add to the encoded doc: an item
 * header (info byte, origin and right origin ids of up to 10 bytes each, a length) plus a delete
 * set range (two varints), with room to spare.
 */
const SPLIT_BYTES = 48

/**
 * An upper bound on how much `update` can grow the encoded doc, and whether it deletes anything.
 * Its new items cost at most their own bytes; each can split one existing item, and each delete
 * range can split two (a range in the middle of an item) and add a range. Throws on malformed bytes.
 */
function growth(update: Uint8Array): { bytes: number; deletes: boolean } {
  const { structs, ds } = Y.decodeUpdate(update)
  let ranges = 0
  ds.clients.forEach((r) => (ranges += r.length))
  return {
    bytes: update.byteLength + SPLIT_BYTES * (structs.length + 2 * ranges) + 64,
    deletes: ranges > 0,
  }
}

/**
 * Keeps the doc's encoded size against the 5 MB cap without encoding the whole doc for every
 * keystroke: it measures exactly only when the last measurement plus the bound on growth since
 * could be over the cap. Once over, only an update that deletes something can bring it back
 * under, so only those measure again.
 */
export function createSizeGuard(doc: Y.Doc) {
  let sizeAt = 0
  let grown = 0
  let over = false
  const measure = () => {
    sizeAt = encodedSize(doc)
    grown = 0
    over = sizeAt > MAX_PAD_BYTES
    return sizeAt
  }
  return {
    /** Measure the doc now (call before use); returns its encoded size. */
    reset: measure,
    /** Every update to the doc, local or remote. Returns true if the doc is over the cap now. */
    grew(update: Uint8Array): boolean {
      const g = growth(update)
      grown += g.bytes
      if (over) return g.deletes ? measure() > MAX_PAD_BYTES : true
      return sizeAt + grown > MAX_PAD_BYTES && measure() > MAX_PAD_BYTES
    },
    /** True if applying `update` keeps the doc under the cap. Throws on malformed bytes. */
    fits(update: Uint8Array): boolean {
      if (!over && sizeAt + grown + growth(update).bytes <= MAX_PAD_BYTES) return true
      return !wouldExceed(doc, update)
    },
  }
}
