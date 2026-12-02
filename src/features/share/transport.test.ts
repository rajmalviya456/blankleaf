import { createChannelTransport } from './channelTransport'
import { createMemoryTransport } from './memoryTransport'
import { isHello, isReply } from './protocol'
import type { Conn, TestTransport } from './transport'

const next = (c: Conn) => new Promise<unknown>((resolve) => c.onMessage(resolve))

describe.each([
  [
    'memory',
    () => {
      const t = createMemoryTransport()
      return [t, t] as const
    },
  ],
  [
    'channel',
    () => {
      const name = `t-${Math.random()}`
      return [createChannelTransport(name), createChannelTransport(name)] as const
    },
  ],
])('%s transport', (_label, make: () => readonly [TestTransport, TestTransport]) => {
  it('host and connect exchange messages', async () => {
    const [a, b] = make()
    const host = await a.host('peer-1', (conn) => {
      conn.onMessage((m) => {
        if (isHello(m)) conn.send({ type: 'denied' })
      })
    })
    const c = await b.connect('peer-1', 500)
    const reply = next(c)
    c.send({ type: 'hello', v: 1, readToken: 'abc' })
    expect(await reply).toEqual({ type: 'denied' })
    c.close()
    host.stop()
  })

  it('connect to an unknown id rejects offline', async () => {
    const [, b] = make()
    await expect(b.connect('nobody', 200)).rejects.toMatchObject({ kind: 'offline' })
  })

  it('hosting an id twice rejects taken', async () => {
    const [a, b] = make()
    const host = await a.host('peer-2', () => {})
    await expect(b.host('peer-2', () => {})).rejects.toMatchObject({ kind: 'taken' })
    host.stop()
  })

  it('host.stop closes connections and frees the id', async () => {
    const [a, b] = make()
    const host = await a.host('peer-3', () => {})
    const c = await b.connect('peer-3', 500)
    const closed = new Promise<void>((resolve) => c.onClose(resolve))
    host.stop()
    await closed
    await expect(b.connect('peer-3', 200)).rejects.toMatchObject({ kind: 'offline' })
    const again = await a.host('peer-3', () => {})
    again.stop()
  })

  it('a host dials from its own id: each end knows the other by its registered id', async () => {
    const [a, b] = make()
    const accepted: Conn[] = []
    const hostA = await a.host('peer-a', (conn) => accepted.push(conn))
    const hostB = await b.host('peer-b', () => {})
    const c = await hostB.connect('peer-a', 500)
    expect(c.remoteId).toBe('peer-a')
    await vi.waitFor(() => expect(accepted).toHaveLength(1))
    expect(accepted[0].remoteId).toBe('peer-b')
    const there = next(accepted[0])
    c.send({ type: 'denied' })
    expect(await there).toEqual({ type: 'denied' })
    const back = next(c)
    accepted[0].send({ type: 'stopped' })
    expect(await back).toEqual({ type: 'stopped' })
    hostA.stop()
    hostB.stop()
  })

  it('an anonymous dialer gets a fresh id of its own, never a hosted one', async () => {
    const [a, b] = make()
    const accepted: Conn[] = []
    const host = await a.host('peer-4', (conn) => accepted.push(conn))
    const c1 = await b.connect('peer-4', 500)
    const c2 = await b.connect('peer-4', 500)
    expect(c1.remoteId).toBe('peer-4')
    await vi.waitFor(() => expect(accepted).toHaveLength(2))
    const [r1, r2] = accepted.map((x) => x.remoteId)
    expect(r1).toMatch(/^anon-/)
    expect(r2).toMatch(/^anon-/)
    expect(r1).not.toBe(r2)
    c1.close()
    c2.close()
    host.stop()
  })

  it('a host whose id the broker gives away is told it is lost; the id is free again', async () => {
    const [a, b] = make()
    const accepted: Conn[] = []
    const hostA = await a.host('peer-7', (conn) => accepted.push(conn))
    const hostB = await b.host('peer-8', () => {})
    const c = await hostB.connect('peer-7', 500)
    await vi.waitFor(() => expect(accepted).toHaveLength(1))
    const lost = vi.fn()
    hostA.onLost(lost)
    a.evict('peer-7')
    await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1))
    await expect(hostA.connect('peer-8', 200)).rejects.toMatchObject({ kind: 'unavailable' })
    const again = await b.host('peer-7', () => {})
    // Its connections last until it stops.
    const closed = new Promise<void>((resolve) => c.onClose(resolve))
    hostA.stop()
    await closed
    expect(lost).toHaveBeenCalledTimes(1)
    again.stop()
    hostB.stop()
  })

  it('stopping a host is not losing it', async () => {
    const [a] = make()
    const host = await a.host('peer-9', () => {})
    const lost = vi.fn()
    host.onLost(lost)
    host.stop()
    a.evict('peer-9')
    await new Promise((r) => setTimeout(r, 20))
    expect(lost).not.toHaveBeenCalled()
  })

  it('a stopped host closes the connections it dialed and dials no more', async () => {
    const [a, b] = make()
    const accepted: Conn[] = []
    const hostA = await a.host('peer-5', (conn) => accepted.push(conn))
    const hostB = await b.host('peer-6', () => {})
    const c = await hostB.connect('peer-5', 500)
    await vi.waitFor(() => expect(accepted).toHaveLength(1))
    const closedHere = new Promise<void>((resolve) => c.onClose(resolve))
    const closedThere = new Promise<void>((resolve) => accepted[0].onClose(resolve))
    hostB.stop()
    await closedHere
    await closedThere
    await expect(hostB.connect('peer-5', 200)).rejects.toMatchObject({ kind: 'unavailable' })
    hostA.stop()
  })
})

describe('protocol guards', () => {
  it('recognise valid messages only', () => {
    expect(isHello({ type: 'hello', v: 1, readToken: 'x' })).toBe(true)
    expect(isHello({ type: 'hello', v: 2, readToken: 'x' })).toBe(false)
    expect(isReply({ type: 'share', iv: 'a', ciphertext: 'b' })).toBe(true)
    expect(isReply({ type: 'wait', retryInMs: 5 })).toBe(true)
    expect(isReply({ type: 'wait' })).toBe(false)
    expect(isReply({ type: 'nope' })).toBe(false)
    expect(isReply(null)).toBe(false)
  })
})
