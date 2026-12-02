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
    off(ev: string, cb: Cb) {
      this.cbs.set(
        ev,
        (this.cbs.get(ev) ?? []).filter((c) => c !== cb),
      )
      return this
    }
    emit(ev: string, ...a: unknown[]) {
      for (const cb of this.cbs.get(ev) ?? []) cb(...a)
    }
  }
  class Connection extends Emitter {
    open = false
    /** PeerJS's default: BinaryPack, which unpacks whatever arrives before anyone sees it. */
    serialization = 'binary'
    /** The id of the peer at the other end, as the signalling server knows it. */
    peer = ''
    sent: unknown[] = []
    send(m: unknown) {
      this.sent.push(m)
    }
    close() {
      this.open = false
      this.emit('close')
    }
  }
  const fake = {
    loads: 0,
    failNextLoad: false,
    serverAnswers: true,
    /** Whether a connection someone dials opens on its own. */
    connectionsOpen: true,
    peers: [] as { destroyed: boolean }[],
  }
  class Peer extends Emitter {
    destroyed = false
    disconnected = false
    constructor() {
      super()
      fake.peers.push(this)
      // Registered with the signalling server straight away, if it answers at all.
      if (fake.serverAnswers) queueMicrotask(() => this.emit('open'))
    }
    connect(id: string, o?: { serialization?: string }) {
      const dc = new Connection()
      dc.peer = id
      if (o?.serialization) dc.serialization = o.serialization
      ;(this as unknown as { last: Connection }).last = dc
      if (fake.connectionsOpen)
        queueMicrotask(() => {
          dc.open = true
          dc.emit('open')
        })
      return dc
    }
    reconnect() {
      this.reconnects++
    }
    reconnects = 0
    destroy() {
      if (this.destroyed) return
      this.destroyed = true
      this.disconnected = true
      this.emit('close')
    }
  }
  return Object.assign(fake, { Peer, Connection })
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
  peerjs.connectionsOpen = true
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

  describe('what a connection may send', () => {
    type FakePeer = InstanceType<typeof peerjs.Peer>
    type FakeConn = InstanceType<typeof peerjs.Connection>
    /** Sharing, with a recipient's connection arriving as `serialization`. */
    async function arrive(serialization: string, from = 'recipient-peer') {
      const onConn = vi.fn()
      const host = await createPeerTransport().host('sender-peer', onConn)
      const dc: FakeConn = new peerjs.Connection()
      dc.serialization = serialization
      dc.peer = from
      const close = vi.spyOn(dc, 'close')
      ;(peerjs.peers.at(-1) as FakePeer).emit('connection', dc)
      dc.open = true
      dc.emit('open')
      return { onConn, host, dc, close }
    }

    it('the sender hangs up on a connection whose messages PeerJS would unpack, before it’s used', async () => {
      // BinaryPack trusts the sizes a message claims: five bytes can keep it busy for minutes.
      const { onConn, host, close } = await arrive('binary')
      expect(close).toHaveBeenCalled()
      expect(onConn).not.toHaveBeenCalled()
      host.stop()
    })

    it('passes on short JSON text, and drops anything too long without reading it', async () => {
      const { onConn, host, dc, close } = await arrive('raw')
      expect(close).not.toHaveBeenCalled()
      expect(onConn).toHaveBeenCalledTimes(1)
      const got = vi.fn()
      onConn.mock.calls[0][0].onMessage(got)
      const parse = vi.spyOn(JSON, 'parse')
      try {
        dc.emit('data', `{"type":"hello","v":1,"readToken":"${'A'.repeat(2_000_000)}"}`)
        expect(parse).not.toHaveBeenCalled()
      } finally {
        parse.mockRestore()
      }
      dc.emit('data', new Uint8Array([0xdd, 0xff, 0xff, 0xff, 0xff]).buffer)
      dc.emit('data', 'not json')
      expect(got).not.toHaveBeenCalled()
      dc.emit('data', '{"type":"hello","v":1,"readToken":"abc"}')
      expect(got).toHaveBeenCalledExactlyOnceWith({ type: 'hello', v: 1, readToken: 'abc' })
      host.stop()
    })

    it('a connection a host accepts knows the caller by its registered id', async () => {
      const { onConn, host } = await arrive('raw', 'bpad-caller')
      expect(onConn.mock.calls[0][0].remoteId).toBe('bpad-caller')
      host.stop()
    })

    it('the recipient asks for messages as they are, and sends them as JSON text', async () => {
      const conn = await createPeerTransport().connect('sender-peer')
      conn.send({ type: 'got', i: 3 })
      const peer = peerjs.peers.at(-1) as FakePeer
      const dc = (peer as unknown as { last: FakeConn }).last
      expect(dc.serialization).toBe('raw')
      expect(dc.sent).toEqual(['{"type":"got","i":3}'])
    })
  })

  describe('losing a hosted id', () => {
    type FakePeer = InstanceType<typeof peerjs.Peer>
    type FakeConn = InstanceType<typeof peerjs.Connection>

    it('a dropped signaling socket is not a lost id: connections stay open, and it reconnects', async () => {
      vi.useFakeTimers()
      try {
        const onConn = vi.fn()
        const host = await createPeerTransport().host('bpad-a', onConn)
        const peer = peerjs.peers.at(-1) as FakePeer
        const dc: FakeConn = new peerjs.Connection()
        dc.serialization = 'raw'
        dc.peer = 'bpad-b'
        peer.emit('connection', dc)
        dc.open = true
        dc.emit('open')
        const conn = onConn.mock.calls[0][0]
        const closed = vi.fn()
        conn.onClose(closed)
        const lost = vi.fn()
        host.onLost(lost)
        peer.disconnected = true
        peer.emit('disconnected')
        await vi.advanceTimersByTimeAsync(1000)
        expect(peer.reconnects).toBe(1)
        expect(lost).not.toHaveBeenCalled()
        expect(closed).not.toHaveBeenCalled()
        expect(peer.destroyed).toBe(false)
        host.stop()
      } finally {
        vi.useRealTimers()
      }
    })

    it('an id taken by someone else while away is lost: the host says so and lets go', async () => {
      const host = await createPeerTransport().host('bpad-a', () => {})
      const peer = peerjs.peers.at(-1) as FakePeer
      const lost = vi.fn()
      host.onLost(lost)
      peer.emit('error', { type: 'unavailable-id', message: 'ID "bpad-a" is taken' })
      expect(lost).toHaveBeenCalledTimes(1)
      // No reconnect loop against an id someone else holds.
      expect(peer.destroyed).toBe(true)
      await expect(host.connect('bpad-b')).rejects.toMatchObject({ kind: 'unavailable' })
      host.stop()
      expect(lost).toHaveBeenCalledTimes(1)
    })

    it('a Peer destroyed out from under the host is lost; stop() is not', async () => {
      const t = createPeerTransport()
      const host = await t.host('bpad-a', () => {})
      const lost = vi.fn()
      host.onLost(lost)
      ;(peerjs.peers.at(-1) as FakePeer).destroy()
      expect(lost).toHaveBeenCalledTimes(1)
      const other = await t.host('bpad-c', () => {})
      const notLost = vi.fn()
      other.onLost(notLost)
      other.stop()
      expect(notLost).not.toHaveBeenCalled()
    })
  })

  describe('dialing from a hosted id', () => {
    type FakePeer = InstanceType<typeof peerjs.Peer>
    type FakeConn = InstanceType<typeof peerjs.Connection>
    const lastConn = (p: FakePeer) => (p as unknown as { last: FakeConn }).last

    it('dials from the registered peer, as JSON text, and knows the other end by the id dialed', async () => {
      const host = await createPeerTransport().host('bpad-a', () => {})
      const peer = peerjs.peers.at(-1) as FakePeer
      const count = peerjs.peers.length
      const conn = await host.connect('bpad-b')
      expect(peerjs.peers.length).toBe(count)
      expect(conn.remoteId).toBe('bpad-b')
      const dc = lastConn(peer)
      expect(dc.peer).toBe('bpad-b')
      expect(dc.serialization).toBe('raw')
      conn.send({ type: 'got', i: 1 })
      expect(dc.sent).toEqual(['{"type":"got","i":1}'])
      host.stop()
    })

    it('an id nobody holds fails offline, unmoved by other ids that are missing', async () => {
      const host = await createPeerTransport().host('bpad-a', () => {})
      const peer = peerjs.peers.at(-1) as FakePeer
      peerjs.connectionsOpen = false
      const dialing = host.connect('bpad-z', 5000).catch((e: unknown) => e)
      peer.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer bpad-y' })
      const early = await Promise.race([
        dialing,
        new Promise((r) => setTimeout(() => r('pending'), 20)),
      ])
      expect(early).toBe('pending')
      peer.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer bpad-z' })
      expect(await dialing).toMatchObject({ kind: 'offline' })
      // The host itself stays registered.
      expect(peer.destroyed).toBe(false)
      host.stop()
    })

    it('a dial that never opens gives up in time', async () => {
      const host = await createPeerTransport().host('bpad-a', () => {})
      peerjs.connectionsOpen = false
      await expect(host.connect('bpad-b', 50)).rejects.toMatchObject({ kind: 'offline' })
      host.stop()
    })

    it('stopping a host fails its dials at once', async () => {
      const host = await createPeerTransport().host('bpad-a', () => {})
      peerjs.connectionsOpen = false
      const dialing = host.connect('bpad-b', 5000).catch((e: unknown) => e)
      host.stop()
      const outcome = await Promise.race([
        dialing,
        new Promise((r) => setTimeout(() => r('still dialing'), 50)),
      ])
      expect(outcome).toMatchObject({ kind: 'unavailable' })
    })

    it('a stopped host dials no more', async () => {
      const host = await createPeerTransport().host('bpad-a', () => {})
      host.stop()
      await expect(host.connect('bpad-b')).rejects.toMatchObject({ kind: 'unavailable' })
    })
  })
})
