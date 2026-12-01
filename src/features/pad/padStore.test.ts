import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BlankleafDB } from '../../db/db'
import type { Note } from '../../domain/types'
import type { Persistence } from '../../store/persistence'
import { createAppStore } from '../../store/store'

const fakes = vi.hoisted(() => ({
  created: [] as unknown[],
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
  loadPadHost,
  padActionFor,
  padStore,
  setPadHost,
} from './padStore'

afterEach(() => {
  configurePads(null)
  setPadHost(null)
  fakes.created = []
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
