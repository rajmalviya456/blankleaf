import { setImmediate as realSetImmediate } from 'node:timers'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as E from 'lib0/encoding'
import * as Y from 'yjs'
import { cryptoPending } from '../../../tests/cryptoIdle'
import { toB64url } from '../share/b64'
import { __setPbkdf2Iterations, PBKDF2_ITERATIONS } from '../share/crypto'
import { createMemoryTransport } from '../share/memoryTransport'
import { TransportError, type Conn, type Host, type ShareTransport } from '../share/transport'
import {
  derivePadSecrets,
  generateOwnerKeys,
  makeProof,
  newNonce,
  open,
  seal,
  signClose,
  signOwner,
  type CloseMsg,
  type PadSecrets,
} from './crypto'
import { createPadDoc, encodedSize, loadPadDoc, padMeta, padText, wouldExceed } from './doc'
import { MAX_PAD_BYTES } from './limits'
import type { PadLinkParts } from './link'
import type { Priority } from './mesh'
import type { Inner, Wire } from './protocol'
import { createPadSession } from './session'

// Pass-through, so tests can count how often the whole doc gets encoded.
vi.mock('./doc', async (importOriginal) => {
  const m = await importOriginal<typeof import('./doc')>()
  return { ...m, encodedSize: vi.fn(m.encodedSize), wouldExceed: vi.fn(m.wouldExceed) }
})

/** One message as a browser's transport saw it go out or come in. */
interface Entry {
  who: string
  dir: 'in' | 'out'
  other: string
  type: string
  t: number
}

/**
 * The in-memory transport, with a log of every message and a switch per browser that cuts its
 * network (as when Wi-Fi drops or a laptop sleeps): its connections close, the signaling server
 * forgets its id, and nothing gets through until restored.
 */
function network() {
  const base = createMemoryTransport<Wire>()
  const log: Entry[] = []
  const view = (who: string) => {
    let down = false
    const open = new Set<Conn<Wire>>()
    const hosted = new Set<string>()
    const wrap = (c: Conn<Wire>): Conn<Wire> => {
      open.add(c)
      c.onClose(() => open.delete(c))
      const note = (dir: Entry['dir'], m: unknown) =>
        log.push({ who, dir, other: c.remoteId, type: (m as Wire).type, t: Date.now() })
      return {
        remoteId: c.remoteId,
        send(m) {
          note('out', m)
          c.send(m)
        },
        onMessage: (cb) =>
          c.onMessage((m) => {
            note('in', m)
            cb(m)
          }),
        onClose: (cb) => c.onClose(cb),
        close: () => c.close(),
      }
    }
    const t: ShareTransport<Wire> = {
      async host(id, onConn) {
        if (down) throw new TransportError('offline')
        const h = await base.host(id, (c) => (down ? c.close() : onConn(wrap(c))))
        hosted.add(id)
        const host: Host<Wire> = {
          stop: () => {
            hosted.delete(id)
            h.stop()
          },
          onLost: (cb) => h.onLost(cb),
          async connect(peerId, ms) {
            if (down) throw new TransportError('offline')
            return wrap(await h.connect(peerId, ms))
          },
        }
        return host
      },
      async connect(peerId, ms) {
        if (down) throw new TransportError('offline')
        return wrap(await base.connect(peerId, ms))
      },
    }
    return {
      t,
      cut() {
        down = true
        for (const c of open) c.close()
        for (const id of hosted) base.evict(id)
      },
      restore() {
        down = false
      },
    }
  }
  return { base, log, view }
}
type Net = ReturnType<typeof network>

interface PeerOpts {
  doc?: Y.Doc
  secrets?: PadSecrets
  parts?: PadLinkParts
  ownerKey?: CryptoKey
  priority?: Priority
  close?: CloseMsg
  color?: string
  transport?: ShareTransport<Wire>
  start?: boolean
}

let owner: { publicRaw: Uint8Array; privateKey: CryptoKey }
let P: PadLinkParts
let S: PadSecrets
const cleanups: (() => void)[] = []

beforeAll(async () => {
  __setPbkdf2Iterations(1000)
  owner = await generateOwnerKeys()
  P = {
    key: crypto.getRandomValues(new Uint8Array(32)),
    exp: 0,
    hasPassword: false,
    ownerPub: owner.publicRaw,
  }
  S = await derivePadSecrets(P, null)
})
afterAll(() => __setPbkdf2Iterations(PBKDF2_ITERATIONS))

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.useRealTimers()
})

/** A browser in the pad: its doc, awareness and session, and what the session told it. */
async function peer(net: Net, name: string, o: PeerOpts = {}) {
  const doc = o.doc ?? new Y.Doc()
  const awareness = new Awareness(doc)
  awareness.setLocalStateField('user', { name, color: o.color ?? '#336699' })
  const closed: (CloseMsg | 'expired')[] = []
  let tooLarge = 0
  const v = net.view(name)
  const session = createPadSession({
    secrets: o.secrets ?? S,
    parts: o.parts ?? P,
    doc,
    awareness,
    transport: o.transport ?? v.t,
    ownerKey: o.ownerKey,
    priority: () => o.priority ?? 'active',
    close: o.close,
    onClosed: (c) => closed.push(c),
    onTooLarge: () => tooLarge++,
  })
  cleanups.push(() => {
    // Whatever was let in, the text the editor sees and the one Yjs indexes agree.
    expect(padText(doc).length).toBe(padText(doc).toString().length)
    expect(doc.store.pendingStructs).toBeNull()
    expect(doc.store.pendingDs).toBeNull()
    session.stop()
    awareness.destroy()
    doc.destroy()
  })
  if (o.start !== false) await session.start()
  return {
    name,
    doc,
    awareness,
    session,
    net: v,
    closed,
    tooLarge: () => tooLarge,
    text: () => padText(doc).toString(),
  }
}
type TestPeer = Awaited<ReturnType<typeof peer>>

