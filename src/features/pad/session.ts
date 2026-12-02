/**
 * One browser's part in a live pad (spec §6.3–6.5, §7.3–7.4): keeps the pad's Yjs doc and
 * awareness in step with the other browsers the mesh connects it to.
 *
 * Per connection: both send `hi` with a fresh nonce, answer the other's `hi` with a join proof,
 * and only once the other's proof checks out accept sealed messages from it. Then `hello` (with
 * the owner's signature, from the owner), and once the other's hello is accepted, `sync1`/`sync2`,
 * live `update`s and `aware`ness. A browser holding a valid close answers with it and hangs up.
 */
import * as Y from 'yjs'
import {
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
  type Awareness,
} from 'y-protocols/awareness'
import { fromB64url, toB64url } from '../share/b64'
import type { Conn, ShareTransport } from '../share/transport'
import {
  checkProof,
  makeProof,
  open,
  seal,
  signOwner,
  verifyClose,
  verifyOwner,
  type CloseMsg,
  type PadSecrets,
  type ProofParams,
} from './crypto'
import { MAX_PAD_BYTES } from './limits'
import type { PadLinkParts } from './link'
import { createMesh, type Priority } from './mesh'
import { isInner, isWire, splitWire, type Inner, type Wire } from './protocol'
import {
  capAwareness,
  createSizeGuard,
  createWrongProofCounter,
  checkPadUpdate,
  hasMore,
  holdsOwnerKey,
  netErrorStatus,
  newLink,
  nextBackoff,
  peersFrom,
  sameJson,
  timerAt,
  type Link,
  type PadPeer,
} from './sessionParts'

export type { PadPeer } from './sessionParts'

export type PadStatus =
  | { s: 'connecting' }
  | { s: 'waiting' }
  | { s: 'live'; peers: number }
  | { s: 'offline' }
  | { s: 'full' }
  | { s: 'closed'; at: number }
  | { s: 'expired' }
  | { s: 'too-large' }
  | { s: 'blocked' }
  | { s: 'unavailable' }

export interface SessionOptions {
  secrets: PadSecrets
  parts: PadLinkParts
  doc: Y.Doc
  /** Each browser's local state is `{ user: { name, color } }`, as y-codemirror.next reads it. */
  awareness: Awareness
  transport: ShareTransport<Wire>
  /** The owner's private key; only the owner's browser passes it. */
  ownerKey?: CryptoKey
  priority: () => Priority
  /** A close this browser already holds: it answers every handshake with it and nothing else. */
  close?: CloseMsg
  now?: () => number
  /** A valid close from the owner arrived, or the pad expired. Not called for `close()`. */
  onClosed: (c: CloseMsg | 'expired') => void
  /** This browser's edits took the pad past 5 MB, or a peer refused them for that reason. */
  onTooLarge: () => void
}

export interface PadSession {
  start(): Promise<void>
  /** Leave the pad: hang up and stop syncing. Final; make a new session to rejoin. */
  stop(): void
  /** The same object until something changes, so it can back `useSyncExternalStore`. */
  status(): PadStatus
  /** Everyone in the pad, this browser first. The same array until something changes. */
  peers(): PadPeer[]
  subscribe(cb: () => void): () => void
  /** The owner closes the pad: spread the signed close to everyone and stop syncing. */
  close(msg: CloseMsg): void
  /** Look for the others now rather than at the next rescan (this browser just turned active). */
  rescan(): void
}

/** Each browser keeps at most 7 connections, so at most 8 browsers are connected at once. */
export const MAX_CONNS = 7
/** A connection that hasn't finished the handshake by then is hung up on. */
const HANDSHAKE_MS = 20_000
/** At most one ask per connection this often for what an update built on but we lacked. */
const RESYNC_MS = 3000
const MAX_AWARE_BYTES = 32 * 1024

type AwarenessChange = { added: number[]; updated: number[]; removed: number[] }

const enc = new TextEncoder()
const dec = new TextDecoder()

