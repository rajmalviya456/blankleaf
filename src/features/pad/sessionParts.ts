/** Pieces of the pad session (session.ts) that don't need its state. */
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { TransportError, type Conn } from '../share/transport'
import { newNonce, signOwner, verifyOwner } from './crypto'
import { encodedSize, wouldExceed } from './doc'
import { MAX_PAD_BYTES } from './limits'
import type { Priority } from './mesh'
import { DEFAULT_PAD_NAME } from './padName'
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
  /** When we last asked them again for what an update of theirs built on, and a later ask. */
  resyncAt: number
  resyncTimer: ReturnType<typeof setTimeout> | undefined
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
    resyncAt: -Infinity,
    resyncTimer: undefined,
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

/** Wrong passwords allowed before a cool-down, as for a share (share/host.ts MAX_FAILURES). */
export const MAX_WRONG_PASSWORDS = 5
/** Wrong join proofs from one slot count toward a cool-down while this close together. */
const WRONG_PROOF_WINDOW_MS = 10 * 60_000

/**
 * Counts wrong join proofs (a wrong password) per remote slot. True when this one is the fifth
 * within ten minutes of the first counted: that slot is backed off, and counting starts over.
 */
export function createWrongProofCounter(now: () => number) {
  const seen = new Map<string, { n: number; since: number }>()
  return (remoteId: string): boolean => {
    const t = now()
    const cur = seen.get(remoteId)
    const fresh = !cur || t - cur.since >= WRONG_PROOF_WINDOW_MS
    const n = fresh ? 1 : cur.n + 1
    if (n >= MAX_WRONG_PASSWORDS) {
      seen.delete(remoteId)
      return true
    }
    seen.set(remoteId, { n, since: fresh ? t : cur.since })
    return false
  }
}

/**
 * The back-off after a broken protocol, or the fifth wrong password: 30 s, doubling up to 5 min.
 */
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

/**
 * The most awareness clients (people) taken from one connection. A browser sends its own: one
 * presence, two for a moment while tabs hand over; the rest would only fill memory and the list.
 */
export const MAX_CLIENTS_PER_CONN = 4

/**
 * An awareness update with only what may come over a connection that brought `known` already:
 * changes to those, ones about `self`, and new clients while fewer than MAX_CLIENTS_PER_CONN are
 * known. Null if nothing is left. Throws on a malformed update, as applying it would.
 */
