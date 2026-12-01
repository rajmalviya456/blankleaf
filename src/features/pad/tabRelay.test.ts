import { afterEach, describe, expect, it, vi } from 'vitest'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { ChannelHub } from '../../../tests/tabs'
import { padText } from './doc'
import { createTabRelay, type TabRelay } from './tabRelay'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((f) => f()))

function tab(
  hub: ChannelHub,
  padId = 'p1',
  onMessage?: (data: unknown) => void,
  heartbeatMs?: number,
  expireMs?: number,
) {
  const doc = new Y.Doc()
  const awareness = new Awareness(doc)
  const inner = hub.open(`blankleaf-pad-${padId}`)
  let paused = false
  // A channel whose tab can go quiet for a while (hidden, timers throttled) and come back.
  const channel = {
    get onmessage() {
      return inner.onmessage
    },
    set onmessage(f) {
      inner.onmessage = f
    },
    postMessage: (d: unknown) => {
      if (!paused) inner.postMessage(d)
    },
    close: () => inner.close(),
  }
  const relay = createTabRelay(padId, doc, awareness, channel, {
    onMessage,
    heartbeatMs,
    expireMs,
  })
  cleanups.push(() => {
    relay.stop()
    awareness.destroy()
    doc.destroy()
  })
  return {
    doc,
    awareness,
    relay,
    channel,
    quiet: (q: boolean) => (paused = q),
    text: () => padText(doc).toString(),
  }
}

