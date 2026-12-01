/**
 * Stand-ins for what the tabs of one browser share: BroadcastChannels (by name) and Web Locks.
 * Each "tab" in a test takes its own channel objects from the same hub, as real tabs do.
 */
import type { LockManagerLike } from '../src/features/share/host'
import type { SyncChannel } from '../src/features/sync/sync'

export class ChannelHub {
  private members = new Map<string, Set<HubChannel>>()
  /** A new channel on `name`, as `new BroadcastChannel(name)` in one tab. */
  open = (name: string): SyncChannel => new HubChannel(this, name)
  join(name: string, c: HubChannel) {
    const set = this.members.get(name) ?? new Set()
    set.add(c)
    this.members.set(name, set)
  }
  leave(name: string, c: HubChannel) {
    this.members.get(name)?.delete(c)
  }
  others(name: string, c: HubChannel): HubChannel[] {
    return [...(this.members.get(name) ?? [])].filter((m) => m !== c)
  }
}

class HubChannel implements SyncChannel {
  onmessage: ((e: MessageEvent) => void) | null = null
  private closed = false
  private hub: ChannelHub
  private name: string
  constructor(hub: ChannelHub, name: string) {
    this.hub = hub
    this.name = name
    hub.join(name, this)
  }
  postMessage(data: unknown) {
    if (this.closed) return
    // Structured clone, as the real channel copies what it carries.
    const copy = structuredClone(data)
    for (const m of this.hub.others(this.name, this))
      setTimeout(() => m.onmessage?.({ data: copy } as MessageEvent), 0)
  }
  close() {
    this.closed = true
    this.hub.leave(this.name, this)
  }
}

/** Fake Web Locks: exclusive per name, queued, granted asynchronously like the real API. */
export function fakeLocks(): LockManagerLike {
  const queues = new Map<string, Promise<void>>()
  return {
    request(name, _opts, cb) {
      const prev = queues.get(name) ?? Promise.resolve()
      const run = prev.then(() => new Promise<void>((r) => setTimeout(r, 0))).then(() => cb())
      queues.set(
        name,
        run.then(
          () => undefined,
          () => undefined,
        ),
      )
      return run
    },
  }
}
