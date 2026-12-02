/**
 * How the browsers of a live pad find each other (spec §7.3). PeerJS has no rooms, so each pad
 * has SLOT_COUNT peer ids derived from its key. A browser registers the first free one (active
 * browsers from slot 0 up, idle ones from the top down), then dials every other slot and accepts
 * calls from them. Who may stay connected, and the handshake, are the session's business: the
 * mesh only hands over connections whose far end holds one of this pad's slots.
 *
 * Each dial to an empty slot costs a peer connection, ICE gathering on the free TURN service and a
 * signaling message, so the rescans that look again are rare: a newcomer dials everyone as it
 * registers, and rescans only heal what that missed.
 */
import { TransportError, type Conn, type Host, type ShareTransport } from '../share/transport'
import type { Wire } from './protocol'

/** Active: the pad note is open in a tab of this browser. Idle: it only serves the pad. */
export type Priority = 'active' | 'idle'

export interface MeshOptions {
  transport: ShareTransport<Wire>
  /** This pad's slot peer ids, in slot order. */
  slotIds: string[]
  priority: () => Priority
  /**
   * A connection to another slot, `dialer` when this browser dialed it. `c.remoteId` is that
   * slot's id. It may be closed again soon after if the other browser dialed at the same time.
   */
  onConn: (c: Conn<Wire>, dialer: boolean) => void
  /** The first wait between rescans while alone, growing to MAX_RESCAN_MS. */
  rescanMs?: number
  /**
   * False while this browser only answers (it holds a pad's close): it takes a slot and accepts
   * calls but never dials. True if left out.
   */
  dials?: () => boolean
  now?: () => number
}

export interface Mesh {
  /**
   * Take a slot and dial the others. 'full' when every slot is taken (it keeps trying on each
   * rescan). Rejects with the TransportError when the signaling service can't be reached; it
   * keeps trying then too, until stop().
   */
  start(): Promise<'ok' | 'full'>
  /** Give up the slot and close every connection. */
  stop(): void
  /** The slot held, or null. */
  slot(): number | null
  /**
   * Look again now: take a slot if none is held (or a lower one, see below), dial the rest.
   * A slot whose registration is lost is given up and another taken at once.
   */
  rescan(): void
  /** Called when the slot held or the set of connections changes. */
  subscribe(cb: () => void): () => void
}

/** The wait between rescans once connected, and the longest while alone. */
const MAX_RESCAN_MS = 60_000
/** The same for a browser that only serves the pad (it isn't open in any tab here). */
const MAX_IDLE_RESCAN_MS = 5 * 60_000