describe('createTabRelay', () => {
  it('uses the BroadcastChannel named after the pad by default', () => {
    const names: string[] = []
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        onmessage = null
        constructor(name: string) {
          names.push(name)
        }
        postMessage() {}
        close() {}
      },
    )
    cleanups.push(() => vi.unstubAllGlobals())
    const doc = new Y.Doc()
    const relay = createTabRelay('abc', doc, new Awareness(doc))
    cleanups.push(relay.stop)
    expect(names).toEqual(['blankleaf-pad-abc'])
  })

  it('a tab opened later catches up, and edits flow both ways', async () => {
    const hub = new ChannelHub()
    const a = tab(hub)
    padText(a.doc).insert(0, 'from a')
    const b = tab(hub)
    await vi.waitFor(() => expect(b.text()).toBe('from a'))
    padText(b.doc).insert(6, ' and b')
    await vi.waitFor(() => expect(a.text()).toBe('from a and b'))
  })

  it('edits typed at once in two tabs converge', async () => {
    const hub = new ChannelHub()
    const a = tab(hub)
    const b = tab(hub)
    padText(a.doc).insert(0, 'AAA')
    padText(b.doc).insert(0, 'BBB')
    await vi.waitFor(() => {
      expect(a.text()).toBe(b.text())
      expect(a.text()).toHaveLength(6)
    })
  })

  it("doesn't mix up pads", async () => {
    const hub = new ChannelHub()
    const a = tab(hub, 'p1')
    const b = tab(hub, 'p2')
    padText(a.doc).insert(0, 'only p1')
    await new Promise((r) => setTimeout(r, 20))
    expect(b.text()).toBe('')
  })

  it('carries awareness, and knows which clients are other tabs of this browser', async () => {
    const hub = new ChannelHub()
    const a = tab(hub)
    const b = tab(hub)
    a.awareness.setLocalStateField('user', { name: 'Ada', color: '#dc2626' })
    await vi.waitFor(() =>
      expect(b.awareness.getStates().get(a.awareness.clientID)).toEqual({
        user: { name: 'Ada', color: '#dc2626' },
      }),
    )
    expect([...b.relay.tabClients()]).toEqual([a.awareness.clientID])
    // A network peer's state, applied in a with some other origin, is relayed but isn't a tab.
    const remote = new Awareness(new Y.Doc())
    remote.setLocalStateField('user', { name: 'Remote', color: '#2563eb' })
    const { encodeAwarenessUpdate, applyAwarenessUpdate } = await import('y-protocols/awareness')
    applyAwarenessUpdate(a.awareness, encodeAwarenessUpdate(remote, [remote.clientID]), 'net')
    await vi.waitFor(() => expect(b.awareness.getStates().has(remote.clientID)).toBe(true))
    expect(b.relay.tabClients().has(remote.clientID)).toBe(false)
    remote.destroy()
  })

  it('a tab that goes away is forgotten: its awareness and its open flag', async () => {
    const hub = new ChannelHub()
    const a = tab(hub)
    const b = tab(hub)
    b.awareness.setLocalStateField('user', { name: 'B', color: '#dc2626' })
    b.relay.setOpen(true)
    await vi.waitFor(() => expect(a.relay.anyOpen()).toBe(true))
    expect(a.awareness.getStates().has(b.awareness.clientID)).toBe(true)
    b.relay.stop()
    await vi.waitFor(() => expect(a.relay.anyOpen()).toBe(false))
    expect(a.awareness.getStates().has(b.awareness.clientID)).toBe(false)
    expect(a.relay.tabClients().size).toBe(0)
  })

  it('anyOpen is true while this or any other tab shows the pad note', async () => {
    const hub = new ChannelHub()
    const a = tab(hub)
    const b = tab(hub)
    expect(a.relay.anyOpen()).toBe(false)
    a.relay.setOpen(true)
    expect(a.relay.anyOpen()).toBe(true)
    await vi.waitFor(() => expect(b.relay.anyOpen()).toBe(true))
    a.relay.setOpen(false)
    await vi.waitFor(() => expect(b.relay.anyOpen()).toBe(false))
    // A tab that comes later hears who has it open.
    b.relay.setOpen(true)
    const c = tab(hub)
    await vi.waitFor(() => expect(c.relay.anyOpen()).toBe(true))
  })

  it('a tab that crashed (no bye) is forgotten once it stops saying it is there', async () => {
    const hub = new ChannelHub()
    const a = tab(hub, 'p1', undefined, 20, 60)
    const b = tab(hub, 'p1', undefined, 20, 60)
    b.relay.setOpen(true)
    await vi.waitFor(() => expect(a.relay.anyOpen()).toBe(true))
    // Still there while it beats.
    await new Promise((r) => setTimeout(r, 100))
    expect(a.relay.anyOpen()).toBe(true)
    // Gone without a word: its channel just stops.
    b.channel.close()
    await vi.waitFor(() => expect(a.relay.anyOpen()).toBe(false))
    expect(a.relay.tabClients().size).toBe(0)
  })

  it('a tab forgotten while quiet tells again what it shows and who it is when it speaks', async () => {
    const hub = new ChannelHub()
    const a = tab(hub, 'p1', undefined, 20, 60)
    const b = tab(hub, 'p1', undefined, 20, 60)
    b.awareness.setLocalStateField('user', { name: 'B', color: '#dc2626' })
    b.relay.setOpen(true)
    await vi.waitFor(() => expect(a.relay.anyOpen()).toBe(true))
    b.quiet(true)
    await vi.waitFor(() => expect(a.relay.anyOpen()).toBe(false))
    expect(a.awareness.getStates().has(b.awareness.clientID)).toBe(false)
    b.quiet(false)
    // Its next beat is enough: it is greeted as a newcomer and says it all again.
    await vi.waitFor(() => {
      expect(a.relay.anyOpen()).toBe(true)
      expect(a.relay.openClients()).toEqual([b.awareness.clientID])
      expect(a.awareness.getStates().get(b.awareness.clientID)).toMatchObject({
        user: { name: 'B' },
      })
    })
  })

  it('a hidden tab beating only once a minute is not forgotten', async () => {
    vi.useFakeTimers()
    cleanups.push(() => vi.useRealTimers())
    const hub = new ChannelHub()
    const a = tab(hub)
    const b = tab(hub, 'p1', undefined, 60_000) // throttled timers
    b.relay.setOpen(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(a.relay.anyOpen()).toBe(true)
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(60_000)
      expect(a.relay.anyOpen()).toBe(true)
    }
  })

  it('openClients lists the tabs showing the note, this one included', async () => {
    const hub = new ChannelHub()
    const a = tab(hub)
    const b = tab(hub)
    a.relay.setOpen(true)
    b.relay.setOpen(true)
    await vi.waitFor(() =>
      expect(a.relay.openClients().sort()).toEqual(
        [a.awareness.clientID, b.awareness.clientID].sort(),
      ),
    )
  })

  it('passes app messages to the other tabs', async () => {
    const hub = new ChannelHub()
    const got: unknown[] = []
    const a = tab(hub)
    tab(hub, 'p1', (d) => got.push(d))
    a.relay.post({ hello: 1 })
    await vi.waitFor(() => expect(got).toEqual([{ hello: 1 }]))
  })

  it('ignores malformed messages', async () => {
    const hub = new ChannelHub()
    const a = tab(hub)
    const rogue = hub.open('blankleaf-pad-p1')
    for (const m of [null, 1, 'x', { t: 'update' }, { t: 'update', from: 'z', update: 'no' }])
      rogue.postMessage(m)
    await new Promise((r) => setTimeout(r, 20))
    expect(a.text()).toBe('')
  })

  it('stops relaying once stopped', async () => {
    const hub = new ChannelHub()
    const a = tab(hub)
    const b: { relay: TabRelay; text: () => string; doc: Y.Doc } = tab(hub)
    b.relay.stop()
    padText(a.doc).insert(0, 'late')
    await new Promise((r) => setTimeout(r, 20))
    expect(b.text()).toBe('')
  })
})
