import { createPeerTransport } from './peerTransport'

// A stand-in for PeerJS: a peer registers at once and a connection opens at once.
const peerjs = vi.hoisted(() => {
  type Cb = (...args: unknown[]) => void
  class Emitter {
    private cbs = new Map<string, Cb[]>()
    on(ev: string, cb: Cb) {
      this.cbs.set(ev, [...(this.cbs.get(ev) ?? []), cb])
      return this
    }
    once(ev: string, cb: Cb) {
      const wrapped: Cb = (...a) => {
        this.cbs.set(
          ev,
          (this.cbs.get(ev) ?? []).filter((c) => c !== wrapped),
        )
        cb(...a)
      }
      return this.on(ev, wrapped)
    }
    emit(ev: string, ...a: unknown[]) {
      for (const cb of this.cbs.get(ev) ?? []) cb(...a)
    }
  }
  class Connection extends Emitter {
    open = false
    send() {}
    close() {
      this.open = false
      this.emit('close')
    }
  }
  const fake = {
    loads: 0,
    failNextLoad: false,
    serverAnswers: true,
    peers: [] as { destroyed: boolean }[],
  }
  class Peer extends Emitter {
    destroyed = false
    constructor() {
      super()
      fake.peers.push(this)
      // Registered with the signalling server straight away, if it answers at all.
      if (fake.serverAnswers) queueMicrotask(() => this.emit('open'))
    }
    connect() {
      const dc = new Connection()
      queueMicrotask(() => {
        dc.open = true
        dc.emit('open')
      })
      return dc
    }
    destroy() {
      this.destroyed = true
    }
  }
  return Object.assign(fake, { Peer })
})

vi.mock('peerjs', () => {
  peerjs.loads++
  // A download that fails, as it can on a flaky phone connection.
  if (peerjs.failNextLoad) {
    peerjs.failNextLoad = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return { Peer: peerjs.Peer }
})

afterEach(() => {
  peerjs.serverAnswers = true
})

describe('peer transport', () => {
  it('loads PeerJS again after a failed download, so "Try again" can work', async () => {
    peerjs.failNextLoad = true
    const t = createPeerTransport()
    await expect(t.connect('sender-peer')).rejects.toThrow()
    const conn = await t.connect('sender-peer')
    expect(peerjs.loads).toBe(2)
    expect(conn.send).toBeTypeOf('function')
  })

  it('gives up in time when the signalling server never answers, so the page offers Try again', async () => {
    peerjs.serverAnswers = false
    const t = createPeerTransport()
    const outcome = await Promise.race([
      t.connect('sender-peer', 200).catch((e: unknown) => e),
      new Promise((r) => setTimeout(() => r('still opening a second later'), 1000)),
    ])
    // "Couldn’t reach the sharing service", with Try again.
    expect(outcome).toMatchObject({ kind: 'unavailable' })
    // And the half-made peer lets go of the signalling server.
    expect(peerjs.peers.at(-1)?.destroyed).toBe(true)
  })

  it('sharing gives up in time too when the signalling server never answers, so it can try again', async () => {
    peerjs.serverAnswers = false
    const t = createPeerTransport({ hostTimeoutMs: 200 })
    const outcome = await Promise.race([
      t.host('sender-peer', () => {}).catch((e: unknown) => e),
      new Promise((r) => setTimeout(() => r('still registering a second later'), 1000)),
    ])
    expect(outcome).toMatchObject({ kind: 'unavailable' })
    expect(peerjs.peers.at(-1)?.destroyed).toBe(true)
  })
})