export function createMesh(o: MeshOptions): Mesh {
  const rescanMs = o.rescanMs ?? 10_000
  const now = o.now ?? Date.now
  const dials = o.dials ?? (() => true)
  const n = o.slotIds.length
  const subs = new Set<() => void>()
  const notify = () => subs.forEach((cb) => cb())

  let running = false
  let host: Host<Wire> | null = null
  let mine: number | null = null
  /** The priority the slot was taken with: an idle browser that turns active moves down. */
  let takenAs: Priority = 'active'
  /** Bumped whenever the slot is given up, so late arrivals for an old slot are hung up on. */
  let gen = 0
  /** One connection per other slot id: the one both ends keep. */
  const conns = new Map<string, { c: Conn<Wire>; dialer: boolean }>()
  /** Slot ids being dialed from the slot held now. */
  let dialing = new Set<string>()
  /** Calls that reach a freshly taken slot before it's ours on record. */
  let early: { slot: number; c: Conn<Wire> }[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let aloneSince: number | null = null
  let scanning: Promise<void> | null = null
  let again = false

  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

  /**
   * Keep `c` unless there's already a connection to that slot. Two at once happen when both
   * browsers dial together: both keep the one dialed by the lower slot, so they agree.
   */
  const adopt = (c: Conn<Wire>, dialer: boolean) => {
    const id = c.remoteId
    const theirs = o.slotIds.indexOf(id)
    if (!running || mine === null || theirs < 0 || theirs === mine) return c.close()
    // Registered first, so a connection that already closed shows itself here (and is skipped).
    let closed = false
    c.onClose(() => {
      closed = true
      if (conns.get(id)?.c !== c) return
      conns.delete(id)
      notify()
    })
    if (closed) return
    const cur = conns.get(id)
    if (cur) {
      const keepDialed = mine < theirs
      // The same direction again means the other end gave up the old one: the new one wins.
      const newWins = dialer === cur.dialer || dialer === keepDialed
      if (!newWins) return c.close()
      conns.delete(id)
      cur.c.close()
    }
    const wasAlone = conns.size === 0
    conns.set(id, { c, dialer })
    if (wasAlone) schedule()
    notify()
    o.onConn(c, dialer)
  }

  const accept = (slot: number) => (c: Conn<Wire>) => {
    if (running && mine === slot) adopt(c, false)
    else if (running) early.push({ slot, c })
    else c.close()
  }

  /** Hang up on the early calls to `slot`, or to every slot. */
  const dropEarly = (slot?: number) => {
    const keep: typeof early = []
    for (const e of early) {
      if (slot === undefined || e.slot === slot) e.c.close()
      else keep.push(e)
    }
    early = keep
  }

  /** A slot just taken that won't be used after all. */
  const giveBack = (got: { h: Host<Wire>; slot: number } | null) => {
    if (!got) return
    got.h.stop()
    dropEarly(got.slot)
  }

  /** Register the first free slot of `order`, or null if all are taken. */
  const take = async (order: number[]): Promise<{ h: Host<Wire>; slot: number } | null> => {
    for (const slot of order) {
      if (!running) return null
      try {
        const h = await o.transport.host(o.slotIds[slot], accept(slot))
        return { h, slot }
      } catch (e) {
        if (e instanceof TransportError && e.kind === 'taken') continue
        throw e
      }
    }
    return null
  }

  /** Give up the slot held (if any): its connections close with it. */
  const release = () => {
    gen++
    dialing = new Set()
    host?.stop()
    host = null
    mine = null
    for (const { c } of conns.values()) c.close()
    conns.clear()
  }

  /** Hold `slot` (letting go of any other): calls that reached it already are taken up. */
  const hold = (h: Host<Wire>, slot: number, as: Priority) => {
    const waiting = early.filter((e) => e.slot === slot)
    early = early.filter((e) => e.slot !== slot)
    release()
    dropEarly()
    host = h
    mine = slot
    takenAs = as
    // The signaling server gave our id away (say, while the laptop slept): take another slot.
    h.onLost(() => {
      if (!running || host !== h) return
      release()
      notify()
      void scan().catch(() => {})
    })
    for (const e of waiting) adopt(e.c, false)
    notify()
  }

  const dial = async (slot: number) => {
    const id = o.slotIds[slot]
    if (!host || conns.has(id) || dialing.has(id)) return
    const at = gen
    const pending = dialing
    pending.add(id)
    try {
      const c = await host.connect(id)
      if (gen !== at) c.close()
      else adopt(c, true)
    } catch {
      // Nobody holds that slot (or it can't be reached now): the next rescan tries again.
    } finally {
      pending.delete(id)
    }
  }

  const scanOnce = async () => {
    const priority = o.priority()
    if (mine === null) {
      const order = priority === 'active' ? range(0, n) : range(0, n).reverse()
      const got = await take(order)
      if (!running || mine !== null) return giveBack(got)
      if (!got) return
      hold(got.h, got.slot, priority)
    } else if (takenAs === 'idle' && priority === 'active') {
      // Move down if a lower slot is free, taking it before letting go of ours (and with it
      // every connection, which the dials below make again from the new slot).
      const from = mine
      let got: Awaited<ReturnType<typeof take>> | undefined
      try {
        got = await take(range(0, from))
      } catch {
        // Can't reach the signaling service now: stay put and try again next rescan.
      }
      if (!running || mine !== from) return giveBack(got ?? null)
      if (got) hold(got.h, got.slot, 'active')
      else if (got === null) takenAs = 'active'
    }
    const held = mine
    if (held === null || !dials()) return
    await Promise.all(range(0, n).map((s) => (s === held ? null : dial(s))))
  }

  /** Scan, or scan once more after the one under way. Rejects as the scan does. */
  const scan = (): Promise<void> => {
    if (scanning) {
      again = true
      return scanning
    }
    scanning = (async () => {
      try {
        do {
          again = false
          await scanOnce()
        } while (again && running)
      } finally {
        scanning = null
        schedule()
      }
    })()
    return scanning
  }

  /**
   * Next rescan: a minute (five, idle) when connected; while alone, it waits as long as it's been
   * alone, up to that. None while a slot is held and nothing is dialed: a lost slot is taken again
   * at once (see hold).
   */
  const schedule = () => {
    clearTimeout(timer)
    if (!running || (mine !== null && !dials())) return
    const most = o.priority() === 'idle' ? MAX_IDLE_RESCAN_MS : MAX_RESCAN_MS
    let delay = most
    if (conns.size === 0) {
      aloneSince ??= now()
      delay = Math.min(most, Math.max(rescanMs, now() - aloneSince))
    } else aloneSince = null
    timer = setTimeout(() => void scan().catch(() => {}), delay)
  }

  return {
    async start() {
      if (!running) {
        running = true
        aloneSince = null
      }
      await scan()
      return mine === null ? 'full' : 'ok'
    },
    stop() {
      if (!running) return
      running = false
      clearTimeout(timer)
      release()
      dropEarly()
      notify()
    },
    slot: () => mine,
    rescan() {
      if (running) void scan().catch(() => {})
    },
    subscribe(cb) {
      subs.add(cb)
      return () => subs.delete(cb)
    },
  }
}
