import { act, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../app/App'
import type { PadRow } from '../../db/db'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { PadAnnouncer } from './PadAnnouncer'
import { ANNOUNCE_GAP_MS, createPadAnnouncements, STATUS_SETTLE_MS } from './padAnnouncements'
import type { PadHost } from './padHost'
import { setPadHost } from './padStore'
import type { PadPeer, PadStatus } from './session'

const NONE: PadRow[] = []

function fakeHost(status: PadStatus | null, peers: PadPeer[]) {
  const subs = new Set<() => void>()
  const now = { status, peers }
  const host = {
    status: () => now.status,
    peers: () => now.peers,
    active: () => NONE,
    subscribe(cb: () => void) {
      subs.add(cb)
      return () => void subs.delete(cb)
    },
  } as unknown as PadHost
  act(() => setPadHost(host))
  return {
    set(next: { status?: PadStatus | null; peers?: PadPeer[] }) {
      Object.assign(now, next)
      act(() => subs.forEach((cb) => cb()))
    },
  }
}

const peer = (clientId: number, name: string, self = false): PadPeer => ({
  clientId,
  name,
  color: '#2563eb',
  owner: false,
  self,
})
const ME = peer(1, 'Bea', true)

function announcer(pad: NotePad = { id: 'p1', role: 'guest', state: 'live' }) {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ content: 'q1', pad })
  const { container } = render(<PadAnnouncer noteId={id} />)
  const region = container.querySelector('[aria-live]')!
  const said = () => [...region.children].map((c) => c.textContent)
  return { store, id, region, said }
}

afterEach(() => {
  vi.useRealTimers()
  setPadHost(null)
})

describe('PadAnnouncer', () => {
  it('announces joins and leaves politely', () => {
    vi.useFakeTimers()
    const host = fakeHost({ s: 'live', peers: 1 }, [ME, peer(2, 'Ada')])
    const { region, said } = announcer()
    expect(region).toHaveAttribute('aria-live', 'polite')
    // Who was already here when the note opened isn't news.
    expect(said()).toEqual([])
    host.set({ peers: [ME, peer(2, 'Ada'), peer(3, 'Cy')], status: { s: 'live', peers: 2 } })
    expect(said()).toEqual(['Cy joined'])
    host.set({ peers: [ME, peer(3, 'Cy')], status: { s: 'live', peers: 1 } })
    // Gone for a moment, not just dropping out and back.
    expect(said()).toEqual(['Cy joined'])
    act(() => void vi.advanceTimersByTime(STATUS_SETTLE_MS))
    expect(said()).toEqual(['Cy joined', 'Ada left'])
  })

  it('says when the pad connects, waits, and ends, and not who went with it', () => {
    vi.useFakeTimers()
    const host = fakeHost({ s: 'waiting' }, [ME])
    const { store, id, said } = announcer()
    // Waiting on the way to live (as a guest opening the note does) isn't news, nor who was
    // already in the pad: "Pad connected" says it.
    host.set({ status: { s: 'live', peers: 1 }, peers: [ME, peer(2, 'Ada')] })
    expect(said()).toEqual(['Pad connected'])
    act(() => void vi.advanceTimersByTime(ANNOUNCE_GAP_MS))
    host.set({ status: { s: 'waiting' }, peers: [ME] })
    expect(said()).toEqual(['Pad connected'])
    // Leaving and waiting are said once they have lasted a moment.
    act(() => void vi.advanceTimersByTime(STATUS_SETTLE_MS))
    expect(said()).toEqual(['Pad connected', 'Ada left', 'Waiting for someone'])
    host.set({ status: { s: 'live', peers: 1 }, peers: [ME, peer(3, 'Cy')] })
    expect(said().slice(-2)).toEqual(['Pad connected', 'Cy joined'])
    act(() => {
      store.setState((st) => ({
        notes: {
          ...st.notes,
          [id]: { ...st.notes[id], pad: { id: 'p1', role: 'guest', state: 'closed', endedAt: 9 } },
        },
      }))
    })
    host.set({ status: { s: 'closed', at: 9 }, peers: [] })
    expect(said()).toContain('Sharing ended')
    expect(said()).not.toContain('Cy left')
  })
})

describe('in the app', () => {
  it('the open pad note announces who joins', async () => {
    const host = fakeHost({ s: 'live', peers: 1 }, [ME, peer(2, 'Ada')])
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'q1', pad: { id: 'p1', role: 'owner', state: 'live' } })
    render(<App />)
    const region = await within(screen.getByRole('main')).findByTestId('pad-announcer')
    expect(region).toHaveAttribute('aria-live', 'polite')
    host.set({ peers: [ME, peer(2, 'Ada'), peer(3, 'Cy')], status: { s: 'live', peers: 2 } })
    expect(region).toHaveTextContent('Cy joined')
  })
})

