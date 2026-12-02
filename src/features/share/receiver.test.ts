import { openDb, type BlankleafDB } from '../../db/db'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import { toB64url } from './b64'
import {
  __setPbkdf2Iterations,
  deflate,
  deriveSecrets,
  encryptSnapshot,
  PBKDF2_ITERATIONS,
  type Secrets,
} from './crypto'
import { createShareHost, type ShareHost } from './host'
import { parseShareHash } from './link'
import { createMemoryTransport } from './memoryTransport'
import { isHello, type Reply } from './protocol'
import { createReceiver, type ReceiveState } from './receiver'
import { TransportError, type Conn, type ShareTransport } from './transport'

beforeAll(() => __setPbkdf2Iterations(1000))
afterAll(() => __setPbkdf2Iterations(PBKDF2_ITERATIONS))

let db: BlankleafDB
const cleanups: (() => void)[] = []
beforeEach(() => {
  db = openDb(`recv-${Math.random()}`)
})
afterEach(async () => {
  cleanups.splice(0).forEach((f) => f())
  db.close()
  await db.delete()
})

const note = { ...newNoteDraft(1, DEFAULT_SETTINGS), title: 'plans', content: 'the plan' }

function host(t: ShareTransport): ShareHost {
  const h = createShareHost({ db, transport: t, appUrl: 'https://x.dev/blankleaf/' })
  cleanups.push(() => h.dispose())
  return h
}

function receive(
  t: ShareTransport,
  link: string,
  o: { now?: () => number; retryMs?: number } = {},
) {
  const parts = parseShareHash(new URL(link).hash)!
  const r = createReceiver({ parts, transport: t, connectTimeoutMs: 200, ...o })
  cleanups.push(() => r.dispose())
  const until = (s: ReceiveState['s']) =>
    vi.waitFor(() => expect(r.state().s).toBe(s), { timeout: 3000 })
  return { r, until }
}

