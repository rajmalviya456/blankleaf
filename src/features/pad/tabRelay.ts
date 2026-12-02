/**
 * Shares a pad between the tabs of one browser (spec §7.3, "one participant per browser"): only
 * the tab holding the pad's Web Lock is on the network; every tab keeps its own Yjs doc and
 * awareness in step with the others over a BroadcastChannel. Same origin, so nothing is sealed.
 *
 * Messages follow the session's: `sync1` (a state vector; answered with `sync2`, the updates the
 * asker lacks, and the first one also with a `sync1` back), live `update`s and `aware`ness. Each
 * tab also says whether it shows the pad note (`open`), and `bye` when it goes. `app` messages
 * carry whatever the pad host needs to tell its other tabs.
 */
import {
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
  type Awareness,
} from 'y-protocols/awareness'
import * as Y from 'yjs'
import type { SyncChannel } from '../sync/sync'

export interface TabRelay {
  stop(): void
  /** Whether this tab shows the pad note. */
  setOpen(open: boolean): void
  /** True while this tab or another tab of this browser shows the pad note. */
  anyOpen(): boolean
  /** The awareness clients of this browser's other tabs (not the network peers they relay). */
  tabClients(): ReadonlySet<number>
  /** The own awareness clients of the tabs (this one too) that show the pad note. */
  openClients(): number[]
  /** Send an `app` message to the other tabs of this pad. */
  post(data: unknown): void
}

export interface TabRelayOptions {
  /** An `app` message from another tab. */
  onMessage?: (data: unknown) => void
  /** Another tab came, went, or showed or hid the pad note. */
  onChange?: () => void
  /** How often each tab says it's still there. */
  heartbeatMs?: number
  /** A tab not heard from for this long is taken as gone (it crashed without a `bye`). */
  expireMs?: number
}

/** A tab's "still here", so one that crashed (no `bye`) doesn't count as showing the note for ever. */
export const HEARTBEAT_MS = 5_000
/**
 * Well above how seldom a hidden tab's timers may run (Chrome: about once a minute after five
 * minutes hidden), so a tab that is only hidden isn't forgotten. One that was forgotten and speaks
 * again is greeted like a newcomer anyway, so it tells again what it shows and who it stands for.
 */
export const EXPIRE_MS = 3 * 60_000

type Msg =
  | { t: 'sync1'; from: string; client: number; sv: Uint8Array; to?: string; reply?: boolean }
  | { t: 'sync2'; from: string; client: number; to: string; update: Uint8Array }
  | { t: 'update'; from: string; client: number; update: Uint8Array }
  | { t: 'aware'; from: string; client: number; update: Uint8Array }
  | { t: 'open'; from: string; client: number; open: boolean; to?: string }
  | { t: 'bye'; from: string; client: number }
  | { t: 'beat'; from: string; client: number }
  | { t: 'app'; from: string; client: number; data: unknown }

const TYPES = new Set(['sync1', 'sync2', 'update', 'aware', 'open', 'bye', 'beat', 'app'])

/** A Uint8Array, from whichever realm structured clone made it in. */
const isBytes = (x: unknown): x is Uint8Array =>
  Object.prototype.toString.call(x) === '[object Uint8Array]'

function isMsg(x: unknown): x is Msg {
  if (typeof x !== 'object' || x === null) return false
  const m = x as Record<string, unknown>
  if (typeof m.t !== 'string' || !TYPES.has(m.t)) return false
  if (typeof m.from !== 'string' || typeof m.client !== 'number') return false
  switch (m.t) {
    case 'sync1':
      return isBytes(m.sv)
    case 'sync2':
    case 'update':
    case 'aware':
      return isBytes(m.update)
    case 'open':
      return typeof m.open === 'boolean'
    default:
      return true
  }
}

export const tabChannelName = (padId: string) => `blankleaf-pad-${padId}`

