import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryTransport } from '../share/memoryTransport'
import { TransportError, type Conn, type Host, type ShareTransport } from '../share/transport'
import { SLOT_COUNT } from './crypto'
import { createMesh, type Mesh, type Priority } from './mesh'
import type { Wire } from './protocol'

const SLOTS = Array.from({ length: SLOT_COUNT }, (_, i) => `bpad-slot${i}`)
const HI: Wire = { type: 'hi', v: 1, nonce: 'n' }

/** What one browser's mesh handed over, and which of those connections are still open. */
function browser(
  t: ShareTransport<Wire>,
  priority: () => Priority = () => 'active',
  dials?: () => boolean,
) {
  const seen: { c: Conn<Wire>; dialer: boolean; open: boolean }[] = []
  const mesh = createMesh({
    transport: t,
    slotIds: SLOTS,
    priority,
    dials,
    onConn: (c, dialer) => {
      const entry = { c, dialer, open: true }
      seen.push(entry)
      c.onClose(() => (entry.open = false))
    },
  })
  meshes.push(mesh)
  return { mesh, seen, open: () => seen.filter((s) => s.open) }
}

let meshes: Mesh[] = []
const hosts: Host<Wire>[] = []

beforeEach(() => {
  vi.useFakeTimers()
  meshes = []
})

afterEach(() => {
  meshes.forEach((m) => m.stop())
  hosts.splice(0).forEach((h) => h.stop())
  vi.useRealTimers()
})

/** Let pending connections and closes land, without letting any timer fire. */
const settle = () => vi.advanceTimersByTimeAsync(0)

/** Take slot `i` with a bare host that never dials: someone else's browser. */
async function squat(
  t: ShareTransport<Wire>,
  i: number,
  onConn: (c: Conn<Wire>) => void = () => {},
) {
  const h = await t.host(SLOTS[i], onConn)
  hosts.push(h)
  return h
}

