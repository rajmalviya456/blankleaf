import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ShareRow } from '../../db/db'
import type { Note } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import type { ShareHost } from '../share/host'
import { lazyShareHost } from '../share/lazyShareHost'
import { setShareHost } from '../share/shareStore'
import { removeLeftovers } from './lockNote'

const LOCKED = { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1 } as Note['locked']

/** A host as created: it knows its shares once it has read them from storage. */
function storedShares(stored: ShareRow[]) {
  let rows: ShareRow[] = []
  return {
    refresh: vi.fn(async () => {
      rows = stored
    }),
    active: () => rows,
    stop: vi.fn(async (_id: string) => {}),
    subscribe: () => () => {},
  }
}

afterEach(() => setShareHost(null))

describe('removeLeftovers at start', () => {
  it('stops a locked note’s links even while the share host’s code is still loading', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: '' })
    store.setState((s) => ({ notes: { ...s.notes, [id]: { ...s.notes[id], locked: LOCKED } } }))
    const real = storedShares([{ id: 'link-1', noteId: id } as ShareRow])
    let release = () => {}
    const downloaded = new Promise<void>((r) => (release = r))
    setShareHost(lazyShareHost(() => downloaded.then(() => real as unknown as ShareHost)))
    const removing = removeLeftovers([id])
    release()
    expect(await removing).toEqual([])
    expect(real.stop).toHaveBeenCalledWith('link-1')
  })

  it('the host’s code failing to load leaves the links to try again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: '' })
    store.setState((s) => ({ notes: { ...s.notes, [id]: { ...s.notes[id], locked: LOCKED } } }))
    setShareHost(lazyShareHost(() => Promise.reject(new Error('offline'))))
    expect(await removeLeftovers([id])).toEqual(['links'])
    error.mockRestore()
  })
})