const ownerDoc = (content: string) =>
  createPadDoc({ content, title: 'Pad', language: 'auto', mode: 'plain' })

const turn = () => new Promise<void>((resolve) => realSetImmediate(resolve))

/**
 * A real turn of the event loop, and as many more as the WebCrypto calls under way need, while
 * timers are fake. Returns whether there were any.
 */
async function tick(): Promise<boolean> {
  await turn()
  if (!cryptoPending()) return false
  while (cryptoPending()) await turn()
  return true
}

async function until(cond: () => boolean, what = 'condition') {
  for (let i = 0; i < 20_000; i++) {
    if (cond()) return
    await vi.advanceTimersByTimeAsync(0)
    await tick()
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** Let everything in flight land without moving the clock. */
async function settle(rounds = 200) {
  // So many rounds in a row with nothing going on: one call's answer often leads to another.
  for (let quiet = 0; quiet < rounds; quiet++) {
    await vi.advanceTimersByTimeAsync(0)
    if (await tick()) quiet = -1
  }
}

/** Move the clock a second at a time, letting crypto finish in between. */
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 1000) {
    await vi.advanceTimersByTimeAsync(Math.min(1000, left))
    await settle(10)
  }
}

const live = (p: TestPeer, peers: number) => {
  const s = p.session.status()
  return s.s === 'live' && s.peers === peers
}

const enc = new TextEncoder()
const sealedWire = async (s: PadSecrets, inner: Inner): Promise<Wire> => ({
  type: 'sealed',
  ...(await seal(s, enc.encode(JSON.stringify(inner)))),
})

/** A bare connection from slot `slot` to `target`, outside any session: a hand-driven peer. */
async function rogue(net: Net, slot: number, target: string) {
  const h = await net.base.host(S.slotIds[slot], () => {})
  const c = await h.connect(target)
  const got: Wire[] = []
  /** What the sealed messages said (whole ones only), as the rogue knows the room key. */
  const inner: Inner[] = []
  let closed = false
  c.onMessage((m) => {
    got.push(m as Wire)
    if ((m as Wire).type === 'sealed') {
      void open(S, m as { iv: string; data: string }).then((b) =>
        inner.push(JSON.parse(new TextDecoder().decode(b))),
      )
    }
  })
  c.onClose(() => (closed = true))
  cleanups.push(() => h.stop())
  return { h, c, got, inner, closed: () => closed, types: () => got.map((m) => m.type) }
}

/** Complete the handshake as a rogue that knows the key (a member), up to sending hello. */
async function rogueJoin(net: Net, slot: number, ownerSig?: string) {
  const target = S.slotIds[0]
  const r = await rogue(net, slot, target)
  const mine = newNonce()
  r.c.send({ type: 'hi', v: 1, nonce: mine })
  await until(() => r.got.some((m) => m.type === 'hi'), 'their hi')
  const theirs = (r.got.find((m) => m.type === 'hi') as { nonce: string }).nonce
  const proof = await makeProof(S, {
    dialer: true,
    myId: S.slotIds[slot],
    theirId: target,
    mine,
    theirs,
  })
  r.c.send({ type: 'proof', proof })
  await until(() => r.got.some((m) => m.type === 'sealed'), 'their hello')
  r.c.send(await sealedWire(S, { type: 'hello', role: 'active', ...(ownerSig && { ownerSig }) }))
  return { ...r, theirs, slotId: S.slotIds[slot] }
}