describe('receiver', () => {
  it('expired link never connects', () => {
    const t = createMemoryTransport()
    const spy = vi.spyOn(t, 'connect')
    const link = 'https://x.dev/blankleaf/#/s/' + 'A'.repeat(43) + '.1.n'
    const { r } = receive(t, link)
    expect(r.state()).toEqual({ s: 'expired' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('asks for the password before connecting', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note, { expiresInMs: 300_000, password: 'kq7m-x3vr-p9tz' })
    const spy = vi.spyOn(t, 'connect')
    const { r } = receive(t, created.link)
    expect(r.state().s).toBe('need-password')
    expect(spy).not.toHaveBeenCalled()
  })

  it('no password: goes straight to the note', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note, { expiresInMs: 300_000, password: null })
    const { r, until } = receive(t, created.link)
    await until('ready')
    const st = r.state()
    if (st.s !== 'ready') throw new Error()
    expect(st.snapshot).toMatchObject({ title: 'plans', content: 'the plan' })
    expect(st.expiresAt).toBe(created.expiresAt)
  })

  it('wrong password → wrong-password, right one → ready with snapshot', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note, { expiresInMs: 300_000, password: 'kq7m-x3vr-p9tz' })
    const { r, until } = receive(t, created.link)
    r.submitPassword('wrong-wrong')
    await until('wrong-password')
    r.submitPassword('kq7mx3vrp9tz')
    await until('ready')
  })

  it('cool-down surfaces as cooldown with retryAt', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note, { expiresInMs: 300_000, password: 'kq7m-x3vr-p9tz' })
    const { r, until } = receive(t, created.link)
    for (let i = 0; i < 5; i++) {
      r.submitPassword(`wrong-${i}-wrong`)
      await until('wrong-password')
    }
    r.submitPassword('kq7m-x3vr-p9tz')
    await until('cooldown')
    const st = r.state()
    if (st.s !== 'cooldown') throw new Error()
    expect(st.retryAt).toBeGreaterThan(Date.now() + 20_000)
  })

  it('junk hellos can’t lock anyone out of a share without a password', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note, { expiresInMs: 300_000, password: null })
    const { peerId } = await deriveSecrets(
      parseShareHash(new URL(created.link).hash)!.key,
      Math.ceil(created.expiresAt / 1000),
      null,
    )
    // Five hellos with made-up tokens: with no password there's nothing to guess, so no cool-down.
    for (let i = 0; i < 5; i++) {
      const c = await t.connect(peerId)
      const reply = new Promise((r) => c.onMessage(r))
      c.send({ type: 'hello', v: 1, readToken: `junk${i}` })
      expect(await reply).toEqual({ type: 'denied' })
      c.close()
    }
    const { r, until } = receive(t, created.link)
    await until('ready')
    expect(r.state()).toMatchObject({ snapshot: { content: 'the plan' } })
  })

  it('a link without a password never asks for one, whatever the sender says', async () => {
    const t = createMemoryTransport()
    const url = `https://x.dev/#/s/${'A'.repeat(43)}.${Math.ceil(Date.now() / 1000 + 300).toString(36)}.n`
    const parts = parseShareHash(new URL(url).hash)!
    const { peerId } = await deriveSecrets(parts.key, parts.exp, null)
    // A sender from before this fix, still in a cool-down from junk hellos, then turning it down.
    const says: Reply[] = [{ type: 'wait', retryInMs: 100 }, { type: 'denied' }]
    const sender = await t.host(peerId, (c) => c.onMessage(() => c.send(says.shift()!)))
    cleanups.push(() => sender.stop())
    const seen = new Set<string>()
    const { r } = receive(t, url, { retryMs: 50 })
    r.subscribe(() => seen.add(r.state().s))
    await vi.waitFor(() => expect(says).toEqual([]), { timeout: 3000 })
    await vi.waitFor(() => expect(r.state().s).toBe('corrupt'))
    expect([...seen]).not.toContain('need-password')
    expect([...seen]).not.toContain('wrong-password')
    expect([...seen]).not.toContain('cooldown')
  })

  it('waits while the sender is offline, then connects when it comes online', async () => {
    const t = createMemoryTransport()
    const sender = host(t)
    const created = await sender.create(note, { expiresInMs: 300_000, password: null })
    sender.dispose()
    const { r, until } = receive(t, created.link, { retryMs: 50 })
    await until('waiting')
    expect(r.state()).toMatchObject({ s: 'waiting', expiresAt: created.expiresAt })
    await host(t).resume()
    await until('ready')
  })

  it('stopped share → stopped', async () => {
    const t = createMemoryTransport()
    const sender = host(t)
    const created = await sender.create(note, { expiresInMs: 300_000, password: null })
    await sender.stop(created.id)
    const { until } = receive(t, created.link)
    await until('stopped')
  })

  it('switches waiting → expired at expiry', async () => {
    const t = createMemoryTransport()
    const exp = Math.ceil((Date.now() + 400) / 1000)
    const link = `https://x.dev/blankleaf/#/s/${'A'.repeat(43)}.${exp.toString(36)}.n`
    const { until } = receive(t, link, { retryMs: 50 })
    await until('waiting')
    await until('expired')
  })

  it('a sender that never replies is treated as offline (keeps retrying)', async () => {
    const t = createMemoryTransport()
    const parts = parseShareHash(
      new URL(
        `https://x.dev/#/s/${'A'.repeat(43)}.${Math.ceil(Date.now() / 1000 + 300).toString(36)}.n`,
      ).hash,
    )!
    const { deriveSecrets } = await import('./crypto')
    const s = await deriveSecrets(parts.key, parts.exp, null)
    const silent = await t.host(s.peerId, () => {})
    cleanups.push(() => silent.stop())
    const r = createReceiver({
      parts,
      transport: t,
      connectTimeoutMs: 200,
      replyTimeoutMs: 100,
      retryMs: 50,
    })
    cleanups.push(() => r.dispose())
    await vi.waitFor(() => expect(r.state().s).toBe('waiting'), { timeout: 2000 })
  })
})