export function createTabRelay(
  padId: string,
  doc: Y.Doc,
  awareness: Awareness,
  channel: SyncChannel = new BroadcastChannel(tabChannelName(padId)),
  o: TabRelayOptions = {},
): TabRelay {
  const self = crypto.randomUUID()
  /**
   * Other tabs: their own awareness client, whether they show the note, the awareness clients
   * they brought (their own and the network peers they relay), and the origin that marks what
   * this relay applies from them, so it isn't sent back.
   */
  const tabs = new Map<
    string,
    { client: number; open: boolean; clients: Set<number>; origin: object; seen: number }
  >()
  const heartbeatMs = o.heartbeatMs ?? HEARTBEAT_MS
  const expireMs = o.expireMs ?? EXPIRE_MS
  const origins = new Map<object, string>()
  let open = false
  let stopped = false

  const send = (m: Record<string, unknown>) => {
    if (!stopped) channel.postMessage({ ...m, from: self, client: awareness.clientID })
  }

  const tabSeen = (m: Msg) => {
    const known = tabs.get(m.from)
    if (known && known.client === m.client) {
      known.seen = Date.now()
      return known
    }
    const origin = known?.origin ?? { relay: padId }
    origins.set(origin, m.from)
    const t = {
      client: m.client,
      open: known?.open ?? false,
      clients: new Set<number>(),
      origin,
      seen: Date.now(),
    }
    tabs.set(m.from, t)
    o.onChange?.()
    return t
  }

  const apply = (update: Uint8Array, origin: object) => {
    try {
      Y.applyUpdate(doc, update, origin)
    } catch {
      // A damaged message from our own origin: nothing to do but ignore it.
    }
  }

  /** A tab that said bye, or went silent: what it brought goes with it, unless another brought it too. */
  const forget = (from: string) => {
    const gone = tabs.get(from)
    if (!gone) return
    tabs.delete(from)
    const others = [...tabs.values()]
    const ids = [...gone.clients].filter(
      (id) =>
        id !== awareness.clientID &&
        awareness.getStates().has(id) &&
        !others.some((t) => t.clients.has(id)),
    )
    if (ids.length) removeAwarenessStates(awareness, ids, gone.origin)
    origins.delete(gone.origin)
    o.onChange?.()
  }

  channel.onmessage = (e: MessageEvent) => {
    const m: unknown = e.data
    if (stopped || !isMsg(m) || m.from === self) return
    if ('to' in m && m.to !== undefined && m.to !== self) return
    if (m.t === 'bye') return forget(m.from)
    const known = tabs.get(m.from)?.client === m.client
    const tab = tabSeen(m)
    // A tab not known (forgotten while it was quiet, say) that isn't introducing itself: greet it
    // as a newcomer, so it sends again whether it shows the note, and its awareness.
    if (!known && !(m.t === 'sync1' && !m.reply))
      send({ t: 'sync1', to: m.from, sv: Y.encodeStateVector(doc) })
    switch (m.t) {
      case 'sync1':
        send({ t: 'sync2', to: m.from, update: Y.encodeStateAsUpdate(doc, m.sv) })
        if (!m.reply) {
          // A tab just came: catch up both ways, and tell it what it can't know yet.
          send({ t: 'sync1', to: m.from, reply: true, sv: Y.encodeStateVector(doc) })
          send({ t: 'open', to: m.from, open })
          // A tab that forgot us keeps our last clock and would refuse the same state again:
          // renew ours (as awareness does every 15 s anyway), which also sends it.
          const mine = awareness.getLocalState()
          if (mine !== null) awareness.setLocalState(mine)
          const ids = [...awareness.getStates().keys()]
          if (ids.length) send({ t: 'aware', update: encodeAwarenessUpdate(awareness, ids) })
        }
        return
      case 'sync2':
      case 'update':
        return apply(m.update, tab.origin)
      case 'aware':
        try {
          applyAwarenessUpdate(awareness, m.update, tab.origin)
        } catch {
          // As above.
        }
        return
      case 'open':
        if (tab.open !== m.open) {
          tab.open = m.open
          o.onChange?.()
        }
        return
      case 'app':
        return o.onMessage?.(m.data)
      case 'beat':
        return
    }
  }

  const fromTab = (origin: unknown) =>
    typeof origin === 'object' && origin !== null && origins.has(origin)

  const onUpdate = (update: Uint8Array, from: unknown) => {
    if (!fromTab(from)) send({ t: 'update', update })
  }
  const onAwareness = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    from: unknown,
  ) => {
    if (fromTab(from)) {
      const t = tabs.get(origins.get(from as object)!)
      if (t) {
        for (const id of [...added, ...updated]) t.clients.add(id)
        for (const id of removed) t.clients.delete(id)
      }
      return
    }
    const ids = [...added, ...updated, ...removed]
    if (ids.length) send({ t: 'aware', update: encodeAwarenessUpdate(awareness, ids) })
  }
  doc.on('update', onUpdate)
  awareness.on('update', onAwareness)

  send({ t: 'sync1', sv: Y.encodeStateVector(doc) })

  const beat = setInterval(() => {
    send({ t: 'beat' })
    const cutoff = Date.now() - expireMs
    for (const [from, t] of [...tabs]) if (t.seen < cutoff) forget(from)
  }, heartbeatMs)

  return {
    stop() {
      if (stopped) return
      send({ t: 'bye' })
      stopped = true
      clearInterval(beat)
      doc.off('update', onUpdate)
      awareness.off('update', onAwareness)
      channel.onmessage = null
      channel.close()
    },
    setOpen(next) {
      if (next === open) return
      open = next
      send({ t: 'open', open })
    },
    anyOpen: () => open || [...tabs.values()].some((t) => t.open),
    tabClients: () => new Set([...tabs.values()].map((t) => t.client)),
    openClients: () => [
      ...(open ? [awareness.clientID] : []),
      ...[...tabs.values()].filter((t) => t.open).map((t) => t.client),
    ],
    post(data) {
      send({ t: 'app', data })
    },
  }
}
