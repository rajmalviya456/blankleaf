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

/**
 * Messages a connection may have part-way through at once: a sync and an update can overlap, and
 * buffered parts per connection stay near 2 × MAX_SEALED_CHARS.
 */
const MAX_PARTS_IN_FLIGHT = 2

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
    collector: new PartCollector(MAX_SEALED_CHARS, MAX_PARTS_IN_FLIGHT),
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
 * Throws unless every item in a decoded update fits the pad's schema: root `content` is a Y.Text
 * of plain strings and root `meta` a Y.Map of string values. So no nested types (whose deletion
 * would delete children the update doesn't list), formatting, embeds, binary, JSON, subdocs or
 * other roots. An item with origins takes its parent from them, and those already fit.
 */
export function checkPadSchema(structs: (Y.Item | Y.GC | Y.Skip)[]): void {
  for (const s of structs) {
    if (!(s instanceof Y.Item)) continue
    const c = s.content
    const text = c instanceof Y.ContentString
    const value = c instanceof Y.ContentAny && c.arr.every((v) => typeof v === 'string')
    if (!text && !value && !(c instanceof Y.ContentDeleted)) throw new Error('not pad content')
    // Decoded, a parent is a root type's name, a nested type's id, or null (from origins).
    const parent: unknown = s.parent
    if (parent === null) continue
    if (parent === 'content' && s.parentSub === null && !value) continue
    if (parent === 'meta' && s.parentSub !== null && !text) continue
    throw new Error('not a pad type')
  }
}

/**
 * Most one item can add to the encoded doc when it splits an existing one: info byte, origin and
 * right origin ids (two varints of up to 8 bytes each), a length, with room to spare.
 */
const ITEM_BYTES = 48
/** Most one new delete-set range can add: client, clock and length varints and a count. */
const RANGE_BYTES = 40

type Decoded = ReturnType<typeof Y.decodeUpdate>

/**
 * An upper bound on how much an update can grow the encoded doc, and whether it may free space.
 * New items cost at most their own bytes, and each may split one existing item and (a map value)
 * delete the one it replaces. Each delete range may split two items and add a range. Deleted
 * content only shrinks, and as the schema allows no nested types, deleting never cascades.
 */
function growth(update: Uint8Array, d: Decoded): { bytes: number; frees: boolean } {
  let ranges = 0
  d.ds.clients.forEach((r) => (ranges += r.length))
  const items = d.structs.length
  return {
    bytes:
      update.byteLength +
      items * (ITEM_BYTES + RANGE_BYTES) +
      ranges * (2 * ITEM_BYTES + RANGE_BYTES) +
      64,
    // Deletes, or a meta value that replaces (and so deletes) the old one.
    frees:
      ranges > 0 || d.structs.some((s) => s instanceof Y.Item && s.content instanceof Y.ContentAny),
  }
}

const hasPending = (doc: Y.Doc) => doc.store.pendingStructs !== null || doc.store.pendingDs !== null

/**
 * Keeps the doc's encoded size against the 5 MB cap without encoding the whole doc for every
 * keystroke: it measures exactly only when the last measurement plus the bound on growth since
 * could be over the cap. Once over, only an update that may free space measures again.
 *
 * Pending structs (waiting for something they build on) can split items when they're finally
 * integrated, which no bound on the completing update covers: while any wait, incoming updates
 * are checked exactly with wouldExceed.
 */
export function createSizeGuard(doc: Y.Doc) {
  let sizeAt = 0
  let grown = 0
  let over = false
  /** An update was let in by an exact check: measure once it has been applied. */
  let stale = false
  const measure = () => {
    sizeAt = encodedSize(doc)
    grown = 0
    stale = false
    over = sizeAt > MAX_PAD_BYTES
    return sizeAt
  }
  return {
    /** Measure the doc now (call before use); returns its encoded size. */
    reset: measure,
    /** Every update to the doc, local or remote. Returns true if the doc is over the cap now. */
    grew(update: Uint8Array): boolean {
      const g = growth(update, Y.decodeUpdate(update))
      if (stale) return measure() > MAX_PAD_BYTES
      grown += g.bytes
      if (over) return g.frees ? measure() > MAX_PAD_BYTES : true
      return sizeAt + grown > MAX_PAD_BYTES && measure() > MAX_PAD_BYTES
    },
    /**
     * True if applying an incoming `update` keeps the doc under the cap. Throws on malformed
     * bytes or content outside the pad's schema.
     */
    fits(update: Uint8Array): boolean {
      const d = Y.decodeUpdate(update)
      checkPadSchema(d.structs)
      const bytes = growth(update, d).bytes
      if (!over && !hasPending(doc) && sizeAt + grown + bytes <= MAX_PAD_BYTES) {
        // Charged here too, for any part of it that ends up pending rather than applied.
        grown += bytes
        return true
      }
      if (wouldExceed(doc, update)) return false
      stale = true
      return true
    },
  }
}