describe('big notes', () => {
  /**
   * `t` over a slow connection: messages arrive in order, each after the time its size takes at
   * `bytesPerMs`, and whatever is still on its way when either side hangs up is lost.
   */
  function slow(t: ShareTransport, bytesPerMs: number): ShareTransport {
    const pipe = (c: Conn): Conn => {
      let freeAt = 0
      let closed = false
      c.onClose(() => (closed = true))
      return {
        remoteId: c.remoteId,
        send(m) {
          freeAt = Math.max(freeAt, performance.now()) + JSON.stringify(m).length / bytesPerMs
          setTimeout(() => !closed && c.send(m), freeAt - performance.now())
        },
        onMessage: c.onMessage,
        onClose: c.onClose,
        close: c.close,
      }
    }
    return {
      host: (peerId, onConn) => t.host(peerId, (c) => onConn(pipe(c))),
      connect: async (peerId, ms) => pipe(await t.connect(peerId, ms)),
    }
  }

  /** A note of `chars` varied characters, which hardly compresses (6 MB packs to about 4.5). */
  function bigNote(chars: number) {
    const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .'
    let content = ''
    for (let at = 0; at < chars; at += 65_536) {
      const bytes = crypto.getRandomValues(new Uint8Array(Math.min(65_536, chars - at)))
      content += Array.from(bytes, (b) => letters[b % 64]).join('')
    }
    return { ...note, content }
  }

  it('a 6 MB note gets through a connection too slow to bring it within the time limits', async () => {
    // About 1.5 s for the whole note, five times the sender's and the recipient's patience.
    const t = slow(createMemoryTransport(), 4000)
    const sender = createShareHost({
      db,
      transport: t,
      appUrl: 'https://x.dev/blankleaf/',
      closeAfterReplyMs: 300,
    })
    cleanups.push(() => sender.dispose())
    const big = bigNote(6 * 1024 * 1024)
    const created = await sender.create(big, { expiresInMs: 300_000, password: null })
    const parts = parseShareHash(new URL(created.link).hash)!
    const r = createReceiver({ parts, transport: t, replyTimeoutMs: 300, retryMs: 50 })
    cleanups.push(() => r.dispose())
    await vi.waitFor(() => expect(r.state().s).toBe('ready'), { timeout: 20_000, interval: 100 })
    const st = r.state()
    if (st.s !== 'ready') throw new Error()
    expect(st.snapshot.content).toBe(big.content)
  }, 60_000)

  it('still arrives whole from a sender from before notes came in parts', async () => {
    // That sender's hello check ignores what it doesn't know, so it never sees the request.
    const plain = createMemoryTransport()
    const t: ShareTransport = {
      host: (peerId, onConn) =>
        plain.host(peerId, (c) =>
          onConn({
            ...c,
            onMessage: (cb) =>
              c.onMessage((m) =>
                cb(isHello(m) ? { type: 'hello', v: 1, readToken: m.readToken } : m),
              ),
          }),
        ),
      connect: (peerId, ms) => plain.connect(peerId, ms),
    }
    const replies: unknown[] = []
    const spied: ShareTransport = {
      ...t,
      connect: async (peerId, ms) => {
        const c = await t.connect(peerId, ms)
        c.onMessage((m) => replies.push(m))
        return c
      },
    }
    const created = await host(t).create(note, { expiresInMs: 300_000, password: null })
    const { r, until } = receive(spied, created.link)
    await until('ready')
    expect(replies).toEqual([expect.objectContaining({ type: 'share' })])
    expect(r.state()).toMatchObject({ snapshot: { content: 'the plan' } })
  })
})