describe('rate limiting (a flapping connection)', () => {
  let said: { text: string; at: number }[] = []
  beforeEach(() => {
    vi.useFakeTimers()
    said = []
  })
  const make = () => createPadAnnouncements((text) => said.push({ text, at: Date.now() }))
  const texts = () => said.map((s) => s.text)
  const tick = (ms: number) => void vi.advanceTimersByTime(ms)
  const people = (...p: [number, string][]) => new Map(p)
  /** The announcements matching `re` come at least 10 seconds apart. */
  const spaced = (re: RegExp) => {
    const at = said.filter((s) => re.test(s.text)).map((s) => s.at)
    return at.every((t, i) => i === 0 || t - at[i - 1] >= ANNOUNCE_GAP_MS)
  }

  it('a peer dropping out for a second at a time is never news', () => {
    const a = make()
    a.update({ status: 'live', people: people() })
    // Ada joins and drops out every second for 30 seconds.
    for (let i = 0; i < 30; i++) {
      a.update(
        i % 2 === 0
          ? { status: 'live', people: people([2, 'Ada']) }
          : { status: 'waiting', people: people() },
      )
      tick(1000)
    }
    expect(texts()).toEqual(['Ada joined'])
    // Once it settles, the last word is how things are: Ada is gone, and the pad waits.
    tick(ANNOUNCE_GAP_MS)
    expect(texts()).toEqual(['Ada joined', 'Ada left', 'Waiting for someone'])
    a.dispose()
  })

  it('a flapping peer is announced at most once per name per 10 seconds', () => {
    const a = make()
    a.update({ status: 'live', people: people() })
    // Ada is in for 2 seconds and out for 2, for 40 seconds.
    for (let i = 0; i < 40; i++) {
      a.update(
        i % 4 < 2
          ? { status: 'live', people: people([2, 'Ada']) }
          : { status: 'waiting', people: people() },
      )
      tick(1000)
    }
    const ada = texts().filter((s) => s.startsWith('Ada'))
    expect(ada.length).toBeGreaterThan(1)
    expect(ada.length).toBeLessThanOrEqual(5)
    expect(spaced(/^Ada /)).toBe(true)
    expect(spaced(/^Pad connected$/)).toBe(true)
    expect(spaced(/^Waiting for someone$/)).toBe(true)
    // Once it settles, the last word is how things are: Ada is gone, and the pad waits.
    tick(ANNOUNCE_GAP_MS)
    const last = (re: RegExp) =>
      texts()
        .filter((s) => re.test(s))
        .at(-1)
    expect(last(/^Ada /)).toBe('Ada left')
    expect(last(/^(Pad connected|Waiting for someone)$/)).toBe('Waiting for someone')
    a.dispose()
  })

  it('an owner waiting alone hears the first guest’s name', () => {
    const a = make()
    a.update({ status: 'waiting', people: people() })
    tick(STATUS_SETTLE_MS)
    a.update({ status: 'live', people: people([2, 'Ada']) })
    expect(texts()).toEqual(['Pad connected', 'Ada joined'])
    a.dispose()
  })

  it('connecting, then waiting, then live within a second says "Pad connected" at once', () => {
    const a = make()
    a.update({ status: 'other', people: people() })
    tick(300)
    a.update({ status: 'waiting', people: people() })
    tick(500)
    a.update({ status: 'live', people: people([2, 'Ada']) })
    expect(texts()).toEqual(['Pad connected'])
    tick(3 * ANNOUNCE_GAP_MS)
    expect(texts()).toEqual(['Pad connected'])
    a.dispose()
  })

  it('a status word held back is dropped once a newer status takes over', () => {
    const a = make()
    a.update({ status: 'waiting', people: people() })
    a.update({ status: 'live', people: people() })
    tick(1000)
    a.update({ status: 'waiting', people: people() })
    tick(2000)
    expect(texts()).toEqual(['Pad connected', 'Waiting for someone'])
    // Live again too soon to say so; then offline before it could be.
    a.update({ status: 'live', people: people() })
    tick(1000)
    a.update({ status: 'other', people: people() })
    tick(3 * ANNOUNCE_GAP_MS)
    expect(texts()).toEqual(['Pad connected', 'Waiting for someone'])
    a.dispose()
  })

  it('a peer coming back as a new browser each time is still limited by name', () => {
    const a = make()
    a.update({ status: 'live', people: people([2, 'Ada']) })
    for (let i = 0; i < 9; i++) {
      // A reload: a new client each time, under the same name.
      a.update({ status: 'live', people: people([10 + i, 'Ada']) })
      tick(1000)
    }
    expect(texts().filter((s) => s.startsWith('Ada')).length).toBeLessThanOrEqual(1)
    a.dispose()
  })

  it('name changes are not announced, and don’t get round the limit', () => {
    const a = make()
    a.update({ status: 'live', people: people() })
    a.update({ status: 'live', people: people([2, 'Ada']) })
    expect(texts()).toEqual(['Ada joined'])
    for (let i = 0; i < 9; i++) {
      a.update({ status: 'live', people: people([2, `Ada ${i}`]) })
      a.update({ status: 'live', people: people() })
      a.update({ status: 'live', people: people([2, `Ada ${i}`]) })
      tick(1000)
    }
    // The same browser under new names: still one announcement in those 10 seconds.
    expect(texts()).toEqual(['Ada joined'])
    a.dispose()
  })

  it('different people are each announced at once', () => {
    const a = make()
    a.update({ status: 'live', people: people() })
    a.update({ status: 'live', people: people([2, 'Ada'], [3, 'Cy']) })
    expect(texts()).toEqual(['Ada joined', 'Cy joined'])
    a.dispose()
  })
})
