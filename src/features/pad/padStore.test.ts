import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BlankleafDB } from '../../db/db'
import type { Note } from '../../domain/types'
import type { Persistence } from '../../store/persistence'
import { createAppStore } from '../../store/store'

const fakes = vi.hoisted(() => ({
  created: [] as unknown[],
  calls: [] as string[],
  resumed: 0,
  loader: null as null | (() => Promise<unknown>),
  source: { open: () => null, subscribe: () => () => {} },
}))
vi.mock('./padHost', () => ({
  createPadHost: (o: unknown) => {
    fakes.created.push(o)
    return {
      resume: async () => {
        fakes.resumed++
      },
      getName: () => 'Ada',
      stop: async (id: string) => void fakes.calls.push(`stop ${id}`),
      leave: async (id: string) => void fakes.calls.push(`leave ${id}`),
      dropDoc: async (id: string) => void fakes.calls.push(`dropDoc ${id}`),
    }
  },
}))
vi.mock('./pickPadTransport', () => ({ pickPadTransport: () => ({ kind: 'transport' }) }))
vi.mock('./padEditor', () => ({ padCollabSource: () => fakes.source }))
vi.mock('./padCollab', () => ({
  setPadCollabLoader: (l: null | (() => Promise<unknown>)) => {
    fakes.loader = l
  },
}))

import {
  configurePads,
  getPadHost,
  lazyPadHost,
  loadPadHost,
  padActionFor,
  padStore,
  resumePads,
  setPadHost,
} from './padStore'
import { TOMBSTONE_MS } from './padsRepo'

afterEach(() => {
  configurePads(null)
  setPadHost(null)
  fakes.created = []
  fakes.calls = []
  fakes.resumed = 0
  padStore.getState().close()
})

const deps = () => ({
  db: {} as BlankleafDB,
  store: createAppStore(),
  persistence: {} as Persistence,
  appUrl: 'https://x.dev/blankleaf/',
})

describe('padStore', () => {
  it('opens and closes the dialog for a note and mode', () => {
    padStore.getState().open('n1', 'stop')
    expect(padStore.getState().dialog).toEqual({ noteId: 'n1', mode: 'stop' })
    padStore.getState().close()
    expect(padStore.getState().dialog).toBeNull()
  })

  it('loads the pad host once, with the transport picked for pads, and serves stored pads', async () => {
    const d = deps()
    configurePads(d)
    const [a, b] = await Promise.all([loadPadHost(), loadPadHost()])
    expect(a).toBe(b)
    expect(await loadPadHost()).toBe(a)
    expect(fakes.created).toEqual([{ ...d, transport: { kind: 'transport' } }])
    expect(fakes.resumed).toBe(1)
    expect(getPadHost()).toBe(a)
  })

  it('lets live pad notes be edited together once the host loads', async () => {
    configurePads(deps())
    expect(fakes.loader).not.toBeNull()
    expect(await fakes.loader!()).toBe(fakes.source)
    expect(fakes.created).toHaveLength(1)
  })

  it('without browser storage there is no host to load', async () => {
    await expect(loadPadHost()).rejects.toThrow(/browser storage/)
    expect(fakes.loader).toBeNull()
  })

  it('the lazy host loads the pad code to stop or leave, never just to drop a doc', async () => {
    const rows = new Map<string, { id: string; state: string; ydoc: Uint8Array }>([
      ['p0', { id: 'p0', state: 'closed', ydoc: new Uint8Array([1, 2, 3]) }],
      ['live', { id: 'live', state: 'live', ydoc: new Uint8Array([4]) }],
    ])
    const db = {
      pads: {
        get: async (id: string) => rows.get(id),
        put: async (row: { id: string; state: string; ydoc: Uint8Array }) =>
          void rows.set(row.id, row),
      },
      transaction: async (_mode: string, _table: unknown, f: () => Promise<void>) => f(),
    } as unknown as BlankleafDB
    configurePads({ ...deps(), db })
    await lazyPadHost.dropDoc('p0')
    await lazyPadHost.dropDoc('live')
    await lazyPadHost.dropDoc('none')
    expect([...rows.get('p0')!.ydoc]).toEqual([0, 0])
    expect([...rows.get('live')!.ydoc]).toEqual([4])
    expect(rows.has('none')).toBe(false)
    expect(fakes.created).toHaveLength(0)
    await lazyPadHost.stop('p1')
    expect(fakes.created).toHaveLength(1)
    await lazyPadHost.leave('p2')
    await lazyPadHost.dropDoc('p3')
    expect(fakes.calls).toEqual(['stop p1', 'leave p2', 'dropDoc p3'])
    expect(fakes.created).toHaveLength(1)
  })

  it('after start-up, loads the pad host only for a live pad or a close still answered', async () => {
    const now = Date.now()
    const closed = { closedAt: now, close: { sig: 'x' } }
    const cases: [string, object[], boolean][] = [
      ['no pads', [], false],
      ['only ended pads', [{ state: 'left' }, { state: 'closed' }], false],
      [
        'an expired close',
        [{ state: 'closed', closedAt: now - TOMBSTONE_MS - 1, close: {} }],
        false,
      ],
      ['a live pad', [{ state: 'closed' }, { state: 'live' }], true],
      ['a close still answered', [{ state: 'closed', ...closed }], true],
    ]
    for (const [what, rows, loads] of cases) {
      const db = {
        pads: { count: async () => rows.length, toArray: async () => rows },
      } as unknown as BlankleafDB
      configurePads({ ...deps(), db })
      await resumePads()
      expect(fakes.created, what).toHaveLength(loads ? 1 : 0)
      expect(fakes.resumed, what).toBe(loads ? 1 : 0)
      configurePads(null)
      setPadHost(null)
      fakes.created = []
      fakes.resumed = 0
    }
  })

  it('without browser storage there are no pads to resume', async () => {
    await resumePads()
    expect(fakes.created).toHaveLength(0)
  })

  it('says which pad action a note offers', () => {
    const note = (pad?: Note['pad'], locked = false): Pick<Note, 'pad' | 'locked'> => ({
      pad,
      locked: locked ? ({} as Note['locked']) : undefined,
    })
    expect(padActionFor(note())).toBe('start')
    expect(padActionFor(note(undefined, true))).toBeNull()
    expect(padActionFor(note({ id: 'p', role: 'owner', state: 'live' }))).toBe('stop')
    expect(padActionFor(note({ id: 'p', role: 'owner', state: 'closed' }))).toBe('start')
    expect(padActionFor(note({ id: 'p', role: 'guest', state: 'live' }))).toBe('leave')
    expect(padActionFor(note({ id: 'p', role: 'guest', state: 'left' }))).toBeNull()
    expect(padActionFor(note({ id: 'p', role: 'guest', state: 'closed' }))).toBeNull()
    expect(padActionFor(undefined)).toBeNull()
  })
})