describe('pad session', () => {
  it('three peers editing at once converge', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('base') })
    const b = await peer(net, 'b')
    const c = await peer(net, 'c')
    const all = [a, b, c]
    await until(() => all.every((p) => live(p, 2) && p.text() === 'base'), 'all live')
    padText(a.doc).insert(0, 'A1')
    padText(b.doc).insert(4, 'B2')
    padText(c.doc).insert(2, 'C3')
    await until(
      () => all.every((p) => p.text().length === 10 && p.text() === a.text()),
      'convergence',
    )
    expect(all.map((p) => p.text())).toEqual([a.text(), a.text(), a.text()])
    for (const s of ['A1', 'B2', 'C3', 'base'.slice(0, 2)]) expect(a.text()).toContain(s)
  })

  it('a peer that edits while disconnected merges on reconnect without duplicating text', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('hello world') })
    const b = await peer(net, 'b')
    await until(() => live(a, 1) && live(b, 1) && b.text() === 'hello world', 'synced')

    b.net.cut()
    await until(() => b.session.status().s === 'offline', 'b offline')
    await until(() => a.session.status().s === 'waiting', 'a waiting')
    // Both keep typing while apart.
    padText(b.doc).insert(11, '!!')
    padText(a.doc).insert(0, '>> ')
    await advance(5_000)
    expect(a.text()).toBe('>> hello world')
    expect(b.text()).toBe('hello world!!')

    b.net.restore()
    await advance(65_000)
    await until(() => live(a, 1) && live(b, 1) && a.text() === b.text(), 'reconnected')
    expect(a.text()).toBe('>> hello world!!')
    expect(b.text()).toBe('>> hello world!!')
  })

  it('a late joiner gets the pad from a guest while the owner is offline', async () => {
    const net = network()
    const o = await peer(net, 'o', { doc: ownerDoc('from the owner'), ownerKey: owner.privateKey })
    const g = await peer(net, 'g')
    await until(() => g.text() === 'from the owner', 'guest synced')
    o.session.stop()
    await until(() => g.session.status().s === 'waiting', 'guest alone')
    const late = await peer(net, 'late')
    await until(() => late.text() === 'from the owner', 'late joiner synced')
    expect(late.session.status()).toEqual({ s: 'live', peers: 1 })
  })

  it('a wrong password never receives pad data, and a right one still gets in', async () => {
    const net = network()
    const PW: PadLinkParts = { ...P, hasPassword: true }
    const right = await derivePadSecrets(PW, 'correct horse')
    const wrong = await derivePadSecrets(PW, 'wrong horse')
    await peer(net, 'a', { parts: PW, secrets: right, doc: ownerDoc('secret') })
    const w = await peer(net, 'w', { parts: PW, secrets: wrong })
    const wSlot = right.slotIds[1]
    const proofsToW = () =>
      net.log.filter(
        (e) => e.who === 'a' && e.dir === 'out' && e.type === 'proof' && e.other === wSlot,
      )
    await until(() => proofsToW().length === 1, 'first attempt')
    await settle()
    expect(w.session.status().s).not.toBe('live')

    // Someone with the right password still gets in while w keeps trying.
    await advance(5_000)
    const r = await peer(net, 'r', { parts: PW, secrets: right })
    await until(() => r.text() === 'secret', 'right password synced')

    await advance(6 * 60_000)
    expect(proofsToW().length).toBeGreaterThanOrEqual(2)
    expect(w.text()).toBe('')
    const sealedToW = net.log.filter(
      (e) => e.who === 'w' && e.dir === 'in' && (e.type === 'sealed' || e.type === 'part'),
    )
    expect(sealedToW).toEqual([])
    expect(r.session.status()).toEqual({ s: 'live', peers: 1 })
  })

  it('four wrong proofs in a row are only hung up on; the fifth backs that slot off', async () => {
    const net = network()
    await peer(net, 'a', { doc: ownerDoc('secret') })
    const guess = await derivePadSecrets({ ...P, hasPassword: true }, 'a guess')
    // It only calls: a's own calls to it (a's rescans) are hung up on, so they can't stand in.
    const h = await net.base.host(S.slotIds[5], (c) => c.close())
    cleanups.push(() => h.stop())
    /** One connection that answers a's hi with a proof made under the wrong password. */
    const attempt = async () => {
      const c = await h.connect(S.slotIds[0])
      const got: Wire[] = []
      let closed = false
      c.onMessage((m) => got.push(m as Wire))
      c.onClose(() => (closed = true))
      const mine = newNonce()
      c.send({ type: 'hi', v: 1, nonce: mine })
      await until(() => closed || got.some((m) => m.type === 'hi'), 'their hi or a hang-up')
      if (closed) return got
      const theirs = (got.find((m) => m.type === 'hi') as { nonce: string }).nonce
      const params = { dialer: true, myId: S.slotIds[5], theirId: S.slotIds[0], mine, theirs }
      c.send({ type: 'proof', proof: await makeProof(guess, params) })
      await until(() => closed, 'hung up on')
      return got
    }
    for (let i = 0; i < 5; i++) {
      // Each guess is heard out: a's hi comes, and nothing sealed.
      const got = await attempt()
      expect(got.map((m) => m.type)).toContain('hi')
      expect(got.some((m) => m.type === 'sealed' || m.type === 'part')).toBe(false)
      await advance(1_000)
    }
    // After the fifth, calling back from that slot gets nothing until the cool-down ends.
    expect(await attempt()).toEqual([])
    await advance(31_000)
    expect((await attempt()).map((m) => m.type)).toContain('hi')
  })

  it('wrong proofs spread out over more than ten minutes never add up to a cool-down', async () => {
    const net = network()
    await peer(net, 'a', { doc: ownerDoc('secret') })
    const guess = await derivePadSecrets({ ...P, hasPassword: true }, 'a guess')
    // It only calls: a's own calls to it (a's rescans) are hung up on, so they can't stand in.
    const h = await net.base.host(S.slotIds[5], (c) => c.close())
    cleanups.push(() => h.stop())
    const attempt = async () => {
      const c = await h.connect(S.slotIds[0])
      const got: Wire[] = []
      let closed = false
      c.onMessage((m) => got.push(m as Wire))
      c.onClose(() => (closed = true))
      const mine = newNonce()
      c.send({ type: 'hi', v: 1, nonce: mine })
      await until(() => closed || got.some((m) => m.type === 'hi'), 'their hi or a hang-up')
      if (closed) return got
      const theirs = (got.find((m) => m.type === 'hi') as { nonce: string }).nonce
      const params = { dialer: true, myId: S.slotIds[5], theirId: S.slotIds[0], mine, theirs }
      c.send({ type: 'proof', proof: await makeProof(guess, params) })
      await until(() => closed, 'hung up on')
      return got
    }
    for (let i = 0; i < 8; i++) {
      expect((await attempt()).map((m) => m.type)).toContain('hi')
      await vi.advanceTimersByTimeAsync(3 * 60_000)
    }
  })

  it('a valid close stops every peer and reaches one that was offline', async () => {
    const net = network()
    const o = await peer(net, 'o', { doc: ownerDoc('pad'), ownerKey: owner.privateKey })
    const g1 = await peer(net, 'g1')
    const g2 = await peer(net, 'g2')
    await until(() => [o, g1, g2].every((p) => live(p, 2) && p.text() === 'pad'), 'all live')

    g2.net.cut()
    await until(() => g2.session.status().s === 'offline', 'g2 offline')
    const msg = await signClose(owner.privateKey, S.padId, Date.now())
    o.session.close(msg)
    await until(() => g1.closed.length === 1, 'g1 closed')
    expect(g1.closed).toEqual([msg])
    expect(g1.session.status()).toEqual({ s: 'closed', at: msg.at })
    expect(o.session.status()).toEqual({ s: 'closed', at: msg.at })
    expect(o.closed).toEqual([])

    // The owner leaves; g1 keeps the close and stops syncing.
    o.session.stop()
    padText(g1.doc).insert(0, 'after close ')
    g2.net.restore()
    await advance(65_000)
    await until(() => g2.closed.length === 1, 'g2 closed')
    expect(g2.closed).toEqual([msg])
    expect(g2.session.status()).toEqual({ s: 'closed', at: msg.at })
    expect(g2.text()).toBe('pad')
  })

  it('a close signed by someone else is ignored', async () => {
    const net = network()
    const o = await peer(net, 'o', { doc: ownerDoc('pad'), ownerKey: owner.privateKey })
    const g = await peer(net, 'g')
    const m = await peer(net, 'm')
    await until(() => [o, g, m].every((p) => live(p, 2)), 'all live')

    const other = await generateOwnerKeys()
    const forged = await signClose(other.privateKey, S.padId, Date.now())
    const otherPad = await signClose(owner.privateKey, 'some-other-pad', Date.now())
    m.session.close(forged)
    await until(() => live(o, 1) && live(g, 1), 'm hung up')
    const m2 = await peer(net, 'm2')
    await until(() => live(m2, 2), 'm2 live')
    m2.session.close(otherPad)
    await until(() => live(o, 1) && live(g, 1), 'm2 hung up')
    await settle()

    expect(o.closed).toEqual([])
    expect(g.closed).toEqual([])
    padText(g.doc).insert(3, ' still syncing')
    await until(() => o.text() === 'pad still syncing', 'sync goes on')
  })

  it('a browser holding a close answers newcomers with it and nothing else', async () => {
    const net = network()
    const msg = await signClose(owner.privateKey, S.padId, 1234)
    const h = await peer(net, 'h', { doc: ownerDoc('old text'), close: msg })
    expect(h.session.status()).toEqual({ s: 'closed', at: 1234 })
    const n = await peer(net, 'n')
    await until(() => n.closed.length === 1, 'newcomer told')
    await settle()
    expect(n.closed).toEqual([msg])
    expect(n.text()).toBe('')
    expect(n.session.status()).toEqual({ s: 'closed', at: 1234 })
    const sent = net.log.filter((e) => e.who === 'h' && e.dir === 'out').map((e) => e.type)
    expect(sent).toEqual(['hi', 'proof', 'sealed'])
    expect(h.closed).toEqual([])
  })

  it('a browser holding a close never dials, from the start or once it takes one', async () => {
    const net = network()
    /** Dials made by browser `who`, counted on a transport of its own. */
    const counting = (on: Net, who: string) => {
      const v = on.view(who)
      const dials: string[] = []
      const t: ShareTransport<Wire> = {
        connect: v.t.connect,
        async host(id, onConn) {
          const h = await v.t.host(id, onConn)
          return {
            stop: h.stop,
            onLost: h.onLost,
            connect: (to, ms) => (dials.push(to), h.connect(to, ms)),
          }
        },
      }
      return { t, dials }
    }
    const msg = await signClose(owner.privateKey, S.padId, 1234)
    const held = counting(net, 'h')
    await peer(net, 'h', { doc: ownerDoc('old text'), close: msg, transport: held.t })
    expect(held.dials).toEqual([])
    const n = await peer(net, 'n')
    await until(() => n.closed.length === 1, 'newcomer told')
    await advance(60 * 60_000)
    expect(held.dials).toEqual([])

    // A live browser that takes a close stops dialing too.
    const net2 = network()
    const o = await peer(net2, 'o', { doc: ownerDoc('pad'), ownerKey: owner.privateKey })
    const late = counting(net2, 'g')
    const g = await peer(net2, 'g', { transport: late.t })
    await until(() => live(g, 1), 'g live')
    o.session.close(msg)
    await until(() => g.closed.length === 1, 'g closed')
    o.session.stop()
    late.dials.length = 0
    await advance(60 * 60_000)
    expect(late.dials).toEqual([])
  })

  it('the pad expires at its expiry time', async () => {
    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
    const net = network()
    const EP: PadLinkParts = { ...P, exp: Math.floor(Date.now() / 1000) + 3600 }
    const ES = await derivePadSecrets(EP, null)
    const a = await peer(net, 'a', { parts: EP, secrets: ES, doc: ownerDoc('x') })
    const b = await peer(net, 'b', { parts: EP, secrets: ES })
    await until(() => live(a, 1) && live(b, 1), 'live')

    await vi.advanceTimersByTimeAsync(3_599_000)
    await settle()
    expect(a.closed).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    await settle()
    expect(a.closed).toEqual(['expired'])
    expect(b.closed).toEqual(['expired'])
    expect(a.session.status()).toEqual({ s: 'expired' })
    expect(b.session.status()).toEqual({ s: 'expired' })

    // Opened after the expiry: never goes online.
    const late = await peer(net, 'late', { parts: EP, secrets: ES })
    expect(late.closed).toEqual(['expired'])
    expect(late.session.status()).toEqual({ s: 'expired' })
    expect(net.log.some((e) => e.who === 'late')).toBe(false)
  })

  it('an update past 5 MB is refused; the paster keeps their text and others get nothing partial', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('small') })
    const b = await peer(net, 'b')
    await until(() => live(a, 1) && b.text() === 'small', 'synced')
    const sentBefore = net.log.filter((e) => e.who === 'a' && e.dir === 'out').length

    const big = 'x'.repeat(MAX_PAD_BYTES + 1000)
    padText(a.doc).insert(5, big)
    expect(a.tooLarge()).toBe(1)
    expect(a.session.status()).toEqual({ s: 'too-large' })
    const encodes = vi.mocked(encodedSize).mock.calls.length
    padText(a.doc).insert(0, '>')
    expect(a.tooLarge()).toBe(1)
    // Typing while over the cap doesn't measure the 5 MB doc again each time.
    expect(vi.mocked(encodedSize).mock.calls.length).toBe(encodes)
    await settle()
    expect(a.text()).toBe('>small' + big)
    expect(b.text()).toBe('small')
    const sentAfter = net.log.filter((e) => e.who === 'a' && e.dir === 'out').slice(sentBefore)
    expect(sentAfter).toEqual([])
    expect(b.tooLarge()).toBe(0)

    // Taking the paste out again lets the pad sync once more.
    padText(a.doc).delete(6, big.length)
    padText(a.doc).insert(6, '!')
    await until(() => b.text() === '>small!', 'resynced')
    expect(a.session.status()).toEqual({ s: 'live', peers: 1 })
  })

  it('refuses an incoming update past 5 MB, tells the sender and keeps the connection', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('base') })
    const b = await peer(net, 'b')
    await until(() => live(a, 1) && b.text() === 'base', 'synced')
    b.net.cut()
    await until(() => b.session.status().s === 'offline', 'b offline')
    const third = Math.floor(MAX_PAD_BYTES * 0.6)
    padText(a.doc).insert(4, 'a'.repeat(third))
    padText(b.doc).insert(0, 'b'.repeat(third))
    expect(a.tooLarge() + b.tooLarge()).toBe(0)

    b.net.restore()
    await advance(65_000)
    await until(() => a.tooLarge() > 0 && b.tooLarge() > 0, 'both told')
    await settle()
    expect(a.text()).toBe('base' + 'a'.repeat(third))
    expect(b.text()).toBe('b'.repeat(third) + 'base')
    expect(a.session.status()).toEqual({ s: 'live', peers: 1 })
    expect(b.session.status()).toEqual({ s: 'live', peers: 1 })
  })

  it('the 9th active browser is told the pad is full', async () => {
    const net = network()
    const ps: TestPeer[] = []
    for (let i = 0; i < 8; i++) ps.push(await peer(net, `p${i}`, i ? {} : { doc: ownerDoc('t') }))
    await until(() => ps.every((p) => live(p, 7)), 'eight live')
    const ninth = await peer(net, 'p8')
    await until(() => ninth.session.status().s === 'full', 'ninth told full')
    await settle()
    expect(ps.every((p) => live(p, 7))).toBe(true)
    expect(ninth.text()).toBe('')
  })

  it('an idle browser makes room for an active one', async () => {
    const net = network()
    const ps: TestPeer[] = []
    for (let i = 0; i < 7; i++) ps.push(await peer(net, `p${i}`, i ? {} : { doc: ownerDoc('t') }))
    const idle = await peer(net, 'idle', { priority: 'idle' })
    await until(() => [...ps, idle].every((p) => live(p, 7)), 'eight live')
    const n = await peer(net, 'n')
    await until(() => live(n, 7) && n.text() === 't', 'newcomer live')
    await settle()
    expect(ps.every((p) => live(p, 7))).toBe(true)
    expect(idle.session.status()).toEqual({ s: 'waiting' })
  })

  it('peers() lists names, colors, owner and self from awareness', async () => {
    const net = network()
    const o = await peer(net, 'Olive', {
      doc: ownerDoc('p'),
      ownerKey: owner.privateKey,
      color: '#aa0000',
    })
    const g = await peer(net, 'Gus', { color: '#00aa00' })
    await until(() => o.session.peers().length === 2 && g.session.peers().length === 2, 'peers')
    const olive = { clientId: o.awareness.clientID, name: 'Olive', color: '#aa0000' }
    const gus = { clientId: g.awareness.clientID, name: 'Gus', color: '#00aa00' }
    expect(g.session.peers()).toEqual([
      { ...gus, owner: false, self: true },
      { ...olive, owner: true, self: false },
    ])
    expect(o.session.peers()).toEqual([
      { ...olive, owner: true, self: true },
      { ...gus, owner: false, self: false },
    ])
    // Same answer until something changes.
    expect(o.session.peers()).toBe(o.session.peers())

    g.session.stop()
    await until(() => o.session.peers().length === 1, 'guest gone')
    expect(o.session.status()).toEqual({ s: 'waiting' })
  })

  it('a guest claiming to be the owner without a valid ownerSig is not shown as owner', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('p') })
    // A browser started with some other key doesn't claim to be the owner, even to itself.
    const other = await generateOwnerKeys()
    const pretender = await peer(net, 'pretender', { ownerKey: other.privateKey })
    await until(() => a.session.peers().length === 2, 'pretender listed')
    expect(a.session.peers().find((p) => p.name === 'pretender')?.owner).toBe(false)
    expect(pretender.session.peers().find((p) => p.self)?.owner).toBe(false)

    // A hand-made hello with an ownerSig from the wrong key is not believed either.
    const slot = 5
    const r = await rogue(net, slot, S.slotIds[0])
    const mine = newNonce()
    r.c.send({ type: 'hi', v: 1, nonce: mine })
    await until(() => r.types().includes('hi'), 'hi')
    const theirs = (r.got.find((m) => m.type === 'hi') as { nonce: string }).nonce
    r.c.send({
      type: 'proof',
      proof: await makeProof(S, {
        dialer: true,
        myId: S.slotIds[slot],
        theirId: S.slotIds[0],
        mine,
        theirs,
      }),
    })
    await until(() => r.types().includes('sealed'), 'hello from a')
    const ownerSig = await signOwner(other.privateKey, {
      signerId: S.slotIds[slot],
      verifierId: S.slotIds[0],
      nonce: theirs,
    })
    r.c.send(await sealedWire(S, { type: 'hello', role: 'active', ownerSig }))
    const mallory = new Awareness(new Y.Doc())
    cleanups.push(() => mallory.destroy())
    mallory.setLocalStateField('user', { name: 'Mallory', color: '#000000' })
    r.c.send(
      await sealedWire(S, {
        type: 'aware',
        update: toB64url(encodeAwarenessUpdate(mallory, [mallory.clientID])),
      }),
    )
    await until(() => a.session.peers().some((p) => p.name === 'Mallory'), 'mallory listed')
    expect(a.session.peers().find((p) => p.name === 'Mallory')?.owner).toBe(false)
    expect(a.session.peers().filter((p) => p.owner)).toEqual([])
  })

  it('takes at most four people from one connection', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('p') })
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1), 'joined')
    /** An awareness update for clients `ids`, each with a state (null: gone). */
    const aware = (entries: [id: number, clock: number, state: unknown][]) => {
      const e = E.createEncoder()
      E.writeVarUint(e, entries.length)
      for (const [id, clock, state] of entries) {
        E.writeVarUint(e, id)
        E.writeVarUint(e, clock)
        E.writeVarString(e, JSON.stringify(state))
      }
      return sealedWire(S, { type: 'aware', update: toB64url(E.toUint8Array(e)) })
    }
    const user = (i: number) => ({ user: { name: `p${i}`, color: '#000000' } })
    const ids = Array.from({ length: 10 }, (_, i) => 9000 + i)
    r.c.send(await aware(ids.map((id, i) => [id, 1, user(i)])))
    await until(() => a.session.peers().length > 1, 'listed')
    await settle()
    expect(a.session.peers().map((p) => p.name)).toEqual(['a', 'p0', 'p1', 'p2', 'p3'])
    expect(a.awareness.getStates().size).toBe(5)
    // The ones it took can still change and go; a gone one makes room for another.
    r.c.send(await aware([[9001, 2, { user: { name: 'renamed', color: '#000000' } }]]))
    r.c.send(await aware([[9000, 2, null]]))
    r.c.send(await aware([[9007, 1, user(7)]]))
    await until(() => a.session.peers().some((p) => p.name === 'p7'), 'room for another')
    expect(a.session.peers().map((p) => p.name)).toEqual(['a', 'p2', 'p3', 'p7', 'renamed'])
  })

  it('a nonce reflected across two connections, or a reflected proof, gets nothing', async () => {
    const net = network()
    await peer(net, 'a', { doc: ownerDoc('secret') })
    const r1 = await rogue(net, 5, S.slotIds[0])
    const r2 = await rogue(net, 6, S.slotIds[0])
    await until(() => r1.types().includes('hi') && r2.types().includes('hi'), 'both hi')
    const n1 = (r1.got[0] as { nonce: string }).nonce
    // Send a's own nonce from connection 1 back to it on connection 2.
    r2.c.send({ type: 'hi', v: 1, nonce: n1 })
    await until(() => r2.closed(), 'reflected nonce hung up on')
    expect(r2.types()).toEqual(['hi'])

    // On connection 1, answer a's proof with that same proof.
    r1.c.send({ type: 'hi', v: 1, nonce: newNonce() })
    await until(() => r1.types().includes('proof'), 'proof from a')
    const proof = (r1.got.find((m) => m.type === 'proof') as { proof: string }).proof
    r1.c.send({ type: 'proof', proof })
    await until(() => r1.closed(), 'reflected proof hung up on')
    expect(r1.types()).toEqual(['hi', 'proof'])
  })

  it('a caller that holds no slot is rejected', async () => {
    const net = network()
    await peer(net, 'a', { doc: ownerDoc('secret') })
    const c = await net.base.connect(S.slotIds[0])
    const got: unknown[] = []
    let closed = false
    c.onMessage((m) => got.push(m))
    c.onClose(() => (closed = true))
    await until(() => closed, 'anonymous caller hung up on')
    expect(got).toEqual([])
  })

  it('ignores sealed data before the proof and hangs up on a malformed update', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('secret') })
    // Sealed before the handshake, even a valid close: ignored, the connection stays.
    const early = await rogue(net, 4, S.slotIds[0])
    early.c.send(await sealedWire(S, await signClose(owner.privateKey, S.padId, 1)))
    early.c.send({ type: 'part', id: 'x', i: 0, n: 2, data: 'abc' })
    await settle()
    expect(early.closed()).toBe(false)
    expect(a.closed).toEqual([])
    expect(a.session.status().s).not.toBe('closed')
    expect(a.text()).toBe('secret')

    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1), 'rogue joined')
    r.c.send(await sealedWire(S, { type: 'update', update: toB64url(new Uint8Array([9, 9, 9])) }))
    await until(() => r.closed(), 'hung up on garbage')
    expect(a.text()).toBe('secret')
  })

  it('an update that arrives before what it builds on is left out, resynced, and converges', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('x') })
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1) && r.inner.some((m) => m.type === 'sync1'), 'joined')
    const sync1s = () => r.inner.filter((m) => m.type === 'sync1').length
    r.c.send(
      await sealedWire(S, { type: 'sync2', update: toB64url(Y.encodeStateAsUpdate(new Y.Doc())) }),
    )
    // C types; B types after C's text; B's update reaches a first.
    const dc = new Y.Doc()
    dc.clientID = 300
    padText(dc).insert(0, 'one')
    const db = loadPadDoc(Y.encodeStateAsUpdate(dc))
    db.clientID = 200
    const ups: Uint8Array[] = []
    db.on('update', (u: Uint8Array) => ups.push(u))
    padText(db).insert(3, ' two')
    r.c.send(await sealedWire(S, { type: 'update', update: toB64url(ups[0]) }))
    await until(() => sync1s() === 2, 'asked again')
    expect(a.text()).toBe('x')
    expect(a.doc.store.pendingStructs).toBeNull()
    // Asked again at most every few seconds.
    r.c.send(await sealedWire(S, { type: 'update', update: toB64url(ups[0]) }))
    await settle()
    expect(sync1s()).toBe(2)
    await advance(3000)
    await until(() => sync1s() === 3, 'asked once more, later')
    expect(r.closed()).toBe(false)
    r.c.send(await sealedWire(S, { type: 'sync2', update: toB64url(Y.encodeStateAsUpdate(db)) }))
    await until(() => a.text().includes('one two'), 'caught up')
  })

  it('a delete for a client nobody has is left out, and typing stays on the fast path', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('x') })
    const b = await peer(net, 'b')
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 2) && b.text() === 'x' && r.inner.some((m) => m.type === 'sync1'))
    const sync1s = () => r.inner.filter((m) => m.type === 'sync1').length
    r.c.send(
      await sealedWire(S, { type: 'sync2', update: toB64url(Y.encodeStateAsUpdate(new Y.Doc())) }),
    )
    const e = E.createEncoder()
    for (const n of [0, 1, 424242, 1, 0, 1]) E.writeVarUint(e, n)
    r.c.send(await sealedWire(S, { type: 'update', update: toB64url(E.toUint8Array(e)) }))
    await until(() => sync1s() === 2, 'asked for what it lacks')
    expect(a.doc.store.pendingDs).toBeNull()
    const exact = () =>
      vi.mocked(wouldExceed).mock.calls.length + vi.mocked(encodedSize).mock.calls.length
    const before = exact()
    for (let i = 0; i < 5; i++) padText(b.doc).insert(0, 'k')
    await until(() => a.text() === 'kkkkkx', 'typing arrived')
    expect(exact()).toBe(before)
  })

  it('a meta value slipped into the text through its origins is refused', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('hello world') })
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1), 'joined')
    const first = padText(a.doc)._start
    if (!first) throw new Error('empty')
    const { client, clock } = first.id
    const e = E.createEncoder()
    for (const n of [1, 1, 9, 0]) E.writeVarUint(e, n)
    E.writeUint8(e, 0xc0 | 8) // origin | right origin | ContentAny
    for (const n of [client, clock + 4, client, clock + 5, 3]) E.writeVarUint(e, n)
    for (const v of ['x', 'y', 'z']) E.writeAny(e, v)
    E.writeVarUint(e, 0)
    r.c.send(await sealedWire(S, { type: 'update', update: toB64url(E.toUint8Array(e)) }))
    await until(() => r.closed(), 'hung up on')
    expect(a.text()).toBe('hello world')
    expect(padText(a.doc).length).toBe(11)
  })

  /** An update of one struct by client 9 at `clock`, written by `write`. */
  function struct9(clock: number, write: (e: E.Encoder) => void) {
    const e = E.createEncoder()
    for (const n of [1, 1, 9, clock]) E.writeVarUint(e, n)
    write(e)
    E.writeVarUint(e, 0)
    return E.toUint8Array(e)
  }
  const ten = (p: string) => Array.from({ length: 10 }, (_, i) => `${p}${i}`)

  /**
   * A member sends `first` (fine on its own), then a struct starting inside it whose own origins
   * point somewhere else. Yjs would link the new part after `first`, in the wrong place.
   */
  async function partlyKnown(
    first: (text: Y.ID, title: Y.ID) => (e: E.Encoder) => void,
    then: (text: Y.ID, title: Y.ID) => (e: E.Encoder) => void,
  ) {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('hello world') })
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1), 'joined')
    const start = padText(a.doc)._start
    if (!start) throw new Error('empty')
    const text = start.id
    const title = (padMeta(a.doc)._map.get('title') as Y.Item).id
    r.c.send(
      await sealedWire(S, { type: 'update', update: toB64url(struct9(0, first(text, title))) }),
    )
    await until(() => Y.getState(a.doc.store, 9) === 10, 'first part applied')
    const before = Y.encodeStateAsUpdate(a.doc)
    r.c.send(
      await sealedWire(S, { type: 'update', update: toB64url(struct9(5, then(text, title))) }),
    )
    await until(() => r.closed(), 'hung up on')
    expect(Y.encodeStateAsUpdate(a.doc)).toEqual(before)
    expect(padText(a.doc).length).toBe(padText(a.doc).toString().length)
    return a
  }

  it('text whose doc part is a meta value is refused, though its origin is in the text', async () => {
    const a = await partlyKnown(
      () => (e) => {
        E.writeUint8(e, 0x20 | 8) // parent sub | ContentAny, under meta
        E.writeVarUint(e, 1) // a root's name
        E.writeVarString(e, 'meta')
        E.writeVarString(e, 'k')
        E.writeVarUint(e, 10)
        for (const v of ten('v')) E.writeAny(e, v)
      },
      (text) => (e) => {
        E.writeUint8(e, 0x80 | 4) // origin | ContentString
        for (const n of [text.client, text.clock + 4]) E.writeVarUint(e, n)
        E.writeVarString(e, 'ABCDEFGHIJ')
      },
    )
    expect(a.text()).toBe('hello world')
    expect(padMeta(a.doc).get('k')).toBe('v9')
  })

  it('values whose doc part is text are refused, though their origin is the title', async () => {
    const a = await partlyKnown(
      (text) => (e) => {
        E.writeUint8(e, 0x80 | 4)
        for (const n of [text.client, text.clock + 10]) E.writeVarUint(e, n)
        E.writeVarString(e, '0123456789')
      },
      (_, title) => (e) => {
        E.writeUint8(e, 0x80 | 8) // origin | ContentAny
        for (const n of [title.client, title.clock, 10]) E.writeVarUint(e, n)
        for (const v of ten('x')) E.writeAny(e, v)
      },
    )
    expect(a.text()).toBe('hello world0123456789')
    expect(padMeta(a.doc).get('title')).toBe('Pad')
  })

  it('a text update sent again after part of it arrived is applied', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('hello world') })
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1), 'joined')
    const other = loadPadDoc(Y.encodeStateAsUpdate(a.doc))
    const ups: Uint8Array[] = []
    other.on('update', (u: Uint8Array) => ups.push(u))
    padText(other).insert(3, 'abcde')
    padText(other).insert(8, 'fghij')
    const all = Y.encodeStateAsUpdate(other, Y.encodeStateVector(a.doc))
    r.c.send(await sealedWire(S, { type: 'update', update: toB64url(ups[0]) }))
    await until(() => a.text() === 'helabcdelo world', 'first part')
    r.c.send(await sealedWire(S, { type: 'sync2', update: toB64url(all) }))
    await until(() => a.text() === 'helabcdefghijlo world', 'the rest')
    expect(r.closed()).toBe(false)
  })

  it('back under the cap after deleting older text, the paste still reaches the others', async () => {
    const net = network()
    const old = 'o'.repeat(Math.floor(MAX_PAD_BYTES * 0.6))
    const a = await peer(net, 'a', { doc: ownerDoc(old) })
    const b = await peer(net, 'b')
    await until(() => live(a, 1) && b.text() === old, 'synced')
    const paste = 'p'.repeat(Math.floor(MAX_PAD_BYTES * 0.5))
    padText(a.doc).insert(old.length, paste)
    expect(a.session.status()).toEqual({ s: 'too-large' })
    // Deleting text b already has brings a under the cap; b must still get the paste.
    padText(a.doc).delete(0, Math.floor(old.length / 2))
    await until(() => b.text() === a.text(), 'b caught up')
    expect(b.text()).toBe(old.slice(Math.floor(old.length / 2)) + paste)
    expect(a.session.status()).toEqual({ s: 'live', peers: 1 })
  })

  it('a late joiner receives a pad of almost 5 MB, and a peer an update that size', async () => {
    const net = network()
    const near = Math.floor(MAX_PAD_BYTES * 0.94)
    const o = await peer(net, 'o', { doc: ownerDoc('y'.repeat(near)) })
    const late = await peer(net, 'late')
    await until(() => late.text().length === near, 'late joiner has the whole pad')
    expect(late.text()).toBe(o.text())

    const net2 = network()
    const p = await peer(net2, 'p', { doc: ownerDoc('small') })
    const q = await peer(net2, 'q')
    await until(() => live(q, 1) && q.text() === 'small', 'synced')
    padText(p.doc).insert(5, 'z'.repeat(near))
    await until(() => q.text().length === near + 5, 'big update arrived')
    expect([o, late, p, q].map((x) => x.tooLarge())).toEqual([0, 0, 0, 0])
    expect(live(p, 1) && live(q, 1)).toBe(true)
  })

  it('a member that breaks the protocol is backed off at once', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('secret') })
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1), 'joined')
    r.c.send({ type: 'part', id: 'x', i: 0, n: 1_000_000, data: 'x' })
    await until(() => r.closed(), 'hung up on')
    // Calling straight back from the same slot gets nothing, not even a hi.
    const again = await r.h.connect(S.slotIds[0])
    const got: unknown[] = []
    let closed = false
    again.onMessage((m) => got.push(m))
    again.onClose(() => (closed = true))
    await until(() => closed, 'hung up on again')
    expect(got).toEqual([])
  })

  it('a bulk delete that grows the doc past 5 MB is caught, sending and receiving', async () => {
    const net = network()
    const n = MAX_PAD_BYTES - 150_000
    const a = await peer(net, 'a', { doc: ownerDoc('x'.repeat(n)) })
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1), 'joined')
    // Every other character of the last 20,000 deleted: a ~40 KB update that grows the
    // encoded doc by ~230 KB, past the cap.
    const everyOther = (d: Y.Doc) => {
      const t = padText(d)
      d.transact(() => {
        for (let i = n - 1; i >= n - 20_000; i -= 2) t.delete(i, 1)
      })
    }
    const rd = loadPadDoc(Y.encodeStateAsUpdate(a.doc))
    const ups: Uint8Array[] = []
    rd.on('update', (u: Uint8Array) => ups.push(u))
    everyOther(rd)
    expect(encodedSize(rd)).toBeGreaterThan(MAX_PAD_BYTES)
    r.c.send(await sealedWire(S, { type: 'update', update: toB64url(ups[0]) }))
    await until(() => r.inner.some((m) => m.type === 'too-large'), 'refused')
    expect(a.text().length).toBe(n)
    expect(encodedSize(a.doc)).toBeLessThanOrEqual(MAX_PAD_BYTES)

    // The same edit made locally isn't sent.
    const sent = r.got.length
    everyOther(a.doc)
    expect(a.tooLarge()).toBe(1)
    expect(a.session.status()).toEqual({ s: 'too-large' })
    await settle()
    expect(r.got.length).toBe(sent)
  })

  it('a nested type from a member is refused, so it cannot later be deleted to grow the doc', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('pad') })
    const r = await rogueJoin(net, 5)
    await until(() => live(a, 1), 'joined')
    const rd = loadPadDoc(Y.encodeStateAsUpdate(a.doc))
    const ups: Uint8Array[] = []
    rd.on('update', (u: Uint8Array) => ups.push(u))
    const nested = new Y.Text()
    rd.getMap('meta').set('n', nested)
    nested.insert(0, 'children')
    r.c.send(await sealedWire(S, { type: 'update', update: toB64url(Y.mergeUpdates(ups)) }))
    await until(() => r.closed(), 'hung up on')
    expect(a.doc.getMap('meta').has('n')).toBe(false)
    expect(a.session.status()).toEqual({ s: 'waiting' })
  })

  it('stop() before start() keeps the session from ever starting', async () => {
    const net = network()
    const a = await peer(net, 'a', { start: false })
    a.session.stop()
    await a.session.start()
    await settle()
    expect(net.log).toEqual([])
    expect(a.session.status()).toEqual({ s: 'offline' })
  })

  it('reports waiting, live, offline and transport errors', async () => {
    const net = network()
    const a = await peer(net, 'a', { doc: ownerDoc('x') })
    expect(a.session.status()).toEqual({ s: 'waiting' })
    const seen: string[] = []
    a.session.subscribe(() => seen.push(a.session.status().s))
    const b = await peer(net, 'b')
    await until(() => live(a, 1), 'live')
    // Everyone else leaving isn't this browser being offline.
    b.session.stop()
    await until(() => a.session.status().s === 'waiting', 'waiting again')
    expect(seen).toContain('live')
    // Losing the network (and with it the slot) is.
    a.net.cut()
    await until(() => a.session.status().s === 'offline', 'offline')
    a.net.restore()
    await advance(65_000)
    await until(() => a.session.status().s === 'waiting', 'back')

    const blocked: ShareTransport<Wire> = {
      host: () => Promise.reject(new TransportError('blocked')),
      connect: () => Promise.reject(new TransportError('blocked')),
    }
    const c = await peer(net, 'c', { transport: blocked })
    expect(c.session.status()).toEqual({ s: 'blocked' })
  })
})