export function capAwareness(
  update: Uint8Array,
  known: ReadonlySet<number>,
  self: number,
): Uint8Array | null {
  const d = decoding.createDecoder(update)
  const n = decoding.readVarUint(d)
  const kept: [number, number, string][] = []
  let count = known.size
  for (let i = 0; i < n; i++) {
    const id = decoding.readVarUint(d)
    const clock = decoding.readVarUint(d)
    const state = decoding.readVarString(d)
    if (id === self || known.has(id)) kept.push([id, clock, state])
    else if (state !== 'null' && count < MAX_CLIENTS_PER_CONN) {
      count++
      kept.push([id, clock, state])
    }
  }
  if (!kept.length) return null
  if (kept.length === n) return update
  const e = encoding.createEncoder()
  encoding.writeVarUint(e, kept.length)
  for (const [id, clock, state] of kept) {
    encoding.writeVarUint(e, id)
    encoding.writeVarUint(e, clock)
    encoding.writeVarString(e, state)
  }
  return encoding.toUint8Array(e)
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
      // A blank name shows as the default one, so there's always something to call them.
      name: user.name.slice(0, MAX_NAME_CHARS).trim() || DEFAULT_PAD_NAME,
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

type Decoded = ReturnType<typeof Y.decodeUpdate>
type Struct = Y.Item | Y.GC | Y.Skip
/** Where an item lands: a root type and map key, or nowhere (next to a GC, so it becomes one). */
type Place = { root: string; key: string | null } | 'gc'

const samePlace = (a: Place, b: Place) =>
  a === 'gc' || b === 'gc' ? a === b : a.root === b.root && a.key === b.key

/**
 * Checks an incoming update against the doc before it's applied.
 *
 * 'unresolved' if anything it builds on is neither in the doc nor in the update: a gap in a
 * client's clocks, an origin, right origin or deleted range the doc hasn't seen, or items that
 * only build on each other (through origins, or a client's own clock order, since Yjs adds a
 * client's items in order). Yjs would hold such an update back as pending; we don't apply it.
 *
 * Throws (a broken protocol) unless every new item fits the pad's schema: root `content` is a
 * Y.Text of plain strings, root `meta` a Y.Map of string values. Where an item lands is worked
 * out as Yjs decides it, so a value can't be slipped into the text, or text into meta:
 * - its explicit parent, or else that of the items its origins point at;
 * - for an item the doc already has the start of, also the doc's last item of it, as Yjs links
 *   the new part after that one: the two must agree.
 * No nested types (whose deletion would delete children the update doesn't list), formatting,
 * embeds, binary, JSON or subdocs. Each client comes once, its clocks in a row (Yjs would keep
 * only a client's last run), and no struct is empty.
 */
export function checkPadUpdate(doc: Y.Doc, d: Decoded): 'ok' | 'unresolved' {
  const store = doc.store
  const known = (client: number) => Y.getState(store, client)
  // The update's structs per client, in clock order, and how far each client then reaches.
  const own = new Map<number, Struct[]>()
  let prev: Struct | null = null
  for (const s of d.structs) {
    if (s.length < 1) throw new Error('empty struct')
    const list = own.get(s.id.client)
    if (!list) own.set(s.id.client, [s])
    else if (prev?.id.client === s.id.client && s.id.clock === prev.id.clock + prev.length)
      list.push(s)
    else throw new Error('client written twice')
    prev = s
  }
  const reach = new Map<number, number>()
  for (const [client, list] of own) {
    let next = known(client)
    for (const s of list) {
      if (s.id.clock > next) return 'unresolved'
      if (!(s instanceof Y.Skip)) next = Math.max(next, s.id.clock + s.length)
    }
    reach.set(client, next)
  }
  const reaches = (client: number, end: number) => end <= (reach.get(client) ?? known(client))
  for (const [client, ranges] of d.ds.clients) {
    for (const r of ranges) if (!reaches(client, r.clock + r.len)) return 'unresolved'
  }

  const rootOf = (type: unknown): string => {
    for (const [name, t] of doc.share) if (t === type) return name
    throw new Error('not a pad type')
  }
  /** The struct of the update holding `id`. */
  const inUpdate = (id: Y.ID): Struct | undefined => {
    const list = own.get(id.client) ?? []
    let lo = 0
    let hi = list.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const s = list[mid]
      if (id.clock < s.id.clock) hi = mid - 1
      else if (id.clock >= s.id.clock + s.length) lo = mid + 1
      else return s
    }
    return undefined
  }

  const placed = new Map<Y.Item, Place>()
  /** Where the item holding `id` is, in the doc or (already placed) in the update. */
  const placeAt = (id: Y.ID): Place => {
    if (id.clock < known(id.client)) {
      const t = Y.getItem(store, id) as Y.Item | Y.GC
      return t instanceof Y.Item ? { root: rootOf(t.parent), key: t.parentSub } : 'gc'
    }
    const t = inUpdate(id) as Y.Item | Y.GC
    return t instanceof Y.GC ? 'gc' : (placed.get(t) as Place)
  }
  /** Where `s` lands, once everything it builds on is placed. */
  const placeHere = (s: Y.Item): Place => {
    const parent: unknown = s.parent
    let place: Place
    if (parent !== null) {
      // Decoded, an explicit parent is a root's name, or a nested type's id.
      if (typeof parent !== 'string') throw new Error('not a pad type')
      place = { root: parent, key: s.parentSub }
    } else {
      const sides: Place[] = []
      for (const id of [s.origin, s.rightOrigin]) if (id) sides.push(placeAt(id))
      if (!sides.length) throw new Error('no parent')
      // Next to a GC on either side the item becomes a GC; else it joins its neighbours.
      if (sides.includes('gc')) place = 'gc'
      else if (sides.length === 2 && !samePlace(sides[0], sides[1])) throw new Error('torn item')
      else place = sides[0]
    }
    // The doc has the start of it: Yjs links the new part after the doc's last item of it.
    const { client, clock } = s.id
    if (clock < known(client) && !samePlace(placeAt(Y.createID(client, known(client) - 1)), place))
      throw new Error('torn item')
    return place
  }
  /** Where `start` lands, following what it builds on through the doc and the update. */
  const placeOf = (start: Y.Item): Place | 'unresolved' => {
    const stack = [start]
    const onStack = new Set<Y.Item>([start])
    while (stack.length) {
      const s = stack[stack.length - 1]
      const { client, clock } = s.id
      for (const id of [s.origin, s.rightOrigin]) {
        if (id && id.client === client && id.clock >= clock) throw new Error('bad origin')
      }
      // What it builds on that's new: its client's previous struct (Yjs adds a client's
      // structs in order), and the items its origins point at.
      const before = clock > known(client) ? Y.createID(client, clock - 1) : null
      let waiting: Y.Item | null = null
      for (const id of [before, s.origin, s.rightOrigin]) {
        if (!id || id.clock < known(id.client)) continue
        const t = inUpdate(id)
        if (!t || t instanceof Y.Skip) return 'unresolved'
        if (t instanceof Y.GC || placed.has(t)) continue
        if (onStack.has(t)) return 'unresolved' // they build on each other
        waiting = t
        break
      }
      if (waiting) {
        stack.push(waiting)
        onStack.add(waiting)
        continue
      }
      placed.set(s, placeHere(s))
      stack.pop()
      onStack.delete(s)
    }
    return placed.get(start) as Place
  }

  for (const s of d.structs) {
    // Not items, or nothing new: Yjs skips what the doc already has.
    if (!(s instanceof Y.Item) || s.id.clock + s.length <= known(s.id.client)) continue
    const c = s.content
    const text = c instanceof Y.ContentString
    const value = c instanceof Y.ContentAny && c.arr.every((v) => typeof v === 'string')
    const gone = c instanceof Y.ContentDeleted
    if (!text && !value && !gone) throw new Error('not pad content')
    const place = placeOf(s)
    if (place === 'unresolved') return 'unresolved'
    if (place === 'gc') continue
    if (place.root === 'content' && place.key === null && !value) continue
    if (place.root === 'meta' && place.key !== null && !text) continue
    throw new Error('not a pad type')
  }
  return 'ok'
}

/**
 * Most one item can add to the encoded doc when it splits an existing one: info byte, origin and
 * right origin ids (two varints of up to 8 bytes each), a length, with room to spare.
 */
const ITEM_BYTES = 48
/** Most one new delete-set range can add: client, clock and length varints and a count. */
const RANGE_BYTES = 40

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

/**
 * Keeps the doc's encoded size against the 5 MB cap without encoding the whole doc for every
 * keystroke: it measures exactly only when the last measurement plus the bound on growth since
 * could be over the cap. Once over, only an update that may free space measures again. Sound
 * only because incoming updates are applied whole, never left pending (see checkPadUpdate).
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
    /** True if applying an incoming `update` (`d` decoded) keeps the doc under the cap. */
    fits(update: Uint8Array, d: Decoded): boolean {
      if (!over && sizeAt + grown + growth(update, d).bytes <= MAX_PAD_BYTES) return true
      if (wouldExceed(doc, update)) return false
      stale = true
      return true
    },
  }
}