describe('a note too large to open', () => {
  /** A sender at `url`'s peer id that answers any hello with `reply`, made with its secrets. */
  async function sender(t: ShareTransport, url: string, reply: (s: Secrets) => Promise<unknown[]>) {
    const parts = parseShareHash(new URL(url).hash)!
    const secrets = await deriveSecrets(parts.key, parts.exp, null)
    const messages = await reply(secrets)
    const h = await t.host(secrets.peerId, (c) =>
      c.onMessage((m) => isHello(m) && messages.forEach((x) => c.send(x as Reply))),
    )
    cleanups.push(() => h.stop())
  }
  const link = () =>
    `https://x.dev/#/s/${'A'.repeat(43)}.${Math.ceil(Date.now() / 1000 + 300).toString(36)}.n`

  it('a small reply that would unpack to a huge note is turned down', async () => {
    const t = createMemoryTransport()
    const url = link()
    await sender(t, url, async (s) => {
      // 67 million characters of the same letter: about 90 KB on the way.
      const snap = { v: 1, title: '', language: 'auto', mode: 'plain', content: 'a'.repeat(67e6) }
      const packed = await deflate(new TextEncoder().encode(JSON.stringify(snap)))
      expect(packed.length).toBeLessThan(100_000)
      const { iv, ciphertext } = await encryptSnapshot(s, packed)
      return [{ type: 'share', iv: toB64url(iv), ciphertext: toB64url(ciphertext) }]
    })
    const { until } = receive(t, url)
    await until('too-large')
  }, 30_000)

  it('parts adding up to more than any note can be are turned down as they come', async () => {
    const t = createMemoryTransport()
    const url = link()
    await sender(t, url, async () => [
      { type: 'parts', iv: 'AAAAAAAAAAAAAAAA', count: 3 },
      { type: 'part', i: 0, data: 'A'.repeat(5e6) },
      { type: 'part', i: 1, data: 'A'.repeat(5e6) },
    ])
    const { until } = receive(t, url)
    await until('too-large')
  })
})

describe('after the share page is left', () => {
  // "Go to my notes" (or StrictMode's discarded first mount) disposes the receiver, and the tab
  // goes on to run the app: from then on nothing may reach the signalling server.
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
  /** A link good for five more minutes, to a sender who isn't online. */
  const link = (flag: 'n' | 'p') =>
    `https://x.dev/#/s/${'A'.repeat(43)}.${Math.ceil(Date.now() / 1000 + 300).toString(36)}.${flag}`

  it('a connection still being made ends quietly: no retry, no new connection', async () => {
    const t = createMemoryTransport()
    let fail: (e: unknown) => void = () => {}
    const connect = vi
      .spyOn(t, 'connect')
      .mockImplementation(() => new Promise<Conn>((_, reject) => (fail = reject)))
    const { r } = receive(t, link('n'), { retryMs: 10 })
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1))
    r.dispose()
    fail(new TransportError('offline'))
    await pause(100)
    expect(connect).toHaveBeenCalledTimes(1)
    expect(r.state().s).toBe('connecting')
  })

  it('a reply still awaited ends quietly: no retry, no new connection', async () => {
    const t = createMemoryTransport()
    const url = link('n')
    const parts = parseShareHash(new URL(url).hash)!
    const { peerId } = await deriveSecrets(parts.key, parts.exp, null)
    // A sender that takes the connection and hasn't answered yet.
    const hello = vi.fn()
    const sender = await t.host(peerId, (c) => c.onMessage(hello))
    cleanups.push(() => sender.stop())
    const connect = vi.spyOn(t, 'connect')
    const { r } = receive(t, url, { retryMs: 10 })
    await vi.waitFor(() => expect(hello).toHaveBeenCalled())
    r.dispose()
    await pause(100)
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it('a password still being worked out connects to no one', async () => {
    const t = createMemoryTransport()
    const connect = vi.spyOn(t, 'connect')
    const { r } = receive(t, link('p'), { retryMs: 10 })
    r.submitPassword('kq7m-x3vr-p9tz')
    r.dispose()
    await pause(100)
    expect(connect).not.toHaveBeenCalled()
  })

  it('a receiver dropped straight away (StrictMode’s first mount) connects to no one', async () => {
    const t = createMemoryTransport()
    const connect = vi.spyOn(t, 'connect')
    const { r } = receive(t, link('n'), { retryMs: 10 })
    r.dispose()
    await pause(100)
    expect(connect).not.toHaveBeenCalled()
  })
})