export function createPadSession(o: SessionOptions): PadSession {
  const { secrets, parts, doc, awareness } = o
  const now = o.now ?? Date.now
  const subs = new Set<() => void>()
  const links = new Set<Link>()
  const isLink = new WeakSet<object>()
  /** Our nonces on open connections: a `hi` carrying one of them is a reflection. */
  const outstanding = new Set<string>()
  const backoff = new Map<string, { until: number; ms: number }>()
  const wrongProof = createWrongProofCounter(now)
  const cancels: (() => void)[] = []

  let started = false
  let running = false
  let held: CloseMsg | null = o.close ?? null
  let expired = false
  /** The local doc is over the cap: nothing syncs until it's back under. */
  let tooLarge = false
  let toldFull = false
  let wasLive = false
  let iAmOwner = false
  let startResult: 'ok' | 'full' | null = null
  let netError: PadStatus | null = null
  const size = createSizeGuard(doc)

  let status: PadStatus = { s: 'connecting' }
  let peerList: PadPeer[] = []

  const mesh = createMesh({
    transport: o.transport,
    slotIds: secrets.slotIds,
    priority: o.priority,
    // Holding a close (a tombstone), it only answers: whoever still has the pad calls it.
    dials: () => !held && !expired,
    onConn: (c, dialer) => accept(c, dialer),
    now: o.now,
  })

  const joined = () => [...links].filter((l) => l.joined)

  // ---- status and peers ----

  const computeStatus = (): PadStatus => {
    if (held) return { s: 'closed', at: held.at }
    if (expired) return { s: 'expired' }
    if (!running) return started ? { s: 'offline' } : { s: 'connecting' }
    if (tooLarge) return { s: 'too-large' }
    const n = joined().length
    if (n > 0) return { s: 'live', peers: n }
    if (mesh.slot() === null) {
      if (netError) return netError
      if (startResult === 'full') return { s: 'full' }
      return wasLive ? { s: 'offline' } : { s: 'connecting' }
    }
    // Holding a slot with nobody else here (they left, or haven't come yet) is waiting; offline
    // is only for losing the slot or signaling, above.
    return toldFull ? { s: 'full' } : { s: 'waiting' }
  }

  const computePeers = (): PadPeer[] => {
    const owners = new Set<number>()
    for (const l of links) if (l.joined && l.owner) l.clients.forEach((id) => owners.add(id))
    return peersFrom(awareness, iAmOwner, owners)
  }

  const refresh = () => {
    if (mesh.slot() !== null) netError = null
    const s = computeStatus()
    const p = computePeers()
    let changed = false
    if (!sameJson(s, status)) {
      status = s
      changed = true
    }
    if (!sameJson(p, peerList)) {
      peerList = p
      changed = true
    }
    if (changed) subs.forEach((cb) => cb())
  }

  // ---- sending ----

  const sealInner = (inner: Inner): Promise<Wire[]> =>
    seal(secrets, enc.encode(JSON.stringify(inner))).then(splitWire)

  /** Queue messages for `l`, in order, after whatever is queued already. */
  const sendWire = (l: Link, make: () => Wire[] | Promise<Wire[]>) => {
    l.outbox = l.outbox
      .then(async () => {
        if (!l.open || l.dropped) return
        const wires = await make()
        if (!l.open || l.dropped) return
        for (const w of wires) l.c.send(w)
      })
      .catch(() => {})
  }

  const sendInner = (l: Link, inner: Inner) => sendWire(l, () => sealInner(inner))

  /** Seal once, send to every joined connection but `except`. */
  const broadcast = (inner: Inner, except?: Link) => {
    const to = joined().filter((l) => l !== except)
    if (!to.length) return
    const wires = sealInner(inner)
    wires.catch(() => {})
    for (const l of to) sendWire(l, () => wires)
  }

  // ---- connections ----

  /** Forget `l`'s awareness clients, unless another connection brought them too. */
  const unjoin = (l: Link) => {
    l.joined = false
    const ids = [...l.clients].filter((id) => ![...links].some((m) => m !== l && m.clients.has(id)))
    l.clients.clear()
    if (ids.length) removeAwarenessStates(awareness, ids, l)
  }

  const gone = (l: Link) => {
    if (!l.open) return
    l.open = false
    clearTimeout(l.timer)
    clearTimeout(l.resyncTimer)
    links.delete(l)
    outstanding.delete(l.nonce)
    unjoin(l)
    refresh()
  }

  /**
   * Hang up on `l` now. A broken protocol (`bad`) backs its slot off at once, so a misbehaving
   * browser can't reconnect and repeat; a wrong join proof (a wrong password, `'proof'`) only
   * every fifth time, as a share allows five tries before its cool-down.
   */
  const drop = (l: Link, bad: boolean | 'proof' = false) => {
    if (bad === true || (bad === 'proof' && wrongProof(l.c.remoteId))) {
      backoff.set(l.c.remoteId, nextBackoff(backoff.get(l.c.remoteId), now()))
    }
    l.dropped = true
    l.c.close()
    gone(l)
    // The far end may have closed first (gone already ran), and what led here can still matter.
    refresh()
  }

  /** Hang up once what's queued for `l` has gone out. */
  const hangUp = (l: Link) => {
    l.outbox = l.outbox.then(() => drop(l))
  }

  const accept = (c: Conn<Wire>, dialer: boolean) => {
    const slot = mesh.slot()
    const b = backoff.get(c.remoteId)
    const myId = slot === null ? null : secrets.slotIds[slot]
    if (!running || myId === null || c.remoteId === myId || (b && now() < b.until)) {
      return c.close()
    }
    const l = newLink(c, dialer, myId)
    links.add(l)
    isLink.add(l)
    outstanding.add(l.nonce)
    l.timer = setTimeout(() => {
      if (!l.joined) drop(l)
    }, HANDSHAKE_MS)
    c.onClose(() => gone(l))
    c.onMessage((m) => {
      l.inbox = l.inbox.then(() => receive(l, m)).catch(() => drop(l, true))
    })
    sendWire(l, () => [{ type: 'hi', v: 1, nonce: l.nonce }])
  }

  const proofParams = (l: Link): ProofParams => ({
    dialer: l.dialer,
    myId: l.myId,
    theirId: l.c.remoteId,
    mine: l.nonce,
    theirs: l.theirNonce ?? '',
  })

  const receive = async (l: Link, m: unknown) => {
    if (l.dropped || !running) return
    if (!isWire(m)) return drop(l, true)
    switch (m.type) {
      case 'hi':
        return onHi(l, m.nonce)
      case 'proof':
        return onProof(l, m.proof)
      case 'part': {
        // Nothing unauthenticated is collected.
        if (!l.proven) return
        const got = l.collector.add(m)
        if (got === 'too-large') return refuse(l)
        if (got) return onSealed(l, got)
        return
      }
      case 'sealed':
        if (l.proven) return onSealed(l, m)
    }
  }

  const onHi = async (l: Link, nonce: string) => {
    // A second hi, or one of our own nonces sent back to us.
    if (l.theirNonce !== null || outstanding.has(nonce)) return drop(l, true)
    l.theirNonce = nonce
    let proof: string
    try {
      proof = await makeProof(secrets, proofParams(l))
    } catch {
      return drop(l, true)
    }
    sendWire(l, () => [{ type: 'proof', proof }])
  }

  const onProof = async (l: Link, proof: string) => {
    if (l.theirNonce === null || l.proven) return drop(l, true)
    const ok = await checkProof(secrets, proof, proofParams(l))
    if (l.dropped || !running) return
    if (!ok) return drop(l, 'proof')
    l.proven = true
    let ownerSig: string | undefined
    if (!held && o.ownerKey && iAmOwner) {
      ownerSig = await signOwner(o.ownerKey, {
        signerId: l.myId,
        verifierId: l.c.remoteId,
        nonce: l.theirNonce,
      })
    }
    if (l.dropped || !running) return
    if (held) {
      sendInner(l, held)
      return hangUp(l)
    }
    sendInner(l, { type: 'hello', role: o.priority(), ...(ownerSig !== undefined && { ownerSig }) })
  }

  const onSealed = async (l: Link, s: { iv: string; data: string }) => {
    let inner: unknown
    try {
      inner = JSON.parse(dec.decode(await open(secrets, s)))
    } catch {
      return drop(l, true)
    }
    if (l.dropped || !running) return
    if (!isInner(inner)) return drop(l, true)
    return onInner(l, inner)
  }

  const onInner = async (l: Link, inner: Inner) => {
    switch (inner.type) {
      case 'closed': {
        if (held || inner.padId !== secrets.padId) return
        const valid = await verifyClose(parts.ownerPub, inner)
        if (valid && !held && running) takeClose(inner, l)
        return
      }
      case 'full':
        toldFull = true
        return drop(l)
      case 'bye':
        return drop(l)
    }
    if (held || expired) return
    if (inner.type === 'hello') return onHello(l, inner)
    if (!l.joined) return
    switch (inner.type) {
      case 'too-large':
        return o.onTooLarge()
      case 'sync1':
        return onSync1(l, inner.sv)
      case 'sync2':
        l.awaiting = false
        if (!tooLarge) applyRemote(l, inner.update)
        return
      case 'update':
        if (!tooLarge) applyRemote(l, inner.update)
        return
      case 'aware':
        return onAware(l, inner.update)
    }
  }

  const onHello = async (l: Link, hello: Extract<Inner, { type: 'hello' }>) => {
    if (l.role !== null) return
    l.role = hello.role
    const owner =
      hello.ownerSig !== undefined &&
      (await verifyOwner(parts.ownerPub, hello.ownerSig, {
        signerId: l.c.remoteId,
        verifierId: l.myId,
        nonce: l.nonce,
      }))
    if (!l.open || l.dropped || held || !running) return
    const others = joined()
    if (others.length >= MAX_CONNS) {
      // Active browsers come first: one may take an idle browser's place.
      const idle = hello.role === 'active' ? others.find((m) => m.role === 'idle') : undefined
      if (!idle) {
        sendInner(l, { type: 'full' })
        return hangUp(l)
      }
      sendInner(idle, { type: 'bye' })
      unjoin(idle)
      hangUp(idle)
    }
    l.joined = true
    l.owner = owner
    wasLive = true
    toldFull = false
    clearTimeout(l.timer)
    askSync(l, true)
    const mine = localClients()
    if (mine.length) {
      sendInner(l, { type: 'aware', update: toB64url(encodeAwarenessUpdate(awareness, mine)) })
    }
    refresh()
  }

  // ---- doc sync ----

  /** Ask `l` for what we lack. Unless `force`, not while an answer is due or after a refusal. */
  const askSync = (l: Link, force = false) => {
    if (!force && (l.awaiting || l.refused)) return
    l.awaiting = true
    sendInner(l, { type: 'sync1', sv: toB64url(Y.encodeStateVector(doc)) })
  }

  const answerSync = (l: Link, sv: Uint8Array) => {
    sendInner(l, { type: 'sync2', update: toB64url(Y.encodeStateAsUpdate(doc, sv)) })
  }

  const onSync1 = (l: Link, svText: string) => {
    let sv: Uint8Array
    let theirs: Map<number, number>
    try {
      sv = fromB64url(svText)
      theirs = Y.decodeStateVector(sv)
    } catch {
      return drop(l, true)
    }
    // Over the cap nothing is shared; answered once back under.
    if (tooLarge) {
      l.owedSv = sv
      return
    }
    answerSync(l, sv)
    // They have something we don't (say, edits we refused or missed): ask for it.
    if (hasMore(doc, theirs)) askSync(l)
  }

  /** Refuse `l`'s data as too large for the pad, and tell them. */
  const refuse = (l: Link) => {
    l.refused = true
    if (l.joined) sendInner(l, { type: 'too-large' })
  }

  /**
   * Ask `l` again for what one of its updates built on that we lack, at most every RESYNC_MS
   * (later rather than not at all), so a stream of such updates can't make us loop.
   */
  const resync = (l: Link) => {
    if (l.refused || l.resyncTimer !== undefined) return
    const wait = l.resyncAt + RESYNC_MS - now()
    const ask = () => {
      l.resyncTimer = undefined
      if (!l.open || l.dropped || !running || held || expired) return
      l.resyncAt = now()
      askSync(l, true)
    }
    if (wait <= 0) ask()
    else l.resyncTimer = setTimeout(ask, wait)
  }

  const applyRemote = (l: Link, text: string) => {
    let update: Uint8Array
    let ok: boolean
    try {
      update = fromB64url(text)
      const d = Y.decodeUpdate(update)
      // Never let Yjs hold an update back as pending: leave it out and ask for what it needs.
      if (checkPadUpdate(doc, d) === 'unresolved') return resync(l)
      ok = size.fits(update, d)
    } catch {
      return drop(l, true)
    }
    if (!ok) return refuse(l)
    try {
      Y.applyUpdate(doc, update, l)
    } catch {
      return drop(l, true)
    }
    if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null) {
      // checkPadUpdate should have caught this. Drop what's pending (it isn't in the doc) so it
      // can't land later uncounted, and ask again.
      if (import.meta.env.DEV) console.warn('pad: an update left pending state')
      doc.store.pendingStructs = null
      doc.store.pendingDs = null
      resync(l)
    }
  }

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    const over = size.grew(update)
    if (!running || held || expired) return
    if (isLink.has(origin as object)) {
      // A peer's update: pass it on to everyone else.
      return broadcast({ type: 'update', update: toB64url(update) }, origin as Link)
    }
    if (over) {
      if (!tooLarge) {
        tooLarge = true
        o.onTooLarge()
        refresh()
      }
      return
    }
    if (tooLarge) {
      // Back under the cap: catch up both ways with everyone.
      tooLarge = false
      for (const l of joined()) {
        if (l.owedSv) answerSync(l, l.owedSv)
        l.owedSv = null
        l.refused = false
        askSync(l, true)
      }
      refresh()
    }
    broadcast({ type: 'update', update: toB64url(update) })
  }

  // ---- awareness ----

  const isRemote = (id: number) =>
    id !== awareness.clientID && [...links].some((l) => l.clients.has(id))
  const localClients = () => [...awareness.getStates().keys()].filter((id) => !isRemote(id))

  const sendAware = (ids: number[]) => {
    if (ids.length && running && !held && !expired) {
      broadcast({ type: 'aware', update: toB64url(encodeAwarenessUpdate(awareness, ids)) })
    }
  }

  const onAwareness = ({ added, updated, removed }: AwarenessChange, origin: unknown) => {
    if (isLink.has(origin as object)) {
      const l = origin as Link
      for (const id of [...added, ...updated]) if (id !== awareness.clientID) l.clients.add(id)
      for (const id of removed) l.clients.delete(id)
      // A peer said we'd gone; awareness kept our state with a newer clock: say so.
      if (removed.includes(awareness.clientID)) sendAware([awareness.clientID])
      return refresh()
    }
    if (origin === 'timeout') {
      for (const id of removed) for (const l of links) l.clients.delete(id)
      return refresh()
    }
    sendAware([...added, ...updated, ...removed].filter((id) => !isRemote(id)))
    refresh()
  }

  const onAware = (l: Link, text: string) => {
    let update: Uint8Array | null
    try {
      update = fromB64url(text)
    } catch {
      return drop(l, true)
    }
    if (update.byteLength > MAX_AWARE_BYTES) return
    try {
      // A few people per connection; any more are left out.
      update = capAwareness(update, l.clients, awareness.clientID)
      if (update) applyAwarenessUpdate(awareness, update, l)
    } catch {
      drop(l, true)
    }
  }

  // ---- close, expiry, stop ----

  /** Hold `msg`: pass it to every proven connection, hang up, and stop syncing. */
  const takeClose = (msg: CloseMsg, from: Link | null) => {
    held = msg
    for (const l of [...links]) {
      if (!l.proven) continue
      if (l !== from) sendInner(l, msg)
      hangUp(l)
    }
    if (from) o.onClosed(msg)
    refresh()
  }

  const shutdown = () => {
    running = false
    cancels.splice(0).forEach((cancel) => cancel())
    doc.off('update', onDocUpdate)
    awareness.off('update', onAwareness)
    for (const l of [...links]) drop(l)
    mesh.stop()
  }

  const expire = () => {
    if (expired) return
    expired = true
    shutdown()
    if (!held) o.onClosed('expired')
    refresh()
  }

  return {
    async start() {
      if (started) return
      started = true
      running = true
      if (o.ownerKey) iAmOwner = await holdsOwnerKey(o.ownerKey, parts.ownerPub, secrets.slotIds)
      if (!running) return
      if (parts.exp > 0 && now() >= parts.exp * 1000) return expire()
      tooLarge = size.reset() > MAX_PAD_BYTES
      doc.on('update', onDocUpdate)
      awareness.on('update', onAwareness)
      cancels.push(mesh.subscribe(refresh))
      if (parts.exp > 0) cancels.push(timerAt(now, parts.exp * 1000, expire))
      refresh()
      try {
        startResult = await mesh.start()
      } catch (e) {
        netError = netErrorStatus(e)
      }
      refresh()
    },
    stop() {
      // Also before start(): a later start() then does nothing.
      started = true
      if (running) shutdown()
      refresh()
    },
    status: () => status,
    peers: () => peerList,
    subscribe(cb) {
      subs.add(cb)
      return () => {
        subs.delete(cb)
      }
    },
    close(msg) {
      if (held) return
      takeClose(msg, null)
    },
    rescan() {
      if (running && !held && !expired) mesh.rescan()
    },
  }
}