describe('pad mesh', () => {
  it('three browsers each take a slot and end up connected to each other', async () => {
    const t = createMemoryTransport<Wire>()
    const bs = [browser(t), browser(t), browser(t)]
    for (const b of bs) expect(await b.mesh.start()).toBe('ok')
    await vi.runOnlyPendingTimersAsync()
    expect(bs.map((b) => b.mesh.slot())).toEqual([0, 1, 2])
    expect(bs.map((b) => b.seen.length)).toEqual([2, 2, 2])
    expect(bs.map((b) => b.open().length)).toEqual([2, 2, 2])
    // Each end knows the other by its slot id; the later browser dialed.
    expect(bs[0].seen.map((s) => [s.c.remoteId, s.dialer])).toEqual([
      [SLOTS[1], false],
      [SLOTS[2], false],
    ])
    expect(bs[2].seen.map((s) => [s.c.remoteId, s.dialer]).sort()).toEqual([
      [SLOTS[0], true],
      [SLOTS[1], true],
    ])
  })

  it('messages cross a mesh connection', async () => {
    const t = createMemoryTransport<Wire>()
    const [a, b] = [browser(t), browser(t)]
    await a.mesh.start()
    await b.mesh.start()
    const got = new Promise((resolve) => a.seen[0].c.onMessage(resolve))
    b.seen[0].c.send(HI)
    expect(await got).toEqual(HI)
  })

  it('an idle browser takes the highest free slot', async () => {
    const t = createMemoryTransport<Wire>()
    const idle = browser(t, () => 'idle')
    expect(await idle.mesh.start()).toBe('ok')
    expect(idle.mesh.slot()).toBe(15)
    const next = browser(t, () => 'idle')
    await next.mesh.start()
    expect(next.mesh.slot()).toBe(14)
    const active = browser(t)
    await active.mesh.start()
    expect(active.mesh.slot()).toBe(0)
  })

  it('reports full when all 16 slots are taken, and joins after one frees', async () => {
    const t = createMemoryTransport<Wire>()
    const taken = await Promise.all(SLOTS.map((_, i) => squat(t, i)))
    const late = browser(t)
    expect(await late.mesh.start()).toBe('full')
    expect(late.mesh.slot()).toBeNull()
    taken[7].stop()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(late.mesh.slot()).toBe(7)
    expect(late.open().length).toBe(15)
  })

  it('a browser that was alone finds a newcomer on rescan', async () => {
    const t = createMemoryTransport<Wire>()
    const alone = browser(t)
    await alone.mesh.start()
    expect(alone.seen).toEqual([])
    // The newcomer's own dial got lost: only the rescan can bring them together.
    const accepted: Conn<Wire>[] = []
    await squat(t, 3, (c) => accepted.push(c))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(alone.seen.map((s) => [s.c.remoteId, s.dialer])).toEqual([[SLOTS[3], true]])
    expect(accepted.map((c) => c.remoteId)).toEqual([SLOTS[0]])
  })

  it('rescan() looks again at once', async () => {
    const t = createMemoryTransport<Wire>()
    const a = browser(t)
    await a.mesh.start()
    await squat(t, 5)
    a.mesh.rescan()
    await settle()
    expect(a.seen.map((s) => s.c.remoteId)).toEqual([SLOTS[5]])
  })

  it('stop() releases the slot and closes its connections', async () => {
    const t = createMemoryTransport<Wire>()
    const [a, b] = [browser(t), browser(t)]
    await a.mesh.start()
    await b.mesh.start()
    expect(b.open().length).toBe(1)
    a.mesh.stop()
    await settle()
    expect(a.mesh.slot()).toBeNull()
    expect(a.open()).toEqual([])
    expect(b.open()).toEqual([])
    // The slot is free for someone else, and a stopped mesh dials no more.
    const c = browser(t)
    await c.mesh.start()
    expect(c.mesh.slot()).toBe(0)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(a.seen.length).toBe(1)
  })

  it('a dropped connection is dialed again on the next rescan', async () => {
    const t = createMemoryTransport<Wire>()
    const [a, b] = [browser(t), browser(t)]
    await a.mesh.start()
    await b.mesh.start()
    b.seen[0].c.close()
    await settle()
    expect(a.open()).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(a.open().length).toBe(1)
    expect(b.open().length).toBe(1)
  })

  it('hangs up on callers that hold no slot of this pad, or that claim ours', async () => {
    const t = createMemoryTransport<Wire>()
    const a = browser(t)
    await a.mesh.start()
    const anon = await t.connect(SLOTS[0])
    const stranger = await t.host('bpad-elsewhere', () => {})
    hosts.push(stranger)
    const foreign = await stranger.connect(SLOTS[0])
    const closed = [false, false]
    anon.onClose(() => (closed[0] = true))
    foreign.onClose(() => (closed[1] = true))
    await settle()
    expect(closed).toEqual([true, true])
    expect(a.seen).toEqual([])
  })

  it('hangs up on a caller that claims our own slot id', async () => {
    const plain = createMemoryTransport<Wire>()
    // A transport that would get a caller's id wrong; the mesh still mustn't talk to itself.
    const t: ShareTransport<Wire> = {
      connect: plain.connect,
      host: (id, onConn) => plain.host(id, (c) => onConn({ ...c, remoteId: SLOTS[0] })),
    }
    const a = browser(t)
    await a.mesh.start()
    const stranger = await plain.host(SLOTS[9], () => {})
    hosts.push(stranger)
    const c = await stranger.connect(SLOTS[0])
    let closed = false
    c.onClose(() => (closed = true))
    await settle()
    expect(closed).toBe(true)
    expect(a.seen).toEqual([])
  })

  it('skips a connection that closed before it could be taken up', async () => {
    const plain = createMemoryTransport<Wire>()
    const t: ShareTransport<Wire> = {
      connect: plain.connect,
      host: async (id, onConn) => {
        const h = await plain.host(id, onConn)
        return {
          ...h,
          connect: async (to, ms) => {
            const c = await h.connect(to, ms)
            c.close()
            await new Promise<void>((r) => queueMicrotask(r))
            return c
          },
        }
      },
    }
    await squat(plain, 4)
    const a = browser(t)
    await a.mesh.start()
    expect(a.seen).toEqual([])
  })

  it('stops trying slots once stopped mid-claim', async () => {
    const plain = createMemoryTransport<Wire>()
    for (let i = 0; i < 3; i++) await squat(plain, i)
    const tried: string[] = []
    const t: ShareTransport<Wire> = {
      connect: plain.connect,
      host: (id, onConn) => {
        tried.push(id)
        return plain.host(id, onConn)
      },
    }
    const a = browser(t)
    const started = a.mesh.start()
    a.mesh.stop()
    await started
    expect(tried).toEqual([SLOTS[0]])
    expect(a.mesh.slot()).toBeNull()
  })

  it('a browser whose slot was given away takes another and reconnects to the others', async () => {
    const t = createMemoryTransport<Wire>()
    const bs = [browser(t), browser(t), browser(t)]
    for (const b of bs) await b.mesh.start()
    const cb = vi.fn()
    bs[1].mesh.subscribe(cb)
    // Asleep too long: the signaling server let go of slot 1, and a newcomer took it.
    t.evict(SLOTS[1])
    await squat(t, 1)
    await settle()
    expect(cb).toHaveBeenCalled()
    expect(bs[1].mesh.slot()).toBe(3)
    expect(bs[1].open().map((s) => s.c.remoteId)).toEqual([SLOTS[0], SLOTS[1], SLOTS[2]])
    for (const b of [bs[0], bs[2]]) expect(b.open().map((s) => s.c.remoteId)).toContain(SLOTS[3])
    // What it had from slot 1 is closed on both ends.
    expect(bs[0].open().filter((s) => s.c.remoteId === SLOTS[1])).toEqual([])
    expect(bs[2].open().filter((s) => s.c.remoteId === SLOTS[1])).toEqual([])
  })

  it('a signaling socket that drops and comes back keeps the slot and its connections', async () => {
    const plain = createMemoryTransport<Wire>()
    let socketDown = false
    const t: ShareTransport<Wire> = {
      connect: plain.connect,
      host: async (id, onConn) => {
        const h = await plain.host(id, onConn)
        return {
          ...h,
          connect: (to, ms) =>
            socketDown ? Promise.reject(new TransportError('unavailable')) : h.connect(to, ms),
        }
      },
    }
    const [a, b] = [browser(t), browser(t)]
    await a.mesh.start()
    await b.mesh.start()
    socketDown = true
    await vi.advanceTimersByTimeAsync(60_000)
    socketDown = false
    await vi.advanceTimersByTimeAsync(10_000)
    expect([a.mesh.slot(), b.mesh.slot()]).toEqual([0, 1])
    expect(a.seen.length).toBe(1)
    expect(a.open().length).toBe(1)
    expect(b.open().length).toBe(1)
  })

  it('when both dial at once, both keep the connection dialed by the lower slot', async () => {
    const plain = createMemoryTransport<Wire>()
    // Dials between slots 0 and 1 start only when released, so the two can cross.
    const held: (() => void)[] = []
    let hold = false
    const t: ShareTransport<Wire> = {
      connect: plain.connect,
      host: async (id, onConn) => {
        const h = await plain.host(id, onConn)
        return {
          stop: h.stop,
          onLost: h.onLost,
          connect: async (to, ms) => {
            if (hold && (to === SLOTS[0] || to === SLOTS[1]))
              await new Promise<void>((r) => held.push(r))
            return h.connect(to, ms)
          },
        }
      },
    }
    const [a, b] = [browser(t), browser(t)]
    await a.mesh.start()
    hold = true
    const started = b.mesh.start()
    await settle()
    a.mesh.rescan()
    await settle()
    // Both have dialed the other, and neither call has arrived yet.
    expect(held.length).toBe(2)
    held.splice(0).forEach((r) => r())
    await started
    await settle()
    expect(a.open().map((s) => s.dialer)).toEqual([true])
    expect(b.open().map((s) => s.dialer)).toEqual([false])
    const got = new Promise((resolve) => b.open()[0].c.onMessage(resolve))
    a.open()[0].c.send(HI)
    expect(await got).toEqual(HI)
  })

  it('an idle browser that becomes active moves to the lowest free slot on rescan', async () => {
    const t = createMemoryTransport<Wire>()
    let priority: Priority = 'idle'
    const other = browser(t)
    await other.mesh.start()
    const a = browser(t, () => priority)
    await a.mesh.start()
    expect(a.mesh.slot()).toBe(15)
    expect(a.open().map((s) => s.c.remoteId)).toEqual([SLOTS[0]])
    priority = 'active'
    a.mesh.rescan()
    await settle()
    expect(a.mesh.slot()).toBe(1)
    // Its connections moved with it.
    expect(a.open().map((s) => s.c.remoteId)).toEqual([SLOTS[0]])
    expect(other.open().map((s) => s.c.remoteId)).toEqual([SLOTS[1]])
  })

  it('an idle browser that becomes active keeps its slot when none lower is free', async () => {
    const t = createMemoryTransport<Wire>()
    for (let i = 0; i < 15; i++) await squat(t, i)
    let priority: Priority = 'idle'
    const a = browser(t, () => priority)
    await a.mesh.start()
    expect(a.mesh.slot()).toBe(15)
    const before = a.open().length
    priority = 'active'
    a.mesh.rescan()
    await settle()
    expect(a.mesh.slot()).toBe(15)
    expect(a.open().length).toBe(before)
  })

  /** A transport that notes when each dial to `slot` (left empty) starts. */
  function dialsTo(slot: number) {
    const plain = createMemoryTransport<Wire>()
    const dials: number[] = []
    const t: ShareTransport<Wire> = {
      connect: plain.connect,
      host: async (id, onConn) => {
        const h = await plain.host(id, onConn)
        return {
          stop: h.stop,
          onLost: h.onLost,
          connect: (to, ms) => {
            if (to === SLOTS[slot]) dials.push(Date.now())
            return h.connect(to, ms)
          },
        }
      },
    }
    return { t, dials }
  }

  it('backs off while alone, up to a minute, and rescans every minute once connected', async () => {
    const { t, dials } = dialsTo(15)
    const t0 = Date.now()
    const a = browser(t)
    await a.mesh.start()
    await vi.advanceTimersByTimeAsync(300_000)
    const gaps = dials.map((d, i) => d - (i ? dials[i - 1] : t0))
    expect(gaps[0]).toBe(0)
    expect(gaps[1]).toBe(10_000)
    for (let i = 2; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThanOrEqual(gaps[i - 1])
    expect(Math.max(...gaps)).toBe(60_000)
    // Once someone is there, every minute: a newcomer dials everyone, so rescans only heal.
    await squat(t, 4)
    await vi.advanceTimersByTimeAsync(60_000)
    dials.length = 0
    await vi.advanceTimersByTimeAsync(180_000)
    expect(dials.length).toBe(3)
  })

  it('an idle browser backs off to five minutes, alone or connected', async () => {
    const { t, dials } = dialsTo(0)
    const t0 = Date.now()
    const a = browser(t, () => 'idle')
    await a.mesh.start()
    expect(a.mesh.slot()).toBe(15)
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    const gaps = dials.map((d, i) => d - (i ? dials[i - 1] : t0))
    expect(Math.max(...gaps)).toBe(5 * 60_000)
    await squat(t, 4)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    dials.length = 0
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(dials.length).toBe(3)
  })

  it('turning active, a browser waiting at the idle pace looks again when asked', async () => {
    const t = createMemoryTransport<Wire>()
    let priority: Priority = 'idle'
    const a = browser(t, () => priority)
    await a.mesh.start()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    await squat(t, 3)
    priority = 'active'
    a.mesh.rescan()
    await settle()
    expect(a.open().map((s) => s.c.remoteId)).toEqual([SLOTS[3]])
  })

  it('a browser that only answers takes a slot and accepts calls, but never dials', async () => {
    const plain = createMemoryTransport<Wire>()
    let dialed = 0
    const t: ShareTransport<Wire> = {
      connect: plain.connect,
      host: async (id, onConn) => {
        const h = await plain.host(id, onConn)
        return {
          stop: h.stop,
          onLost: h.onLost,
          connect: (to, ms) => (dialed++, h.connect(to, ms)),
        }
      },
    }
    await squat(t, 0)
    const quiet = browser(
      t,
      () => 'idle',
      () => false,
    )
    await quiet.mesh.start()
    expect(quiet.mesh.slot()).toBe(15)
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(dialed).toBe(0)
    expect(quiet.seen).toEqual([])
    // A newcomer (on a transport of its own, so its dials aren't counted) dials it; it answers.
    const newcomer = browser(plain)
    await newcomer.mesh.start()
    await settle()
    expect(quiet.open().map((s) => [s.c.remoteId, s.dialer])).toEqual([[SLOTS[1], false]])
    expect(dialed).toBe(0)
  })

  it('tells subscribers when its slot changes', async () => {
    const t = createMemoryTransport<Wire>()
    const a = browser(t)
    const cb = vi.fn()
    const off = a.mesh.subscribe(cb)
    await a.mesh.start()
    expect(cb).toHaveBeenCalled()
    cb.mockClear()
    a.mesh.stop()
    expect(cb).toHaveBeenCalled()
    off()
  })

  it('start() rejects when the signaling service can’t be reached, and keeps trying', async () => {
    const plain = createMemoryTransport<Wire>()
    let down = true
    const t: ShareTransport<Wire> = {
      connect: plain.connect,
      host: (id, onConn) =>
        down ? Promise.reject(new TransportError('unavailable')) : plain.host(id, onConn),
    }
    const a = browser(t)
    await expect(a.mesh.start()).rejects.toMatchObject({ kind: 'unavailable' })
    down = false
    await vi.advanceTimersByTimeAsync(10_000)
    expect(a.mesh.slot()).toBe(0)
  })
})
